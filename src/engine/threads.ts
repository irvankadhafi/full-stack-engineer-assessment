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
}

const COMMON = new Set('about after again also another around asked been before being cannot come could does down during from front guest guests have hotel into just last late logged morning need needs night only over please resolved room rooms said says shift should some staff still team that their them then there they this tonight until update were when which will with would'.split(' '));

function words(text: string): Set<string> {
  const found = text.toLowerCase().match(/[\p{L}]{4,}/gu) ?? [];
  return new Set(found.filter((word) => !COMMON.has(word)).map((word) => word.replace(/(?:ing|ed|es|s)$/, '')));
}

function sharedWords(thread: Thread, entry: Entry): number {
  const known = words(thread.entries.map((e) => e.says).join(' '));
  return [...words(entry.says)].filter((word) => known.has(word)).length;
}

export function sameGuest(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return true;
  const names = (name: string) => name.toLowerCase().match(/[\p{L}]{3,}/gu) ?? [];
  const known = new Set(names(a));
  const other = names(b);
  return known.size === 0 || other.length === 0 || other.some((name) => known.has(name));
}

export function sharesRoom(a: readonly string[], b: readonly string[]): boolean {
  const known = new Set(a.map(roomKey));
  return b.some((room) => known.has(roomKey(room)));
}

function belongs(thread: Thread, entry: Entry): boolean {
  const topic = thread.entries[0]!.topic;
  if (topic !== entry.topic) return false;
  if (!thread.open && EPISODIC.has(topic)) return false;
  if (!PROPERTY.has(topic) && !thread.entries.every((e) => sameGuest(e.guest, entry.guest))) return false;

  const rooms = thread.entries.flatMap((e) => e.rooms);
  if (sharesRoom(rooms, entry.rooms)) return !BROAD.has(topic) || sharedWords(thread, entry) >= 1;
  if (rooms.length > 0 && entry.rooms.length > 0) return false;
  if (topic === 'immigration' && entry.rooms.length === 0 && /\b(?:all|every|both)\b/i.test(entry.says)) return true;
  // One side names no room. A filed room is strong identity, so only the guest's name can bridge it.
  if (thread.entries.some((e) => e.room !== null) || entry.room !== null) {
    return entry.guest !== null && thread.entries.some((e) => e.guest !== null && sameGuest(e.guest, entry.guest));
  }
  return sharedWords(thread, entry) >= 2;
}

function apply(thread: Thread, entry: Entry): void {
  thread.entries.push(entry);
  if (entry.status === 'open' || (entry.status === 'assumed_resolved' && !thread.everOpen)) {
    if (!thread.open && thread.everOpen) thread.reopenedBy = entry;
    thread.open = true;
    thread.everOpen = true;
    thread.closedBy = null;
    if (entry.topic === 'immigration') {
      const known = new Set(thread.waiting.map(roomKey));
      thread.waiting.push(...entry.rooms.filter((room) => !known.has(roomKey(room))));
    }
  } else if (entry.status === 'resolved' && thread.open) {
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
  };
}

export function buildThreads(entries: readonly Entry[]): Thread[] {
  let threads: Thread[] = [];
  for (const entry of entries) {
    const matches = threads.filter((thread) => belongs(thread, entry));
    // Only a passport backlog legitimately gathers several issues into one; elsewhere the newest match wins.
    const joined = entry.topic === 'immigration' ? matches : matches.slice(-1);
    const thread = joined.length === 0
      ? { entries: [], open: false, everOpen: false, closedBy: null, reopenedBy: null, waiting: [] }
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
