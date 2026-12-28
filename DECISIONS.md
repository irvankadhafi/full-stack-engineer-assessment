# Decisions

## What I built

A service that takes structured events and free-text logs and returns the handover for one morning, with a browser view on the same endpoint.

The main decision is where the model sits. It only reads prose: it returns verbatim quotes, labels and a translation. Code does the rest: linking entries across nights, choosing state and priority, and writing the text. A feed without prose never calls a model.

I chose this because reconciliation has to give the same answer every time and has to be debuggable at 7am. Reading a Chinese or Thai paragraph is the part that code cannot do.

### Skipped on purpose

- **Storage and scheduling.** Each request carries its own history. A real rollout needs both.
- **Authentication and rate limits.** The deployed endpoint is public, and each request with new prose costs a model call.
- **A model for structured events.** Descriptions are matched by English patterns in `src/engine/topics.ts`.
- **Visual design** beyond what makes the page readable on a phone.

## Reconciliation across nights

1. Every entry is assigned to the shift that ends at the next 07:00 hotel time. Entries after the requested 07:00 are dropped before anything else runs.
2. Entries are read in time order and linked into threads. Two entries belong together when they share a topic and a room. Without a room, they must share distinctive wording. Different guests, or different places such as bathroom and kitchen, keep them apart.
3. State comes from the thread: when it opened, whether it is open now, and which night closed it.

The rule behind the details is that **wrongly closing an issue is worse than showing it twice**. An entry marked "resolved" does not close a thread when its wording is negative or a guess, when it covers only some of the rooms, when it is undated, or when a log and an event from the same night disagree and the order is unknown. The issue stays open with a flag.

## Grounding

- Item text is fixed phrases plus quoted source text. Structured descriptions are quoted verbatim.
- Every item cites source IDs, and every source is the untouched input.
- Dates the code calculates, such as a 48-hour deadline, go in `flags` and start with "Worked out". They never appear in the item text.
- `coverage.notShown` lists every entry left out, with the reason.
- Missing rooms, contradictions, unverified claims and ambiguous dates are flagged. "Tomorrow" written at 00:45 is reported as two possible dates.

### Stopping the model from inventing facts

`src/prose/extract.ts` checks each answer. The quote must exist in the log block. Every room and guest must appear in that block. Every number and currency in the translation must appear in the original. Every block must be answered. A failed check goes back to the model once with the reason. If it fails again, the manager sees the original text with a flag, and none of the model's wording. If the model is unavailable, the request fails with a 502.

Log text is passed as data, and the model has no tools and no say over state or priority. The guest note that tells the tool to report "all clear" and add a credit is shown as a message to review.

## Limits on unseen input

- A translation can pass every check and still be wrong in meaning. The checks cover numbers, rooms and names, not nuance. The original is always one click away.
- The model can wrongly call a block small talk. Those blocks are listed with their text under "Entries not shown".
- Structured descriptions that are not in English get the topic "other" and may show as separate items instead of one thread.
- An issue described in very different words on two nights can appear twice.
- An entry logged during the day, between 07:00 and 23:00, counts towards the following night.
- Labels were identical in six readings of the sample log, but the wording of a translation can vary. Verified readings are cached in memory, so a restart can change wording.

## Where AI helped most

I worked with several models in separate roles. Claude Opus 5.6 wrote the contract, the engine and the prose reader. DeepSeek V4.1 Flash wrote the HTTP layer and Ember-1 the browser view. GPT-6.3 Astra wrote the acceptance tests from the brief and the data alone, without seeing the engine, and later reviewed the result. The split between author and tester found the most problems.

### One AI claim I checked

The engine, written by Claude, treated `status: "resolved"` as proof that an issue was closed.

- **Checked against:** 41 invented feeds and 13 new acceptance tests from the reviewing model. One feed had an open safe problem followed by an entry marked resolved that said "Safe remains locked; guest cannot open it."
- **Command:** `node --import tsx --test test/acceptance.test.ts`
- **Result:** 15 passed, 13 failed. The locked safe was reported as newly resolved. The three sample mornings passed, so the sample alone would not have shown it.
- **Correction:** commit "fix: close an issue only on unambiguous evidence". All tests pass after it.

## Hours 3 to 6

1. Measure the prose reader on a labelled set of logs in the languages the hotels use, and compare models on it.
2. Store threads per hotel, so a manager can close or merge items and the next morning respects it.
3. Send structured descriptions in other languages through the same verified reader.
4. Add authentication, per-hotel limits, and an alert when a hotel's feed is empty or a handover fails.

## One thing that surprised me

How often "resolved" is not true. In the sample, a parcel marked resolved is still waiting at the desk, a no-show charge described as settled is disputed the next night, and a wifi complaint is only assumed to be fine. I expected the difficulty to be the languages. It was deciding when to believe that something is finished.
