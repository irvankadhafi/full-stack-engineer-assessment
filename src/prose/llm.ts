import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { GenerationError } from '../types.js';

export type Complete = (prompt: { system: string; user: string }) => Promise<{ text: string; model: string }>;

const RETRY_DELAY_MS = 500;
const MAX_RUNNING = 4;
const reply = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string().min(1) }) })).min(1) });

/** Missing configuration only fails when the model is needed: a feed without prose works without one. */
export function createLlmClient(env: NodeJS.ProcessEnv = process.env): Complete {
  const { LLM_BASE_URL: baseUrl, LLM_API_KEY: apiKey, LLM_MODEL: model } = env;
  const timeoutMs = Number(env.LLM_TIMEOUT_MS || 45_000);

  const maxPerHour = Number(env.LLM_MAX_CALLS_PER_HOUR || 60);
  let temperature: number | undefined = 0;
  // shortcut: one counter per process, move it to shared storage when more than one instance runs.
  let recent: number[] = [];
  let running = 0;
  // OpenCode asks clients for a stable session ID; other providers ignore the header.
  const session = randomUUID();

  return async ({ system, user }) => {
    if (!baseUrl || !URL.canParse(baseUrl) || !apiKey || !model || !(timeoutMs > 0) || !(Number.isInteger(maxPerHour) && maxPerHour > 0)) {
      throw new GenerationError('llm_not_configured', 'Set LLM_BASE_URL, LLM_API_KEY and LLM_MODEL (and positive numbers for LLM_TIMEOUT_MS and LLM_MAX_CALLS_PER_HOUR) to read prose logs.');
    }
    const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
    for (let attempt = 1; ; attempt++) {
      const hourAgo = Date.now() - 3_600_000;
      recent = recent.filter((at) => at > hourAgo);
      if (recent.length >= maxPerHour) throw new GenerationError('llm_budget_exhausted', 'The hourly limit on model calls is reached. Try again later.');
      if (running >= MAX_RUNNING) throw new GenerationError('llm_busy', 'Too many logs are being read right now. Try again in a minute.');
      recent.push(Date.now());
      running++;
      const sent = temperature;
      const result = await send(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, 'user-agent': 'vouch-night-handover/0.1', 'x-opencode-session': session },
        body: JSON.stringify({ model, messages, temperature: sent, stream: false, response_format: { type: 'json_object' } }),
      }, timeoutMs).finally(() => { running--; });
      if ('content' in result) return { text: result.content, model };
      if (result.rejectsTemperature && sent !== undefined) {
        // Some models only accept their default temperature. Remembered, and not counted as the one retry.
        temperature = undefined;
        attempt--;
        continue;
      }
      if (!result.retryable || attempt === 2) throw new GenerationError('llm_http_error', `The model request failed: ${result.reason}${attempt === 2 ? ', twice' : ''}.`);
      await sleep(RETRY_DELAY_MS);
    }
  };
}

// Errors carry no response body and no `cause`: either could echo the prose or the key.
async function send(url: string, request: RequestInit, timeoutMs: number): Promise<{ content: string } | { reason: string; retryable: boolean; rejectsTemperature?: boolean }> {
  let body: string;
  try {
    const response = await fetch(url, { ...request, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      const rejectsTemperature = response.status === 400 && /temperature/i.test(await response.text());
      if (!response.bodyUsed) await response.body?.cancel();
      return { reason: `HTTP ${response.status}`, retryable: response.status === 429 || response.status >= 500, rejectsTemperature };
    }
    body = await response.text();
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new GenerationError('llm_timeout', `The model did not answer within ${timeoutMs} ms.`);
    }
    return { reason: 'network error', retryable: true };
  }
  try {
    return { content: reply.parse(JSON.parse(body)).choices[0]!.message.content };
  } catch {
    throw new GenerationError('llm_bad_output', 'The model endpoint did not return a chat completion.');
  }
}
