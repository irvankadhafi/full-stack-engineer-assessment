import { buildApp } from './app.js';
import { buildHandover } from './engine/index.js';
import { createProseReader } from './prose/extract.js';
import { createLlmClient } from './prose/llm.js';

const port = Number(process.env.PORT ?? 3000);

const app = buildApp({
  readProse: createProseReader(createLlmClient()),
  build: buildHandover,
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
});

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'server.shutdown');
  // A model call can outlast the grace period of the host; give up before being killed.
  setTimeout(() => process.exit(1), 8_000).unref();
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error({ signal, err: error }, 'server.shutdown_failed');
    process.exit(1);
  }
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ port, host: '0.0.0.0' });
} catch (error) {
  app.log.error({ err: error }, 'server.listen_failed');
  process.exit(1);
}
