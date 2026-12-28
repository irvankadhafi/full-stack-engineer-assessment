import assert from 'node:assert/strict';
import test from 'node:test';
import type { FeedEvent, ProseEntry, ProseReading } from '../src/types.js';
import { checked } from './helpers.js';

const hotel = { id: 'hill', name: 'Hill Inn', timezone: '+05:30' };
let n = 0;
const event = (day: string, description: string, extra: Partial<FeedEvent> = {}): FeedEvent =>
  ({ id: `e${++n}`, timestamp: `2027-03-${day}T01:00:00+05:30`, type: 'maintenance', room: '84', guest: null, description, status: 'unresolved', ...extra });
const done = (description: string, extra: Partial<FeedEvent> = {}) => event('08', description, { status: 'resolved', ...extra });

/** What happens to `opened` after `later`, on the morning of 8 March. */
function after(opened: FeedEvent, later: FeedEvent) {
  const h = checked({ hotel, events: [opened, later], proseText: '', morningDate: '2027-03-08' });
  const item = h.items.find((i) => i.refs[0] === opened.id || i.refs.includes(opened.id));
  assert.ok(item);
  return item;
}

for (const [problem, update, extra = {}] of [
  ['Leak from ceiling.', 'Leak getting worse, plumber no answer.'],
  ['Leak from ceiling.', 'Leak: bucket placed, plumber called.'],
  ['Safe jammed.', 'Safe remains locked; technician working on it.'],
  ['Safe jammed.', 'Safe jammed. Job ticket opened.'],
  ['Safe jammed.', 'Safe code reset. Guest cannot open the safe.'],
  ['Aircon broken.', 'Aircon technician replaced the fuse. Unit remains out of order.'],
  ['Aircon broken.', 'Aircon remains broken. Replacement keycard issued after moving guest.'],
  ['Aircon broken.', 'Aircon: work to begin next week.'],
  ['Aircon broken.', 'Aircon fixed?'],
  ['Leak from ceiling.', 'The leak stopped for the inspection; water returned before dawn.'],
  ['Safe jammed.', 'Safe opened for inspection, but the passport is still trapped inside.'],
  ['Wifi down.', 'Wifi stayed stable during a test, then dropped again when the guest tried it.'],
  ['Deposit unpaid.', 'Deposit marked collected; refund is waiting for manager approval.', { type: 'deposit_issue' }],
  ['Lift B stopped at level 3.', 'Lift B is back in service for one trip, then stopped at level 3.', { room: null }],
  ['Noise from the bar.', 'Noise was quiet for ten minutes, then became loud again after security left.', { type: 'complaint' }],
  ['Aircon broken.', 'Aircon might be fixed.'],
  ['Safe jammed.', 'Tried master key, safe jammed, no luck.'],
  ['Aircon broken.', 'Aircon checked by vendor, compressor dead, part on order.'],
  ['Aircon broken.', 'Aircon temporary fix, vendor coming back Monday.'],
  ['Deposit unpaid.', 'Deposit: guest says will pay at checkout.', { type: 'deposit_issue' }],
  ['Passport not scanned.', 'Passport scanned, submission to follow in the morning.', { type: 'compliance' }],
] as const) test(`stays open when the "resolved" entry says: ${update}`, () => {
  const item = after(event('07', problem, extra), done(update, extra));
  assert.equal(item.state, 'still_open');
  assert.ok(item.flags.length > 0);
});

for (const [problem, update, extra = {}] of [
  ['Leak from ceiling.', 'Leak stopped, not dripping any more.'],
  ['Leak from ceiling.', 'Plumber attended, leak fixed, carpet still drying.'],
  ['Safe jammed.', "Guest couldn't remember code; safe opened with master key."],
  ['Aircon broken.', 'Vendor fixed it, guest still happy.'],
  ['Deposit unpaid.', 'Deposit paid. First card declined, second card went through.', { type: 'deposit_issue' }],
  ['Passport not scanned.', 'Passport scanned and submitted.', { type: 'compliance' }],
  ['Deposit unpaid.', 'The security deposit was collected on the second card attempt.', { type: 'deposit_issue' }],
  ['Guaranteed no-show, not charged.', 'No-show charge was reversed after cancellation was verified.', { type: 'no_show' }],
  ['Safe jammed.', 'Technician could not open it at first, then the safe was opened with a master key.'],
] as const) test(`closes when the "resolved" entry says: ${update}`, () => {
  assert.equal(after(event('07', problem, extra), done(update, extra)).state, 'newly_resolved');
});

for (const [problem, update] of [
  ['Leak on 3rd floor.', 'Leak on 5th floor fixed.'],
  ['Wifi down in east wing.', 'Wifi restored in west wing.'],
  ['Lift A stuck.', 'Lift B serviced, running.'],
  ['Coffee machine broken.', 'Washing machine repaired.'],
] as const) test(`"${update}" does not close "${problem}"`, () => {
  assert.equal(after(event('07', problem, { room: null }), done(update, { room: null })).state, 'still_open');
});

test('a likely outcome that cannot be tied to the issue is offered, not assumed', () => {
  const update = done('Guest paid SGD 100 cash at desk.', { type: 'finance_note' });
  const item = after(event('07', 'Deposit unpaid.', { type: 'deposit_issue' }), update);
  assert.equal(item.state, 'still_open');
  assert.ok(item.refs.includes(update.id) && item.flags.some((flag) => flag.includes(update.description)));
  assert.doesNotMatch(item.text, /No later update/);
});

for (const [update, waiting] of [
  ['3 of the 4 passports submitted.', ['204', '207', '210', '211']],
  ['Passports submitted.', ['204', '207', '210', '211']],
  ['Both passports submitted.', ['204', '207', '210', '211']],
  ['Passports for 204 and 207 submitted.', ['210', '211']],
] as const) test(`a partial backlog stays open: ${update}`, () => {
  const item = after(
    event('07', 'Passports for rooms 204, 207, 210, 211 need submitting.', { type: 'compliance', room: null }),
    done(update, { type: 'compliance', room: null }),
  );
  assert.equal(item.state, 'still_open');
  for (const room of waiting) assert.match(item.title, new RegExp(room));
});

test('entries logged at the same minute stay open whatever their order', () => {
  const broken = event('08', 'Aircon broken.');
  const repaired = done('Aircon repaired.');
  const a = checked({ hotel, events: [broken, repaired], proseText: '', morningDate: '2027-03-08' });
  const b = checked({ hotel, events: [repaired, broken], proseText: '', morningDate: '2027-03-08' });
  assert.deepEqual(a, b);
  assert.notEqual(a.items[0]?.priority, 'fyi');
  assert.ok(a.items[0]!.flags.length > 0);
});

test('a first report marked resolved is still raised when it describes an open problem', () => {
  const h = checked({ hotel, events: [done('Guest cannot open safe.')], proseText: '', morningDate: '2027-03-08' });
  assert.equal(h.items[0]?.priority, 'act');
  assert.ok(h.items[0]!.flags.length > 0);
});

test('a guest who was moved is not named beside the room under repair', () => {
  const h = checked({ hotel, events: [event('08', 'Aircon broken. Guest moved to room 90.', { guest: 'Ann Lee' })], proseText: '', morningDate: '2027-03-08' });
  assert.doesNotMatch(h.items[0]!.title, /Ann Lee/);
});

test('a guess does not lower the priority of a safety report', () => {
  const smoke = event('08', 'Smell of smoke in corridor, checked, probably from outside.', { status: 'resolved' });
  const h = checked({ hotel, events: [smoke], proseText: '', morningDate: '2027-03-08' });
  assert.equal(h.items[0]?.priority, 'act');
});

for (const status of ['info', 'resolved', 'assumed_resolved'] as const) test(`a hazard in the log is raised even when the reader labelled it ${status}`, () => {
  const text = 'Room 84 guest smelled smoke near the corridor, found nothing.';
  const h = checked({ hotel, events: [], proseText: text, morningDate: '2027-03-08' }, {
    entries: [{ ref: 'log-1', blockRef: 'log-1', morning: '2027-03-08', blockText: text, quote: text, topic: 'other', rooms: ['84'], guest: null, status, english: text, translated: false, flags: [] }],
    ignored: [], warnings: [],
  });
  assert.equal(h.items[0]?.priority, 'act');
});

test('the last room of a list with ", and" is not lost', () => {
  const item = after(
    event('07', 'Passports for rooms 101, 102, and 103 need submitting.', { type: 'compliance', room: null }),
    done('Passports for rooms 101 and 102 submitted.', { type: 'compliance', room: null }),
  );
  assert.equal(item.state, 'still_open');
  assert.match(item.title, /103/);
});

test('after a partial repair the item quotes the room that is still broken', () => {
  const item = after(event('07', 'Aircon broken in rooms 101 and 102.', { room: null }), done('Aircon repaired in room 101.', { room: '101' }));
  assert.match(item.title, /Room 102/);
  assert.match(item.detail, /broken in rooms 101 and 102/);
  assert.ok(item.flags.some((flag) => flag.includes('102')));
});

const read = (text: string, over: Partial<ProseEntry>): ProseReading => ({
  entries: [{ ref: 'log-1', blockRef: 'log-1', morning: '2027-03-08', blockText: text, quote: text, topic: 'other', rooms: [], guest: null, status: 'open', english: text, translated: false, flags: [], ...over }],
  ignored: [], warnings: [],
});

test('a topic the text does not mention cannot choose the action', () => {
  const text = 'Quiet night. No incidents.';
  const h = checked({ hotel, events: [], proseText: text, morningDate: '2027-03-08' }, read(text, { topic: 'safe' }));
  assert.ok(h.items.every((i) => i.priority !== 'act' && !/safe/i.test(i.title)));
});

test('a translation cannot close an issue when the original contains a negation', () => {
  const text = '84房保险箱没修好，客人没有现金。';
  const h = checked({ hotel, events: [], proseText: text, morningDate: '2027-03-08' },
    read(text, { topic: 'safe', rooms: ['84'], status: 'resolved', translated: true, english: 'Room 84: safe repaired. Guest has no cash.' }));
  assert.equal(h.items[0]?.priority, 'act');
  assert.ok(h.items[0]!.flags.length > 0);
});

for (const status of ['info', 'resolved'] as const) test(`an unpaid deposit is raised even when the reader labels it other and ${status}`, () => {
  const text = 'Room 84 deposit was never taken.';
  const h = checked({ hotel, events: [], proseText: text, morningDate: '2027-03-08' }, read(text, { rooms: ['84'], status }));
  assert.equal(h.items[0]?.priority, 'pending');
  assert.match(h.items[0]!.title, /deposit/i);
});
