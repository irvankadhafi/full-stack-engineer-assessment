# Fixtures

`reading.json` is the `ProseReading` of `data/night-logs.md`, written by a script and not edited by hand.

- Model: `deepseek-v4.1-flash` through OpenCode Go, the deployed configuration.
- Method: `segmentProse(text, '2026-05-30')`, then `createProseReader(createLlmClient())`.
- The acceptance suite also passed with readings by GPT 6.2 Sol and Claude Opus 5.6. Another model may label or split entries differently.
