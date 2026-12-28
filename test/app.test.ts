import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../src/app.js';
import { buildHandover } from '../src/engine/index.js';
import { segmentProse } from '../src/prose/segment.js';
import {
  GenerationError,
  type Handover,
  type HandoverRequest,
  type ProseReading,
} from '../src/types.js';

const emptyReading: ProseReading = { entries: [], ignored: [], warnings: [] };
const PROSE = await readFile(new URL('../data/night-logs.md', import.meta.url), 'utf8');

function baseRequest(): HandoverRequest {
  return {
    hotel: { id: 'hotel-test', name: 'Test Hotel', timezone: '+08:00' },
    events: [],
    proseText: '',
    morningDate: '2026-05-30',
  };
}

function fakeHandover(request: HandoverRequest, reading: ProseReading): Handover {
  return {
    morningDate: request.morningDate,
    hotel: request.hotel,
    shift: { start: `${request.morningDate}T00:00:00+08:00`, end: `${request.morningDate}T07:00:00+08:00` },
    items: [],
    sources: {},
    warnings: [...reading.warnings, 'engine warning'],
    coverage: { considered: 0, excludedLater: 0, notShown: [] },
  };
}

function makeApp(overrides: Partial<AppDeps> = {}) {
  return buildApp({
    readProse: async () => emptyReading,
    build: fakeHandover,
    logger: false,
    ...overrides,
  });
}

function post(app: FastifyInstance, payload: unknown) {
  return app.inject({
    method: 'POST',
    url: '/handover',
    headers: { 'content-type': 'application/json' },
    payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

function assertErrorShape(body: Record<string, any>, requestId: string): void {
  assert.equal('items' in body, false, 'error response must not look like a handover');
  assert.equal(typeof body.error, 'object');
  assert.equal(typeof body.error.code, 'string');
  assert.ok(body.error.code.length > 0);
  assert.equal(typeof body.error.message, 'string');
  assert.ok(Array.isArray(body.error.issues));
  assert.equal(body.error.requestId, requestId);
}

test('empty feed passes through as 200 with requestId and no reader call', async () => {
  let readerCalls = 0;
  const app = makeApp({
    readProse: async () => {
      readerCalls++;
      return emptyReading;
    },
    build: buildHandover,
  });
  const res = await post(app, baseRequest());
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.morningDate, '2026-05-30');
  assert.deepEqual(body.items, []);
  assert.equal(body.requestId, res.headers['x-request-id']);
  assert.ok(typeof res.headers['x-request-id'] === 'string' && res.headers['x-request-id'].length > 0);
  assert.ok(body.warnings.includes('No input received; verify the feed.'));
  assert.equal(readerCalls, 0);
  await app.close();
});

test('prose requests are segmented, read once, and warnings are merged', async () => {
  let calls = 0;
  let seenBlocks: unknown[] = [];
  const app = makeApp({
    readProse: async (blocks) => {
      calls++;
      seenBlocks = blocks;
      return { ...emptyReading, warnings: ['reading warning'] };
    },
  });
  const request = { ...baseRequest(), proseText: PROSE };
  const res = await post(app, request);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(calls, 1);
  const expected = segmentProse(PROSE, request.morningDate);
  assert.ok(expected.blocks.length > 0);
  assert.deepEqual(seenBlocks, expected.blocks);
  assert.ok(body.warnings.includes('reading warning'));
  assert.ok(body.warnings.includes('engine warning'));
  for (const warning of expected.warnings) assert.ok(body.warnings.includes(warning));
  assert.equal(body.requestId, res.headers['x-request-id']);
  await app.close();
});

test('segment warnings are merged into the response warnings', async () => {
  const proseText = '- Room 101 leak reported.\n';
  const expected = segmentProse(proseText, '2026-05-30');
  assert.ok(expected.warnings.length > 0);
  const app = makeApp();
  const res = await post(app, { ...baseRequest(), proseText });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  for (const warning of expected.warnings) assert.ok(body.warnings.includes(warning));
  await app.close();
});

test('log entries from later nights neither reach the reader nor count against the limit', async () => {
  const seen: string[] = [];
  const app = makeApp({ readProse: async (blocks) => { seen.push(...blocks.map((b) => b.text)); return { entries: [], ignored: [], warnings: [] }; } });
  const later = Array.from({ length: 201 }, (_, i) => `- later ${i}`).join('\n');
  const res = await post(app, { ...baseRequest(), proseText: `## Night of 29 May 2026\n- tonight\n\n## Night of 30 May 2026\n${later}` });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(seen, ['tonight']);
  await app.close();
});

test('malformed JSON is rejected as 4xx with the error shape', async () => {
  const app = makeApp();
  const res = await post(app, '{"hotel":');
  assert.ok(res.statusCode >= 400 && res.statusCode < 500);
  const body = res.json();
  assertErrorShape(body, res.headers['x-request-id'] as string);
  await app.close();
});

test('wrong content type is rejected as 4xx with the error shape', async () => {
  const app = makeApp();
  const res = await app.inject({
    method: 'POST',
    url: '/handover',
    headers: { 'content-type': 'text/plain' },
    payload: 'hello',
  });
  assert.ok(res.statusCode >= 400 && res.statusCode < 500);
  const body = res.json();
  assertErrorShape(body, res.headers['x-request-id'] as string);
  await app.close();
});

test('every validation rejection is a 4xx with the offending path', async () => {
  const event = () => ({
    id: 'e1',
    timestamp: '2026-05-26T00:20:00+08:00',
    type: 'maintenance',
    room: '112',
    guest: null,
    description: 'Aircon not cooling.',
    status: 'unresolved',
  });
  const cases: { name: string; path: string; mutate: (body: Record<string, any>) => void }[] = [
    { name: 'empty hotel id', path: 'hotel.id', mutate: (b) => { b.hotel.id = ''; } },
    { name: 'missing hotel name', path: 'hotel.name', mutate: (b) => { delete b.hotel.name; } },
    { name: 'timezone too large', path: 'hotel.timezone', mutate: (b) => { b.hotel.timezone = '+15:00'; } },
    { name: 'timezone past 14:00', path: 'hotel.timezone', mutate: (b) => { b.hotel.timezone = '+14:30'; } },
    { name: 'timezone not an offset', path: 'hotel.timezone', mutate: (b) => { b.hotel.timezone = 'Asia/Singapore'; } },
    { name: 'unreal morning date', path: 'morningDate', mutate: (b) => { b.morningDate = '2026-02-30'; } },
    { name: 'malformed morning date', path: 'morningDate', mutate: (b) => { b.morningDate = 'May 30'; } },
    { name: 'missing morning date', path: 'morningDate', mutate: (b) => { delete b.morningDate; } },
    { name: 'events not array', path: 'events', mutate: (b) => { b.events = {}; } },
    { name: 'missing events', path: 'events', mutate: (b) => { delete b.events; } },
    { name: 'proseText wrong type', path: 'proseText', mutate: (b) => { b.proseText = 42; } },
    { name: 'missing proseText', path: 'proseText', mutate: (b) => { delete b.proseText; } },
    { name: 'missing hotel', path: 'hotel', mutate: (b) => { delete b.hotel; } },
    { name: 'empty event id', path: 'events[0].id', mutate: (b) => { b.events[0].id = ''; } },
    { name: 'unreal event date', path: 'events[0].timestamp', mutate: (b) => { b.events[0].timestamp = '2026-02-30T00:00:00Z'; } },
    { name: 'event hour 25', path: 'events[0].timestamp', mutate: (b) => { b.events[0].timestamp = '2026-05-26T25:00:00Z'; } },
    { name: 'event without offset', path: 'events[0].timestamp', mutate: (b) => { b.events[0].timestamp = '2026-05-26T00:20:00'; } },
    { name: 'event offset out of range', path: 'events[0].timestamp', mutate: (b) => { b.events[0].timestamp = '2026-05-26T00:20:00+15:00'; } },
    { name: 'empty event type', path: 'events[0].type', mutate: (b) => { b.events[0].type = ''; } },
    { name: 'event description wrong type', path: 'events[0].description', mutate: (b) => { b.events[0].description = null; } },
    { name: 'missing event description', path: 'events[0].description', mutate: (b) => { delete b.events[0].description; } },
    { name: 'event room wrong type', path: 'events[0].room', mutate: (b) => { b.events[0].room = 112; } },
    { name: 'event guest wrong type', path: 'events[0].guest', mutate: (b) => { b.events[0].guest = 3; } },
    { name: 'event status wrong type', path: 'events[0].status', mutate: (b) => { b.events[0].status = true; } },
    { name: 'missing event timestamp', path: 'events[0].timestamp', mutate: (b) => { delete b.events[0].timestamp; } },
  ];

  const app = makeApp();
  for (const testCase of cases) {
    const body = { ...baseRequest(), events: [event()] } as Record<string, any>;
    testCase.mutate(body);
    const res = await post(app, body);
    assert.equal(res.statusCode, 400, testCase.name);
    const parsed = res.json();
    assertErrorShape(parsed, res.headers['x-request-id'] as string);
    assert.equal(parsed.error.code, 'INVALID_REQUEST', testCase.name);
    assert.ok(
      parsed.error.issues.some((issue: { path: string; message: string }) => issue.path === testCase.path && issue.message.length > 0),
      `${testCase.name}: expected issue at ${testCase.path}, got ${JSON.stringify(parsed.error.issues)}`,
    );
  }

  const nonObject = await post(app, '[]');
  assert.equal(nonObject.statusCode, 400);
  assertErrorShape(nonObject.json(), nonObject.headers['x-request-id'] as string);
  await app.close();
});

test('GenerationError from the reader returns 502 with its code and no items', async () => {
  const app = makeApp({
    readProse: async () => {
      throw new GenerationError('llm_failed', 'model call failed');
    },
  });
  const res = await post(app, { ...baseRequest(), proseText: PROSE });
  assert.equal(res.statusCode, 502);
  const body = res.json();
  assertErrorShape(body, res.headers['x-request-id'] as string);
  assert.equal(body.error.code, 'llm_failed');
  assert.equal(body.error.message, 'model call failed');
  assert.deepEqual(body.error.issues, []);
  await app.close();
});

test('GenerationError from the builder returns 502 with its code and no items', async () => {
  const app = makeApp({
    build: () => {
      throw new GenerationError('build_failed', 'could not build handover');
    },
  });
  const res = await post(app, baseRequest());
  assert.equal(res.statusCode, 502);
  const body = res.json();
  assertErrorShape(body, res.headers['x-request-id'] as string);
  assert.equal(body.error.code, 'build_failed');
  await app.close();
});

test('unexpected errors return 500 without internals or a stack', async () => {
  const app = makeApp({
    build: () => {
      throw new Error('secret internal details');
    },
  });
  const res = await post(app, baseRequest());
  assert.equal(res.statusCode, 500);
  const body = res.json();
  assertErrorShape(body, res.headers['x-request-id'] as string);
  assert.equal(body.error.code, 'INTERNAL_ERROR');
  const raw = JSON.stringify(body);
  assert.equal(raw.includes('secret internal details'), false);
  assert.equal(raw.includes('at '), false);
  assert.equal(raw.includes('stack'), false);
  await app.close();
});

test('body over 2 MB is rejected', async () => {
  const app = makeApp();
  const res = await post(app, { ...baseRequest(), proseText: 'x'.repeat(2 * 1024 * 1024 + 100) });
  assert.equal(res.statusCode, 413);
  assertErrorShape(res.json(), res.headers['x-request-id'] as string);
  await app.close();
});

test('GET /healthz, /sample and static files respond with expected shapes and headers', async () => {
  const app = makeApp();
  const health = await app.inject({ method: 'GET', url: '/healthz' });
  assert.equal(health.statusCode, 200);
  assert.ok(health.headers['x-request-id']);

  const sampleRes = await app.inject({ method: 'GET', url: '/sample' });
  assert.equal(sampleRes.statusCode, 200);
  const sample = sampleRes.json();
  assert.equal(sample.hotel.id, 'lumen-sg');
  assert.ok(Array.isArray(sample.events) && sample.events.length > 0);
  assert.ok(sample.proseText.includes('Night logs'));
  assert.ok(Array.isArray(sample.mornings));
  for (const morning of ['2026-05-28', '2026-05-29', '2026-05-30']) {
    assert.ok(sample.mornings.includes(morning), `missing morning ${morning}`);
  }
  assert.deepEqual(sample.mornings, [...sample.mornings].sort());

  const index = await app.inject({ method: 'GET', url: '/' });
  assert.equal(index.statusCode, 200);
  assert.match(String(index.headers['content-type']), /^text\/html/);
  assert.match(String(index.headers['content-security-policy']), /default-src 'self'/);
  assert.match(String(index.headers['content-security-policy']), /script-src 'self'/);
  assert.match(String(index.headers['content-security-policy']), /style-src 'self'/);
  assert.match(String(index.headers['content-security-policy']), /connect-src 'self'/);
  assert.equal(String(index.headers['content-security-policy']).includes('unsafe-inline'), false);
  assert.ok(index.body.includes('<!doctype html>'));

  const js = await app.inject({ method: 'GET', url: '/app.js' });
  assert.equal(js.statusCode, 200);
  assert.match(String(js.headers['content-type']), /javascript/);
  assert.equal(js.headers['cache-control'], 'no-cache');
  const css = await app.inject({ method: 'GET', url: '/style.css' });
  assert.equal(css.statusCode, 200);
  assert.match(String(css.headers['content-type']), /^text\/css/);

  for (const url of ['/package.json', '/README.md', '/nope.js']) {
    const missing = await app.inject({ method: 'GET', url });
    assert.equal(missing.statusCode, 404, url);
    assert.equal(missing.json().error.code, 'NOT_FOUND');
  }
  await app.close();
});

test('structured logs carry the debugging fields but no guest names or source text', async () => {
  const lines: string[] = [];
  const app = makeApp({
    logger: { level: 'info', stream: { write(line: string) { lines.push(line); } } },
    readProse: async () => emptyReading,
    build: (request) => ({
      ...fakeHandover(request, emptyReading),
      items: [
        {
          text: 'Act on the leak in room 112.',
          priority: 'act',
          state: 'new_tonight',
          refs: ['e1'],
          title: 'Leak in 112',
          detail: '',
          action: null,
          flags: ['needs confirmation'],
        },
      ],
      warnings: ['one warning'],
    }),
  });
  const request = {
    ...baseRequest(),
    events: [
      {
        id: 'e1',
        timestamp: '2026-05-30T01:00:00+08:00',
        type: 'maintenance',
        room: '112',
        guest: 'Zed Secretguest',
        description: 'Very secret leak description',
        status: 'unresolved',
      },
    ],
  };
  const ok = await post(app, request);
  assert.equal(ok.statusCode, 200);

  const rejected = await post(app, { ...request, morningDate: '2026-02-30' });
  assert.equal(rejected.statusCode, 400);

  const failed = await post(app, request);
  assert.equal(failed.statusCode, 200);

  const parsed = lines.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Record<string, any>);
  const start = parsed.find((entry) => entry.msg === 'handover.start');
  const done = parsed.find((entry) => entry.msg === 'handover.done');
  const rejectedLog = parsed.find((entry) => entry.msg === 'handover.rejected');
  assert.ok(start);
  assert.equal(start.hotelId, 'hotel-test');
  assert.equal(start.morningDate, '2026-05-30');
  assert.ok(done);
  assert.equal(done.hotelId, 'hotel-test');
  assert.equal(done.morningDate, '2026-05-30');
  assert.equal(done.eventCount, 1);
  assert.equal(done.proseBlockCount, 0);
  assert.deepEqual(done.itemsByState, { new_tonight: 1 });
  assert.deepEqual(done.itemsByPriority, { act: 1 });
  assert.equal(done.warningCount, 1);
  assert.deepEqual(done.flaggedRefs, ['e1']);
  assert.equal(typeof done.durationMs, 'number');
  assert.ok(rejectedLog);
  assert.equal(rejectedLog.code, 'INVALID_REQUEST');

  const raw = lines.join('\n');
  assert.equal(raw.includes('Secretguest'), false);
  assert.equal(raw.includes('secret leak'), false);
  assert.equal(raw.includes('Act on the leak'), false);
  await app.close();
});

test('GenerationError and unexpected errors log handover.failed with code, stage and error', async () => {
  const lines: string[] = [];
  const app = makeApp({
    logger: { level: 'info', stream: { write(line: string) { lines.push(line); } } },
    readProse: async () => {
      throw new GenerationError('llm_timeout', 'model timed out');
    },
  });
  const res = await post(app, { ...baseRequest(), proseText: PROSE });
  assert.equal(res.statusCode, 502);
  const parsed = lines.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Record<string, any>);
  const failed = parsed.find((entry) => entry.msg === 'handover.failed');
  assert.ok(failed);
  assert.equal(failed.code, 'llm_timeout');
  assert.equal(failed.stage, 'extract');
  assert.ok(String(failed.error).includes('model timed out'));
  assert.equal(failed.hotelId, 'hotel-test');
  assert.equal(failed.morningDate, '2026-05-30');
  await app.close();
});
