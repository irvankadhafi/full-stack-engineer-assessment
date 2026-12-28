import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestError, type HandoverRequest } from '../src/types.js';
import { parseRequest } from '../src/validate.js';

function valid(): HandoverRequest {
  return {
    hotel: { id: 'h1', name: 'Hotel One', timezone: '+08:00' },
    events: [
      {
        id: 'e1',
        timestamp: '2026-05-26T00:20:00+08:00',
        type: 'maintenance',
        room: '112',
        guest: null,
        description: 'Aircon not cooling.',
        status: 'unresolved',
      },
    ],
    proseText: 'Quiet night.',
    morningDate: '2026-05-30',
  };
}

function issuesOf(body: unknown): { path: string; message: string }[] {
  try {
    parseRequest(body);
  } catch (error) {
    assert.ok(error instanceof BadRequestError);
    assert.ok(error.issues.length > 0);
    return error.issues;
  }
  assert.fail('expected BadRequestError');
}

function pathsOf(body: unknown): string[] {
  return issuesOf(body).map((issue) => issue.path);
}

test('accepts a valid request and fills missing nullable event fields', () => {
  const body = valid();
  const event = body.events[0]!;
  const input = {
    ...body,
    hotel: { ...body.hotel, rooms: 40 },
    events: [{ id: event.id, timestamp: event.timestamp, type: event.type, description: event.description, extra: 'ignored' }],
  };
  const parsed = parseRequest(input);
  assert.equal(parsed.hotel.id, 'h1');
  assert.equal(parsed.hotel.name, 'Hotel One');
  assert.equal(parsed.hotel.timezone, '+08:00');
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0]!.room, null);
  assert.equal(parsed.events[0]!.guest, null);
  assert.equal(parsed.events[0]!.status, null);
  assert.equal('extra' in parsed.events[0]!, false);
  assert.equal('rooms' in parsed.hotel, false);
});

test('allows unknown status strings, Z and boundary offsets, and null fields', () => {
  for (const timezone of ['Z', '+00:00', '-00:00', '+14:00', '-14:00', '+05:30']) {
    const body = valid();
    body.hotel.timezone = timezone;
    assert.equal(parseRequest(body).hotel.timezone, timezone);
  }
  for (const timestamp of [
    '2026-05-26T00:20:00Z',
    '2026-05-26T00:20:00.123+08:00',
    '2026-05-26T00:20:00-05:30',
    '2028-02-29T23:59:59+14:00',
  ]) {
    const body = valid();
    body.events[0]!.timestamp = timestamp;
    assert.equal(parseRequest(body).events[0]!.timestamp, timestamp);
  }
  const body = valid();
  body.events[0]!.status = 'some_future_status';
  body.events[0]!.room = null;
  body.events[0]!.guest = null;
  assert.equal(parseRequest(body).events[0]!.status, 'some_future_status');
});

test('rejects non-object bodies', () => {
  for (const body of [null, undefined, 'x', 42, []]) {
    const issues = issuesOf(body);
    assert.equal(issues.length, 1);
    assert.equal(issues[0]!.path, '');
    assert.ok(issues[0]!.message);
  }
});

test('rejects missing and invalid hotel fields', () => {
  for (const field of ['id', 'name'] as const) {
    const body = valid() as unknown as Record<string, unknown>;
    body.hotel = { ...(body.hotel as object), [field]: '' };
    assert.deepEqual(pathsOf(body), [`hotel.${field}`]);

    const missing = valid() as unknown as Record<string, unknown>;
    const hotel = { ...(missing.hotel as object) } as Record<string, unknown>;
    delete hotel[field];
    missing.hotel = hotel;
    assert.deepEqual(pathsOf(missing), [`hotel.${field}`]);
  }

  for (const timezone of ['', 'UTC', 'Asia/Singapore', '+8:00', '+15:00', '+14:30', '-14:01', '+08:60', 'z']) {
    const body = valid();
    body.hotel.timezone = timezone;
    assert.deepEqual(pathsOf(body), ['hotel.timezone'], timezone);
  }

  const noHotel = valid() as unknown as Record<string, unknown>;
  delete noHotel.hotel;
  assert.deepEqual(pathsOf(noHotel), ['hotel']);
});

test('rejects missing or unreal morningDate', () => {
  for (const date of ['2026-02-30', '2026-02-29', '2026-13-01', '2026-04-31', '2026-5-30', '30-05-2026', '']) {
    const body = valid();
    body.morningDate = date;
    assert.deepEqual(pathsOf(body), ['morningDate'], date);
  }
  const missing = valid() as unknown as Record<string, unknown>;
  delete missing.morningDate;
  assert.deepEqual(pathsOf(missing), ['morningDate']);
});

test('rejects non-array events and non-string proseText', () => {
  const events = valid() as unknown as Record<string, unknown>;
  events.events = {};
  assert.deepEqual(pathsOf(events), ['events']);

  const prose = valid() as unknown as Record<string, unknown>;
  prose.proseText = 5;
  assert.deepEqual(pathsOf(prose), ['proseText']);

  const noProse = valid() as unknown as Record<string, unknown>;
  delete noProse.proseText;
  assert.deepEqual(pathsOf(noProse), ['proseText']);
});

test('rejects invalid events with the exact field path', () => {
  const cases: [string, (event: Record<string, unknown>) => void][] = [
    ['events[0].id', (event) => { event.id = ''; }],
    ['events[0].type', (event) => { event.type = ''; }],
    ['events[0].description', (event) => { delete event.description; }],
    ['events[0].timestamp', (event) => { event.timestamp = '2026-02-30T00:00:00Z'; }],
    ['events[0].timestamp', (event) => { event.timestamp = '2026-05-26T25:00:00Z'; }],
    ['events[0].timestamp', (event) => { event.timestamp = '2026-05-26T00:20:00'; }],
    ['events[0].timestamp', (event) => { event.timestamp = '2026-05-26T00:20:00+15:00'; }],
    ['events[0].timestamp', (event) => { event.timestamp = '2026-05-26'; }],
    ['events[0].room', (event) => { event.room = 204; }],
    ['events[0].guest', (event) => { event.guest = 7; }],
    ['events[0].status', (event) => { event.status = false; }],
  ];
  for (const [path, mutate] of cases) {
    const body = valid();
    const event = body.events[0] as unknown as Record<string, unknown>;
    mutate(event);
    assert.deepEqual(pathsOf(body), [path], path);
  }

  for (const field of ['id', 'timestamp', 'type', 'description']) {
    const body = valid();
    const event = body.events[0] as unknown as Record<string, unknown>;
    delete event[field];
    assert.deepEqual(pathsOf(body), [`events[0].${field}`], field);
  }

  const body = valid();
  body.events[0] = null as never;
  assert.deepEqual(pathsOf(body), ['events[0]']);
});

test('reports every problem at once with path and message', () => {
  const issues = issuesOf({
    hotel: { id: '', name: 4, timezone: '+15:00' },
    events: [{ id: '', timestamp: 'nope', type: '', description: 3 }],
    proseText: null,
    morningDate: '2026-02-30',
  });
  assert.deepEqual(
    issues.map((issue) => issue.path),
    [
      'hotel.id',
      'hotel.name',
      'hotel.timezone',
      'events[0].id',
      'events[0].timestamp',
      'events[0].type',
      'events[0].description',
      'proseText',
      'morningDate',
    ],
  );
  for (const issue of issues) assert.ok(issue.message.length > 0);
});

test('rejects input far beyond a real feed and treats blank fields as not recorded', () => {
  const body = valid();
  const event = body.events[0]!;
  assert.deepEqual(pathsOf({ ...body, events: Array(2_001).fill(event) }), ['events']);
  assert.deepEqual(pathsOf({ ...body, proseText: 'x'.repeat(60_001) }), ['proseText']);
  assert.deepEqual(pathsOf({ ...body, events: [{ ...event, description: 'x'.repeat(10_001) }] }), ['events[0].description']);
  const blank = parseRequest({ ...body, events: [{ ...event, room: '', guest: '  ' }] }).events[0]!;
  assert.deepEqual([blank.room, blank.guest], [null, null]);
});
