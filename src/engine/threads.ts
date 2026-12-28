import type { State } from '../types.js';
import { roomKey, type Entry } from './records.js';
import { BROAD, EPISODIC, PROPERTY } from './topics.js';

/** One issue followed across nights. */
export interface Thread {
  entries: Entry[];
  open: boolean;
  everOpen: boolean;
  closedBy: Entry | null;
  /** Entry that raised the issue again after it had been closed. */
  reopenedBy: Entry | null;
  /** Rooms of a multi-room issue that no entry has closed yet. */
  waiting: string[];
  /** Why an entry that claims a resolution was not accepted as one. */
  doubts: string[];
}

const COMMON = new Set('about after again also another around asked been before being cannot come could does down during from front guest guests have hotel into just last late logged morning need needs night only over please resolved room rooms said says shift should some staff still team that their them then there they this tonight until update were when which will with would'.split(' '));

/** The fault or its fix, not which one it is: "water leak" twice does not make two leaks the same. */
const GENERIC = new Set('aircon back broken charge collected complaint confirmed cool damage deposit fault faulty fix immigration internet issue leak leakage maintenance offline online outage paid passport problem repair reported restored running safe scanner sorted stopped unpaid vendor water wifi work'.split(' '));
const PLACE = /\b(?:bath(?:room)?|shower|toilet|sink|kitchen|balcony|ceiling|bedroom|lobby|pool|roof|basement|car ?park|gym|corridor|staircase|laundry|restaurant)\b/gi;

function words(text: string): Set<string> {
  const found = text.toLowerCase().match(/[\p{L}]{4,}/gu) ?? [];
  return new Set(found.filter((word) => !COMMON.has(word)).map((word) => word.replace(/(?:ing|ed|es|s)$/, '')).filter((word) => !GENERIC.has(word)));
}

function sharedWords(thread: Thread, entry: Entry): number {
  const known = words(thread.entries.map((e) => e.says).join(' '));
  return [...words(entry.says)].filter((word) => known.has(word)).length;
}

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mdm', 'madam', 'dr', 'sir']);

export function sameGuest(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return true;
  const [short, long] = [a, b].map((name) => (name.toLowerCase().match(/\p{L}+/gu) ?? []).filter((part) => !TITLES.has(part))).sort((x, y) => x.length - y.length) as [string[], string[]];
  // "Mr Chen" is Daniel Chen; Alice Park is not Bob Park.
  return short.length > 0 && short.every((part) => long.some((other) => other === part || (part.length === 1 && other.startsWith(part))));
}

export function sharesRoom(a: readonly string[], b: readonly string[]): boolean {
  const known = new Set(a.map(roomKey));
  return b.some((room) => known.has(roomKey(room)));
}

function belongs(thread: Thread, entry: Entry): boolean {
  const topic = thread.entries[0]!.topic;
  if (topic !== entry.topic || entry.undated || thread.entries[0]!.undated) return false;
  // A working scanner submits nothing by itself.
  if (topic === 'immigration' && entry.status === 'resolved' && !/\bpassports?\b|\bsubmi/i.test(entry.says)) return false;
  if (!thread.open && EPISODIC.has(topic)) return false;
  if (!PROPERTY.has(topic) && !thread.entries.every((e) => sameGuest(e.guest, entry.guest))) return false;

  const places = new Set(thread.entries.flatMap((e) => e.says.toLowerCase().match(PLACE) ?? []));
  const place = entry.says.toLowerCase().match(PLACE) ?? [];
  if (places.size > 0 && place.length > 0 && !place.some((name) => places.has(name))) return false;

  const rooms = thread.entries.flatMap((e) => e.rooms);
  if (sharesRoom(rooms, entry.rooms)) return !BROAD.has(topic) || sharedWords(thread, entry) >= 1;
  if (rooms.length > 0 && entry.rooms.length > 0) return false;
  if (topic === 'immigration' && entry.rooms.length === 0 && /\b(?:all|every|both)\b.{0,40}\bpassports?\b|\bpassports?\b.{0,20}\ball\b/i.test(entry.says)) return true;
  // One side names no room. A filed room is strong identity, so only the guest's name can bridge it.
  if (thread.entries.some((e) => e.room !== null) || entry.room !== null) {
    return entry.guest !== null && thread.entries.some((e) => e.guest !== null && sameGuest(e.guest, entry.guest));
  }
  return sharedWords(thread, entry) >= 1;
}

function apply(thread: Thread, entry: Entry): void {
  thread.entries.push(entry);
  if (entry.status === 'open' || entry.status === 'assumed_resolved') {
    if (!thread.open && thread.everOpen) thread.reopenedBy = entry;
    thread.open = true;
    thread.everOpen = true;
    thread.closedBy = null;
    thread.doubts = [];
    const known = new Set(thread.waiting.map(roomKey));
    thread.waiting.push(...entry.targets.filter((room) => !known.has(roomKey(room))));
  } else if (entry.status === 'resolved' && thread.open) {
    if (entry.doubtful) {
      thread.doubts.push('Marked resolved, but the wording does not confirm it.');
      return;
    }
    if (entry.at === null && thread.entries.some((e) => e.status === 'open' && e.at !== null && e.morning === entry.morning)) {
      thread.doubts.push('The log says this was resolved the same night it was reported; which came last is not recorded.');
      return;
    }
    const done = new Set(entry.rooms.map(roomKey));
    const left = done.size === 0 ? [] : thread.waiting.filter((room) => !done.has(roomKey(room)));
    thread.waiting = left;
    if (left.length > 0) return;
    thread.open = false;
    thread.closedBy = entry;
  }
}

function merge(threads: Thread[]): Thread {
  return {
    entries: threads.flatMap((t) => t.entries).sort((a, b) => a.sortAt - b.sortAt),
    open: threads.some((t) => t.open),
    everOpen: threads.some((t) => t.everOpen),
    closedBy: threads.find((t) => t.closedBy)?.closedBy ?? null,
    reopenedBy: threads.find((t) => t.reopenedBy)?.reopenedBy ?? null,
    waiting: threads.flatMap((t) => t.waiting),
    doubts: threads.flatMap((t) => t.doubts),
  };
}

export function buildThreads(entries: readonly Entry[]): Thread[] {
  let threads: Thread[] = [];
  for (const entry of entries) {
    const matches = threads.filter((thread) => belongs(thread, entry));
    // Only a passport backlog legitimately gathers several issues into one; elsewhere the newest match wins.
    const joined = entry.topic === 'immigration' ? matches : matches.slice(-1);
    const thread = joined.length === 0
      ? { entries: [], open: false, everOpen: false, closedBy: null, reopenedBy: null, waiting: [], doubts: [] }
      : joined.length === 1 ? joined[0]! : merge(joined);
    if (joined.length !== 1) threads = [...threads.filter((t) => !joined.includes(t)), thread];
    apply(thread, entry);
  }
  return threads;
}

/** Null means a routine entry closed on an earlier night: nothing to hand over. */
export function stateOf(thread: Thread, morning: string): State | null {
  const first = thread.entries[0]!;
  if (thread.open) return first.morning === morning ? 'new_tonight' : 'still_open';
  if (!thread.everOpen) return thread.entries.at(-1)!.morning === morning ? 'new_tonight' : null;
  if (thread.closedBy!.morning !== morning) return 'resolved_earlier';
  return first.morning === morning ? 'new_tonight' : 'newly_resolved';
}
