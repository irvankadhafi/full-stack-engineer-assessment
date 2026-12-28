# Night-shift handover

Turns a hotel's night events and free-text logs into the handover the morning manager reads at 07:00: what to act on, what is pending, what is for information. Every line links to the entry it came from.

The assignment is in [BRIEF.md](BRIEF.md). Design decisions and limits are in [DECISIONS.md](DECISIONS.md). Rules for people and AI agents working on the code are in [AGENTS.md](AGENTS.md).

## Try it

- Browser view: <https://vouch.irvankdhf.com>
- API: `POST https://vouch.irvankdhf.com/handover`

From the root of this repository, with the sample data for 30 May:

```sh
jq -n --slurpfile d data/events.json --rawfile p data/night-logs.md \
  '{hotel: $d[0].hotel, events: $d[0].events, proseText: $p, morningDate: "2026-05-30"}' |
curl -sS -X POST https://vouch.irvankdhf.com/handover -H 'content-type: application/json' --data-binary @- |
jq -r '.items[] | "[\(.priority)] \(.text)"'
```

The first request with a new log takes 15 to 40 seconds, because a model reads it. Repeated requests are cached.

## Run it

Requires Node 22.9 or later.

```sh
npm install
cp .env.example .env      # set LLM_API_KEY
npm run dev               # http://localhost:3000
```

The model is used only to read `proseText`. Model calls are capped per hour (`LLM_MAX_CALLS_PER_HOUR`), because the endpoint is public. Any OpenAI-compatible endpoint works. Without a key, requests that contain events only still work, and requests with prose fail with a 502.

```sh
npm run check             # types
npm test                  # offline, no key needed
npm run build && npm start
docker compose up -d --build   # port 3000 on localhost
```

## API

`POST /handover` takes `hotel`, `events`, `proseText` and `morningDate`. This sends the sample data for 30 May:

```sh
jq -n --slurpfile d data/events.json --rawfile p data/night-logs.md \
  '{hotel: $d[0].hotel, events: $d[0].events, proseText: $p, morningDate: "2026-05-30"}' |
curl -sS -X POST http://localhost:3000/handover -H 'content-type: application/json' --data-binary @-
```

| Status | Meaning |
|---|---|
| 200 | A handover. Read `warnings` too: an empty feed gives a 200 with a warning, never an all-clear. |
| 4xx | The request is invalid, or larger than any real feed (1 MB, 1,000 events, 50,000 characters of log). `error.issues` lists each invalid field and its path. |
| 502 | The handover could not be generated, for example because the model failed or the hourly limit is reached. There are no `items`. |

Besides the required fields, each item has `title`, `action` and `flags`, and the response has `shift`, `coverage` (entries left out, and why) and `requestId`.

Other routes: `GET /` (browser view), `GET /sample` (the sample feed it loads), `GET /healthz`.

## Debugging a bad handover

Logs are JSON lines. Take `requestId` from the response or the browser view and search for it. `handover.done` has the hotel, the morning, item counts by state and priority, and the flagged source IDs. `handover.failed` has the stage and the error code. Guest names and log text are not written to the logs.

## Layout

| Path | Role |
|---|---|
| `src/prose/` | Splits the log into dated blocks, has the model label them, verifies every label |
| `src/engine/` | Links entries into threads, decides what is closed, sets state and priority, writes the text. No model, no I/O |
| `src/app.ts`, `src/validate.ts` | HTTP, validation, logging |
| `public/` | Browser view, plain HTML and JavaScript |
| `test/acceptance.test.ts` | Expected handovers for 28, 29 and 30 May, plus unseen feeds |
| `test/closing.test.ts` | Which later entries may close an issue, and which may not |
