import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHandover } from '../src/engine/index.js';
import type { Handover, HandoverRequest, ProseReading } from '../src/types.js';

export function load(path: string) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

export function checked(request: HandoverRequest, reading: ProseReading = { entries: [], ignored: [], warnings: [] }): Handover {
  const h: Handover = buildHandover(structuredClone(request), structuredClone(reading));
  assert.deepEqual(h, buildHandover(structuredClone(request), structuredClone(reading)));
  assert.equal(h.morningDate, request.morningDate);
  const cutoff = Date.parse(`${request.morningDate}T07:00:00${request.hotel.timezone}`);
  const events = request.events.filter(e => Date.parse(e.timestamp) <= cutoff);
  const entries = reading.entries.filter(e => !e.morning || e.morning <= request.morningDate);
  const accounted = new Set<string>();
  const rank = { act: 0, pending: 1, fyi: 2 };
  let previous = 0;
  for (const [ref, source] of Object.entries(h.sources)) {
    if (source.kind === 'event') {
      assert.ok(events.some(e => e.description === source.text && e.timestamp === source.at && e.room === source.room), ref);
    } else {
      assert.ok(source.text && request.proseText.includes(source.text), ref);
      assert.ok(entries.some(e => e.ref === ref && e.blockText.includes(source.text)) || reading.ignored.some(e => e.ref === ref && e.text === source.text), ref);
    }
  }
  for (const item of h.items) {
    assert.ok(rank[item.priority] >= previous, `out of priority order: ${item.title}`);
    previous = rank[item.priority];
    assert.ok(item.refs.length && item.text.trim(), item.title);
    const numbers = new Set<string>();
    for (const ref of item.refs) {
      const source = h.sources[ref];
      assert.ok(source, `missing ${ref}`);
      accounted.add(ref);
      const fields = [source.text, source.room, source.guest, source.at, source.morning];
      if (source.at) {
        const event = events.find(e => e.id === ref);
        if (event) assert.equal(source.text, event.description);
      }
      for (const n of fields.join(' ').match(/\d+/g) ?? []) numbers.add(String(Number(n)));
    }
    for (const n of item.text.match(/\d+/g) ?? []) assert.ok(numbers.has(String(Number(n))), `unsupported ${n}: ${item.text}`);
  }
  for (const { ref, reason } of h.coverage.notShown) {
    assert.ok(reason.trim() && !accounted.has(ref), ref);
    accounted.add(ref);
  }
  assert.equal(accounted.size, h.coverage.considered);
  for (const e of [...events, ...entries]) assert.ok(accounted.has('id' in e ? e.id : e.ref), JSON.stringify(e));
  assert.equal(h.coverage.excludedLater, request.events.length - events.length + reading.entries.length - entries.length);
  return h;
}
