import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { ProseReader } from './prose/extract.js';
import { segmentProse } from './prose/segment.js';
import {
  BadRequestError,
  GenerationError,
  type Handover,
  type HandoverRequest,
  type Log,
  type ProseReading,
} from './types.js';
import { parseRequest } from './validate.js';

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const STATIC_FILES: Record<string, { file: string; contentType: string }> = {
  '/': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', contentType: 'text/javascript; charset=utf-8' },
  '/style.css': { file: 'style.css', contentType: 'text/css; charset=utf-8' },
};

export interface AppDeps {
  readProse: ProseReader;
  build: (request: HandoverRequest, reading: ProseReading) => Handover;
  logger?: FastifyServerOptions['logger'];
}

function offsetMinutes(timezone: string): number {
  if (timezone === 'Z') return 0;
  const sign = timezone[0] === '-' ? -1 : 1;
  return sign * (Number(timezone.slice(1, 3)) * 60 + Number(timezone.slice(4, 6)));
}

function morningFor(timestamp: string, timezone: string): string {
  const local = new Date(Date.parse(timestamp) + offsetMinutes(timezone) * 60_000);
  const date = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  if (local.getUTCHours() >= 7) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function countBy<T>(items: T[], key: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const name = key(item);
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? true,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    bodyLimit: 2 * 1024 * 1024,
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', String(request.id));
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const requestId = String(request.id);
    reply.header('x-request-id', requestId);
    const status = typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    if (status < 500) {
      const code = error.code ?? 'BAD_REQUEST';
      request.log.warn({ requestId, code, statusCode: status, stage: 'request' }, 'handover.rejected');
      return reply.code(status).send({ error: { code, message: error.message, issues: [], requestId } });
    }
    request.log.error({ requestId, code: error.code ?? 'INTERNAL_ERROR', stage: 'request', error: error.message }, 'handover.failed');
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error', issues: [], requestId } });
  });

  app.setNotFoundHandler((request, reply) => {
    const requestId = String(request.id);
    reply.header('x-request-id', requestId);
    return reply.code(404).send({
      error: { code: 'NOT_FOUND', message: 'Route not found', issues: [], requestId },
    });
  });

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/sample', async () => {
    const [eventsJson, proseText] = await Promise.all([
      readFile(new URL('../data/events.json', import.meta.url), 'utf8'),
      readFile(new URL('../data/night-logs.md', import.meta.url), 'utf8'),
    ]);
    const data = JSON.parse(eventsJson) as { hotel: HandoverRequest['hotel']; events: HandoverRequest['events'] };
    const hotel = { id: data.hotel.id, name: data.hotel.name, timezone: data.hotel.timezone };
    const mornings = new Set<string>();
    for (const event of data.events) mornings.add(morningFor(event.timestamp, hotel.timezone));
    const latest = [...mornings].sort().at(-1) ?? new Date().toISOString().slice(0, 10);
    for (const block of segmentProse(proseText, latest).blocks) {
      if (block.morning) mornings.add(block.morning);
    }
    return { hotel, events: data.events, proseText, mornings: [...mornings].sort() };
  });

  for (const [route, entry] of Object.entries(STATIC_FILES)) {
    app.get(route, async (_request, reply) => {
      const content = await readFile(new URL(`../public/${entry.file}`, import.meta.url));
      return reply
        .header('Content-Type', entry.contentType)
        .header('Content-Security-Policy', CSP)
        .header('X-Content-Type-Options', 'nosniff')
        .send(content);
    });
  }

  app.post('/handover', async (request, reply) => {
    const started = performance.now();
    const requestId = String(request.id);
    let stage = 'validate';
    let body: HandoverRequest | undefined;

    try {
      body = parseRequest(request.body);
      request.log.info(
        { requestId, hotelId: body.hotel.id, morningDate: body.morningDate, eventCount: body.events.length },
        'handover.start',
      );

      stage = 'segment';
      const segmented = segmentProse(body.proseText, body.morningDate);

      stage = 'extract';
      const reading: ProseReading = segmented.blocks.length === 0
        ? { entries: [], ignored: [], warnings: [] }
        : await deps.readProse(segmented.blocks, request.log as Log);

      stage = 'build';
      const handover = deps.build(body, reading);
      const warnings = [...new Set([...handover.warnings, ...segmented.warnings])];
      const response = { ...handover, warnings, requestId };

      request.log.info(
        {
          requestId,
          hotelId: body.hotel.id,
          morningDate: body.morningDate,
          eventCount: body.events.length,
          proseBlockCount: segmented.blocks.length,
          itemsByState: countBy(handover.items, (item) => item.state),
          itemsByPriority: countBy(handover.items, (item) => item.priority),
          warningCount: warnings.length,
          flaggedRefs: [...new Set(handover.items.filter((item) => item.flags.length > 0).flatMap((item) => item.refs))],
          durationMs: Math.round(performance.now() - started),
        },
        'handover.done',
      );
      return reply.code(200).send(response);
    } catch (error) {
      const hotelId = body?.hotel.id;
      const morningDate = body?.morningDate;

      if (error instanceof BadRequestError) {
        request.log.warn({ requestId, code: 'INVALID_REQUEST', stage, issues: error.issues }, 'handover.rejected');
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: error.message, issues: error.issues, requestId },
        });
      }
      if (error instanceof GenerationError) {
        request.log.error(
          { requestId, hotelId, morningDate, code: error.code, stage, error: error.message },
          'handover.failed',
        );
        return reply.code(502).send({
          error: { code: error.code, message: error.message, issues: [], requestId },
        });
      }
      request.log.error(
        { requestId, hotelId, morningDate, code: 'INTERNAL_ERROR', stage, error: error instanceof Error ? error.message : String(error) },
        'handover.failed',
      );
      return reply.code(500).send({
        error: { code: 'INTERNAL_ERROR', message: 'Internal server error', issues: [], requestId },
      });
    }
  });

  return app;
}
