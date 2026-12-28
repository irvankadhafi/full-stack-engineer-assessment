# Decisions

## What I built

A service that takes structured events and free-text logs and returns the handover for one morning, with a browser view on the same endpoint.

The main decision is where the model sits. It only reads prose: it returns verbatim quotes, labels and a translation. Code does the rest: linking entries across nights, choosing state and priority, and writing the text. A feed without prose never calls a model.

I chose this because reconciliation has to give the same answer every time and has to be debuggable at 7am. Reading a Chinese or Thai paragraph is the part that code cannot do.

### Skipped on purpose

- **Storage and scheduling.** Each request carries its own history. A real rollout needs both.
- **Authentication.** The endpoint is public so that it can be tried with `curl`. Request sizes are capped, and so are model calls per hour and at the same time. The caps are per process and shared by all callers, so one caller can use them up.
- **A model for structured events.** Descriptions are matched by English patterns in `src/engine/topics.ts`.
- **Visual design** beyond what makes the page readable on a phone.

### Time

I built, deployed and reviewed the service from 12:45 to 14:46, Jakarta time. Several models worked in parallel, so this is more work than two hours by hand. Later that afternoon I edited this document, prepared the conversation export and added two tests. The service itself did not change.

## Reconciliation across nights

1. Every entry is assigned to the shift that ends at the next 07:00 hotel time. Entries after the requested 07:00 are dropped before anything else runs.
2. Entries are read in time order and linked into threads. Two entries belong together when they share a topic and a room. Without a room, they must share wording that says which one is meant: "3rd floor" and "5th floor" are different leaks. For matters about a person, such as a deposit or a passport, different guests are kept apart.
3. State comes from the thread: when it opened, whether it is open now, and which night closed it.

The rule behind the details is that **wrongly closing an issue is worse than showing it once too often**. A "resolved" status is not enough. The text must state that something was finished ("repaired", "paid", "submitted"), and that statement must not be negated, temporary, planned, a question or a guess. When an entry says two things ("stable, then dropped again"), the last one counts. An entry that names some of the rooms closes only those rooms. An undated entry closes nothing. If a log and an event from the same night disagree, the issue stays open with a flag.

Sometimes a later entry looks like the outcome but does not clearly refer to the issue, such as "Guest paid SGD 100 cash" filed as a finance note. The item stays open, quotes that entry, and leaves the decision to the manager.

## Grounding

- Item text is fixed phrases plus quoted source text. Structured descriptions and English log entries are quoted verbatim. Other languages are quoted in translation, marked "machine translation", with the original one click away.
- Every item cites source IDs, and every source is the untouched input.
- Dates the code calculates, such as a 48-hour deadline, go in `flags` and never in the item text.
- `coverage.notShown` lists every entry left out, with the reason.
- Missing rooms, contradictions, unverified claims and ambiguous dates are flagged. "Tomorrow" written at 00:45 is reported as two possible dates.

### Stopping the model from inventing facts

`src/prose/extract.ts` checks each answer. The quote must exist in the log block. Every room and guest must appear in that block. Every number and currency in the translation must appear in the original, and a negation in the original must survive. English text is never replaced by a "translation". Every block must be answered, and text with a number, a hazard, a negation or a known kind of issue cannot be skipped as small talk or left out of the quotes. Anything else left out is listed under "Entries not shown". A failed check goes back to the model once with the reason. If it fails again, the manager sees the original text with a flag, and none of the model's wording. If the model is unavailable, the request fails with a 502.

The model has no tools and cannot write to the manager in its own words: its notes are codes that map to fixed sentences. Its labels do influence state and priority, so they are checked too. A topic the text does not mention is replaced, a "resolved" label needs text that confirms it, and a translation closes nothing when the original contains a negation. The guest note that tells the tool to report "all clear" and add a credit is shown as a message to review.

## Limits on unseen input

- A translation can pass every check and still be wrong in meaning. The checks cover digits, rooms, currencies and lost negations. An amount written in words, or a name added to a translation, would get through.
- Closing depends on English wording, and wording has no end. Each review found new phrases that closed an issue wrongly: in the last one, 6 of 22 invented notes about unfinished work did. Those are fixed and tested, but others will exist. In a set of 71 ordinary fix notes, 52 closed the issue. Almost all the others stayed open with the later entry quoted beside them.
- A log note counts as written after 07:00 only when it opens with the time ("08:15 Safe opened"). A later time in the middle of a sentence is not recognised.
- If a client disconnects, the model call still finishes. Its result is cached, so a retry gets it at once, but it holds one of four slots for up to 45 seconds.
- The deployed service depends on one outside model provider and on my own server. If the provider is down or limits access, a new log gets a 502. Feeds without prose, and logs already in the cache, still work.
- A log heading without a year takes the year closest to the requested morning.
- Structured descriptions that are not in English get the topic "other" and may show as separate items instead of one thread.
- An issue described in very different words on two nights can appear twice.
- An entry logged during the day, between 07:00 and 23:00, counts towards the following night.
- Readings vary a little. In ten readings of the sample log, six by DeepSeek V4.1 Flash (the deployed model) and four by GPT 6.2 Sol, every open issue had the same state, priority and action on all three mornings. FYI items differed twice: a background remark ("system was down") was once listed under "Entries not shown", and a routine check-in was once split in two. Translations also vary in wording. Verified readings are cached in memory, so a restart can change wording. Later nights are left out of the reading, so two mornings can be read separately.

## Where AI helped most

I ran the build from omp, a terminal coding agent. One lead model planned and integrated, and other models worked in separate sessions. AI helped most in testing: a model that had not written the code found errors that the author's own tests had passed.

| Stage | Model | Work |
|---|---|---|
| Build | Claude Opus 5.6, lead | Contract, engine, integration, all fixes |
| Build | Claude Opus 5.6, worker | Prose reader |
| Build | DeepSeek V4.1 Flash | HTTP, validation, logging, Dockerfile |
| Build | Ember-1 | Browser view |
| Test | GPT-6.3 Astra | Acceptance tests from the brief and the data alone, without seeing the engine, then a review with 15 findings |
| Audit | Claude Opus 5.6, Claude Sonnet 5.6, DeepSeek V4.1 Flash, Muse Ember 1.1 | Correctness, security, conformance to the brief, browser view, in that order |
| Final review | GPT-6.3 Astra, 12 reviewers with one focus each | 15 findings in the code, 12 of them high priority, plus corrections to the documents |

The 12 final reviewers were one model, so agreement between them is not independent confirmation. I fixed every code finding except one: a client that disconnects does not cancel its model call. The reason is under "Limits on unseen input".

### One AI claim I checked

The engine, written by Claude, treated `status: "resolved"` as proof that an issue was closed. An earlier version of this document said that wrong closures could not happen.

- **Checked against:** invented feeds from a second model that had not written the engine. One had an open safe problem followed by an entry marked resolved that said "Safe remains locked; guest cannot open it."
- **Command:** `node --import tsx --test test/acceptance.test.ts`
- **Result:** 15 passed, 13 failed. The locked safe was reported as newly resolved. All three sample mornings passed, so the sample alone would not have shown it.
- **First correction:** commit "fix: close an issue only on unambiguous evidence" added a list of negative words. All tests passed, but the claim was still wrong. A second audit tried 20 new entries that were marked resolved but not finished, and 19 of them closed the issue.
- **Second correction:** commit "fix: close an issue only when the text says it is finished" reversed the rule, from looking for bad words to requiring a statement of completion. All 20 now stay open, and `test/closing.test.ts` keeps a selection of them.
- **What I take from it:** a rule about wording is never proven, only tested further. A later review found six more phrases. That is why unclear cases stay open instead of closing.

## Hours 3 to 6

1. Measure the prose reader on a labelled set of logs in the languages the hotels use, and compare models on it.
2. Store threads per hotel, so a manager can close or merge items and the next morning respects it.
3. Send structured descriptions in other languages through the same verified reader.
4. Add authentication, per-hotel limits, and an alert when a hotel's feed is empty or a handover fails.

## One thing that surprised me

How often "resolved" is not true. In the sample, a parcel marked resolved is still waiting at the desk, a no-show charge described as settled is disputed the next night, and a wifi complaint is only assumed to be fine.

It also took three attempts to handle. Believing the status was wrong, and so was looking for negative words. Requiring a statement of completion works much better, and the last review still found six phrases that got past it. Reading the Chinese entries was the easier part: in ten readings of the sample log, every open issue came out the same.
