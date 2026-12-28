# Fixtures

`reading.json` is the `ProseReading` of `data/night-logs.md`, written by a script and not edited by hand.

- Model: `anthropic/claude-opus-5-6`, the configured default of the agent harness (omp). The harness does not report which model answered a call.
- Method: `segmentProse(text, '2026-05-30')`, then `createProseReader(complete)`, where `complete` passed the system and user prompt to the harness `completion()` helper.
- Not exercised: `createLlmClient` and any OpenAI-compatible endpoint. Another model may label or split entries differently.
