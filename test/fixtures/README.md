# Fixtures

`reading.json` is the `ProseReading` of `data/night-logs.md`, written by a script and not edited by hand.

- Model: `cx/gpt-6.2-sol`, called through the omp command line.
- Method: `segmentProse(text, '2026-05-30')`, then `createProseReader(createLlmClient(env))` against a local bridge that passed the system and user prompt to `omp -p`.
- The acceptance suite also passed with an earlier reading by Claude Opus 5.6. Another model may label or split entries differently.
