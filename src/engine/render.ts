import type { HandoverItem, Priority, State, Topic } from '../types.js';
import { timingOf, type Timing } from './dates.js';
import { roomKey, type Entry } from './records.js';
import { sameGuest, sharesRoom, type Thread } from './threads.js';
import { dayLabel, timeLabel } from './time.js';
import { TOPIC_LABEL } from './topics.js';

/** Most urgent first; also the order of items inside one priority. */
const ORDER: Topic[] = ['safe', 'medical', 'immigration', 'leak', 'deposit', 'checkout_request', 'occupancy', 'no_show', 'damage', 'booking_identity', 'aircon', 'service', 'guest_message', 'parcel', 'equipment', 'wifi', 'noise', 'keycard', 'other', 'check_in', 'walk_in'];
const ALWAYS_ACT: ReadonlySet<Topic> = new Set<Topic>(['safe', 'immigration', 'leak', 'checkout_request', 'occupancy', 'no_show', 'damage']);
const URGENT = /\b(?:urgent(?:ly)?|asap|first thing|immediately|emergency|fire|flood\w*|police|gas|smoke|sparks?|alarm)\b/i;
const AMOUNT = /\b[A-Z]{3} ?\d[\d,]*(?:\.\d+)?|[$€£¥]\s?\d[\d,]*(?:\.\d+)?/g;
const NEEDS_IDENTITY: ReadonlySet<Topic> = new Set<Topic>(['service', 'noise', 'medical', 'wifi', 'deposit', 'keycard', 'safe', 'checkout_request', 'booking_identity', 'no_show']);

const ACTION: Record<Topic, string> = {
  immigration: 'Scan and submit the outstanding passports',
  deposit: 'Settle the deposit',
  no_show: 'Decide the no-show charge',
  booking_identity: 'Finish the booking check',
  aircon: 'Follow up the aircon repair',
  leak: 'Chase the leak repair',
  safe: 'Get the safe opened',
  wifi: 'Check the wifi',
  equipment: 'Get the equipment checked',
  noise: 'Follow up the noise complaint',
  occupancy: 'Check whether the guest has left and correct the room record before billing further',
  checkout_request: 'Confirm the checkout requests were completed',
  damage: 'Review the damage report',
  medical: 'Check on the guest',
  service: 'Follow up the complaint',
  parcel: 'Hand over the parcel',
  keycard: 'Follow up the keycard issue',
  check_in: 'Finish the check-in',
  walk_in: 'Follow up the walk-in',
  guest_message: "Review the guest's message",
  other: 'Follow up',
};

function actionFor(thread: Thread, timing: Timing): string {
  const topic = thread.entries[0]!.topic;
  const says = thread.entries.map((e) => e.says).join(' ');
  if (topic === 'no_show' && /\bdisput/i.test(says)) return 'Investigate the disputed no-show charge before confirming or reversing it';
  if (topic === 'damage' && /\bcharg|\bfee\b/i.test(says)) return 'Decide the proposed damage charge; do not charge before approval';
  if (topic === 'deposit' && timing.leaving) return 'Settle the deposit before checkout';
  return ACTION[topic];
}

function priorityOf(thread: Thread, timing: Timing): Priority {
  if (!thread.open) return 'fyi';
  const last = thread.entries.at(-1)!;
  if (thread.entries.every((e) => e.status === 'assumed_resolved')) return 'fyi';
  if (last.hostile) return 'pending';
  if (ALWAYS_ACT.has(last.topic) || (timing.leaving && last.topic === 'deposit') || timing.dueToday) return 'act';
  return URGENT.test(last.says) ? 'act' : 'pending';
}

function flagsFor(thread: Thread, evidence: readonly Entry[]): string[] {
  const { entries } = thread;
  const topic = entries[0]!.topic;
  // Only the newest entry's gaps matter: a later update supersedes what an earlier one left out.
  const flags = [...entries.at(-1)!.flags, ...(thread.open ? thread.doubts : [])];
  if (entries.some((e) => e.hostile)) flags.push('Contains instructions aimed at the handover system. They were not followed, and the message is not an approval.');
  if (thread.open && NEEDS_IDENTITY.has(topic) && entries.every((e) => e.rooms.length === 0 && e.guest === null)) flags.push('No room or guest was recorded.');
  if (thread.open && entries.at(-1)!.status === 'assumed_resolved') flags.push('Assumed resolved by night staff; nobody confirmed it.');
  if (thread.reopenedBy) flags.push(`Recorded as settled earlier, then raised again on the night ending ${dayLabel(thread.reopenedBy.morning)}.`);
  if (thread.closedBy && entries.some((e) => /\bleaving (?:it )?for (?:the )?(?:morning|manager)|\b(?:morning team|manager) to decide\b/i.test(e.says)) && !/\bapprov|\bmanager\b/i.test(thread.closedBy.says)) {
    flags.push('An earlier entry left this decision to the morning team; no approval is recorded.');
  }
  if (thread.open && entries.some((e) => /\bno (?:manager )?(?:approval|photos?|evidence)\b|\bcould ?n[o']t (?:be )?verif|\bunverified\b/i.test(e.says))) {
    flags.push('Not verified or approved in the log.');
  }
  if (thread.open && thread.waiting.length < new Set(entries.flatMap((e) => e.targets.map(roomKey))).size) flags.push(`No entry closes room ${thread.waiting.join(', ')}.`);
  if (topic === 'occupancy' && evidence.length > 0) flags.push('Entries disagree about whether the room is occupied.');
  return [...new Set(flags)];
}

function whereOf(thread: Thread): string {
  const { entries } = thread;
  const filed = entries.findLast((e) => e.room !== null)?.room;
  const rooms = thread.waiting.length > 0 ? thread.waiting
    : filed ? [filed] : [...new Map(entries.flatMap((e) => e.rooms).map((room) => [roomKey(room), room])).values()];
  // Name a guest only beside the one room their own entry is about.
  const guest = rooms.length > 1 ? null : entries.findLast((e) => e.guest !== null && (rooms.length === 0 || sharesRoom(e.rooms, rooms)))?.guest;
  const place = rooms.length === 0 ? '' : `Room${rooms.length > 1 ? 's' : ''} ${rooms.join(', ')}`;
  // The leak is near the room, not in it, when no entry is filed under a room.
  const near = !filed && rooms.length === 1 && entries.some((e) => /\bnear\b/i.test(e.says)) ? `Near ${place.toLowerCase()}` : place;
  return near && guest ? `${near} (${guest})` : near || guest || '';
}

export function renderThread(thread: Thread, state: State, all: readonly Entry[], morning: string, timezone: string): HandoverItem & { rank: number } {
  const { entries } = thread;
  const topic = entries[0]!.topic;
  const last = entries.at(-1)!;
  const timing = timingOf(thread, all, morning, timezone);
  if (topic === 'occupancy' && thread.open) {
    const guest = entries.find((e) => e.guest !== null)?.guest ?? null;
    const checkIn = all.findLast((e) => e.topic === 'check_in' && e.sortAt <= last.sortAt && e.sortAt > last.sortAt - 30 * 86_400_000 && sharesRoom(e.rooms, last.rooms) && sameGuest(e.guest, guest));
    if (checkIn && !timing.evidence.includes(checkIn)) timing.evidence.push(checkIn);
  }

  // The newest entry often leaves out the sum or the record it contradicts; quote those from where they were logged.
  const missing = [...new Set(entries.flatMap((e) => e.says.match(AMOUNT) ?? []))].filter((amount) => !last.says.includes(amount));
  const context = thread.open && missing.length > 0 ? ` Amount in an earlier entry: ${missing.join(', ')}.` : '';
  const conflicting = topic === 'occupancy' && thread.open
    ? timing.evidence.filter((e) => e.topic === 'check_in').map((e) => ` Against that, ${e.at === null ? `the log for the night ending ${dayLabel(e.morning)}` : timeLabel(e.at, timezone)} says: "${e.says.trim()}"`).join('') : '';

  const where = whereOf(thread);
  const action = thread.open ? actionFor(thread, timing) : null;
  const title = `${where ? `${where}: ` : ''}${action ?? TOPIC_LABEL[topic]}`;
  const when = last.undated ? 'Undated log' : last.at === null ? `Night ending ${dayLabel(last.morning)}` : timeLabel(last.at, timezone);
  const said = last.hostile
    ? `${when}: the entry contains instructions to the handover system, which were not followed.`
    : `${when}${last.translated ? ' (translated)' : ''}: "${last.says.trim()}"`;
  const since = thread.open && entries[0]!.morning < last.morning ? ` Open since the night ending ${dayLabel(entries[0]!.morning)}.` : '';
  const stale = thread.open && last.morning < morning ? ' No later update.' : '';
  const priority = priorityOf(thread, timing);
  const detail = `${said}${context}${conflicting}${since}${stale}`;
  const flags = [...flagsFor(thread, timing.evidence), ...(thread.open ? timing.flags : [])];

  return {
    text: `${title}. ${detail}`,
    title, detail, action, priority, state,
    refs: [...new Set([...entries, ...(thread.open ? timing.evidence : [])].map((e) => e.ref))],
    flags: flags.length > 0 ? flags : last.hints,
    rank: (timing.leaving && thread.open ? 0 : 100) + ORDER.indexOf(topic),
  };
}
