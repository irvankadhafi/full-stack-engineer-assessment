import type { State } from '../types.js';
import { statesDone } from './outcome.js';
import type { Entry } from './records.js';
import { roomKey } from './rooms.js';
import { BROAD, EPISODIC, PROPERTY, topicInText } from './topics.js';

/** One issue followed across nights. */
export interface Thread {
  entries: Entry[];
  open: boolean;
  everOpen: boolean;
  closedBy: Entry | null;
  /** Entry that raised the issue again after it had been closed. */
  reopenedBy: Entry | null;
  /** Rooms of the issue that no entry has closed yet. */
  waiting: string[];
  /** Why an entry that claims a resolution was not accepted as one. */
  doubts: string[];
}

const COMMON = new Set('about after again also another around asked been before being cannot come could does down during from front guest guests have hotel into just last late logged morning need needs night only over please resolved room rooms said says shift should some staff still team that their them then there they this today tonight until update were what when where which will with would'.split(' '));
/** The kind of thing, the fault or the fix, but not which one it is. Stems, as `stem` leaves them. */
const GENERIC = new Set('aircon alarm approv attend back broken came card cash charge clean clear collect complaint complet confirm contractor cool damage deposit door done engineer fault faulty fine fix floor good happy immigration internet issue leak leakage level light machine maintenance manager offline online open outage paid panel passport plumber problem repair replac report reset restor running safe scanner sensor servic settl sort spare stop store submitt submit technician test unpaid vendor water wifi wing work'.split(' '));
const PLACE = /\b(?:bath(?:room)?|shower|toilet|sink|kitchen|balcony|ceiling|bedroom|lobby|pool|roof|basement|car ?park|gym|corridor|staircase|laundry|restaurant)\b/g;
/** "3rd floor", "east wing", "lift B": two entries that name different ones are about different things. */
const WHICH_ONE = /\b\d+(?:st|nd|rd|th)\b|\b(?:north|south|east|west)\b|\b(?:lift|elevator|block|tower|gate|door|unit|pump)\s+(?:[a-z]|\d+)\b/g;

interface Traits { words: Set<string>; places: Set<string>; which: Set<string>; rooms: Set<string> }
const traitsCache = new WeakMap<Entry, Traits>();

function traitsOf(entry: Entry): Traits {
  let traits = traitsCache.get(entry);
  if (!traits) {
    const text = entry.says.toLowerCase();
    const stems = (text.match(/\p{L}{4,}|\btv\b/gu) ?? []).filter((word) => !COMMON.has(word)).map((word) => word.replace(/(?:ing|ed|es|s|e)$/, ''));
    traits = {
      words: new Set(stems.filter((word) => !GENERIC.has(word) && !GENERIC.has(`${word}e`))),
      places: new Set(text.match(PLACE)),
      which: new Set(text.match(WHICH_ONE)),
      rooms: new Set(entry.rooms.map(roomKey)),
    };
    traitsCache.set(entry, traits);
  }
  return traits;
}

function overlaps(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const value of b) if (a.has(value)) return true;
  return false;
}

function conflicts(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size > 0 && b.size > 0 && !overlaps(a, b);
}

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mdm', 'madam', 'dr', 'sir']);

export function sameGuest(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return true;
  const [short, long] = [a, b].map((name) => (name.toLowerCase().match(/\p{L}+/gu) ?? []).filter((part) => !TITLES.has(part))).sort((x, y) => x.length - y.length) as [string[], string[]];
  // "Mr Reed" is Owen Reed; Alice Park is not Bob Park.
  return short.length > 0 && short.every((part) => long.some((other) => other === part || (part.length === 1 && other.startsWith(part))));
}

export function sharesRoom(a: readonly string[], b: readonly string[]): boolean {
  const known = new Set(a.map(roomKey));
  return b.some((room) => known.has(roomKey(room)));
}

type Link = 'no' | 'guest' | 'yes';

/** `guest` is the weakest link: only a name connects the two, so it must not be ambiguous. */
function linkTo(thread: Thread, entry: Entry): Link {
  const first = thread.entries[0]!;
  const topic = first.topic;
  if (topic !== entry.topic || entry.isolated || first.isolated) return 'no';
  // A working scanner submits nothing by itself.
  if (topic === 'immigration' && entry.status === 'resolved' && !/\bpassports?\b|\bsubmi|\bregist/i.test(entry.says)) return 'no';
  if (!thread.open && EPISODIC.has(topic)) return 'no';
  if (!PROPERTY.has(topic) && !thread.entries.every((e) => sameGuest(e.guest, entry.guest))) return 'no';

  const mine = traitsOf(entry);
  const theirs = thread.entries.map(traitsOf);
  const any = (key: keyof Traits) => theirs.some((t) => overlaps(t[key], mine[key]));
  const clash = (key: keyof Traits) => !any(key) && theirs.some((t) => conflicts(t[key], mine[key]));
  if (clash('places') || clash('which')) return 'no';

  if (any('rooms')) return !BROAD.has(topic) || any('words') || isVague(entry) ? 'yes' : 'no';
  if (clash('rooms')) return 'no';
  if (topic === 'immigration' && entry.rooms.length === 0 && /\b(?:all|every|everything|both|none pending|backlog)\b/i.test(entry.says)) return 'yes';
  // One side names no room. A filed room is strong identity, so only the guest's name can bridge it.
  if (entry.room !== null || thread.entries.some((e) => e.room !== null)) {
    return entry.guest !== null && thread.entries.some((e) => e.guest !== null && sameGuest(e.guest, entry.guest)) ? 'guest' : 'no';
  }
  return any('words') || any('which') || any('places') ? 'yes' : 'no';
}

const ALL = /\b(?:all|every|everything|none pending|backlog (?:is )?cleared)\b/i;

function coversAll(entry: Entry, waiting: number): boolean {
  return ALL.test(entry.says) || (waiting === 2 && /\bboth\b/i.test(entry.says));
}

/** "Fixed.", "Vendor came, all good now": a result that does not say of what. */
function isVague(entry: Entry): boolean {
  return entry.status === 'resolved' && entry.type !== null && topicInText(entry.says) === null && traitsOf(entry).words.size === 0;
}

function apply(thread: Thread, entry: Entry): void {
  thread.entries.push(entry);
  if (entry.status === 'open' || entry.status === 'assumed_resolved') {
    if (!thread.open && thread.everOpen) thread.reopenedBy = entry;
    thread.open = true;
    thread.everOpen = true;
    thread.closedBy = null;
    thread.doubts = entry.at !== null && thread.entries.some((e) => e.status === 'resolved' && e.at === entry.at) ? ['Entries logged at the same minute disagree about whether this is resolved.'] : [];
    const known = new Set(thread.waiting.map(roomKey));
    thread.waiting.push(...entry.targets.filter((room) => !known.has(roomKey(room))));
    return;
  }
  if (!thread.open) return;
  if (entry.status === 'info') {
    if (statesDone(entry.says, thread.entries[0]!.topic)) thread.doubts.push('An entry reads as if this is finished, but it was not recorded as resolved.');
    return;
  }
  if (!statesDone(entry.says, thread.entries[0]!.topic)) {
    thread.doubts.push('A later entry is marked resolved, but its wording does not confirm that this is finished.');
    return;
  }
  if (entry.at === null && thread.entries.some((e) => e.status === 'open' && e.at !== null && e.morning === entry.morning)) {
    thread.doubts.push('The log says this was resolved the same night it was reported; which came last is not recorded.');
    return;
  }
  const done = new Set(entry.rooms.map(roomKey));
  if (thread.waiting.length > 1 && done.size === 0 && !coversAll(entry, thread.waiting.length)) {
    thread.doubts.push('An entry says this is finished, but not for which rooms.');
    return;
  }
  thread.waiting = done.size === 0 ? [] : thread.waiting.filter((room) => !done.has(roomKey(room)));
  if (thread.waiting.length > 0) return;
  thread.open = false;
  thread.closedBy = entry;
}

const empty = (): Thread => ({ entries: [], open: false, everOpen: false, closedBy: null, reopenedBy: null, waiting: [], doubts: [] });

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

function threadsFor(threads: readonly Thread[], entry: Entry): Thread[] {
  const links = threads.map((thread) => [thread, linkTo(thread, entry)] as const).filter(([, link]) => link !== 'no');
  const sure = links.filter(([, link]) => link === 'yes').map(([thread]) => thread);
  // Only a passport backlog legitimately gathers several issues into one; elsewhere the newest match wins.
  if (sure.length > 0) return entry.topic === 'immigration' ? sure : sure.slice(-1);
  if (links.length === 1) return [links[0]![0]];
  if (links.length > 1 || !isVague(entry) || entry.room === null) return [];
  const sameJob = threads.filter((t) => t.open && !t.entries[0]!.isolated && sharesRoom(t.entries.flatMap((e) => e.rooms), entry.rooms)
    && t.entries.every((e) => sameGuest(e.guest, entry.guest)) && t.entries.some((e) => e.type === entry.type));
  return sameJob.length === 1 ? sameJob : [];
}

export function buildThreads(entries: readonly Entry[]): Thread[] {
  let threads: Thread[] = [];
  for (const entry of entries) {
    const joined = threadsFor(threads, entry);
    const thread = joined.length === 0 ? empty() : joined.length === 1 ? joined[0]! : merge(joined);
    if (joined.length !== 1) threads = [...threads.filter((t) => !joined.includes(t)), thread];
    apply(thread, entry);
  }
  return threads;
}

function related(thread: Thread, entry: Entry): boolean {
  return thread.entries.some((mine) => overlaps(traitsOf(mine).words, traitsOf(entry).words));
}

/** A later entry that reads like the outcome of an open thread but could not be tied to it with certainty. */
export function possibleOutcome(thread: Thread, all: readonly Entry[]): Entry | null {
  const last = thread.entries.at(-1)!;
  const topic = last.topic;
  if (last.isolated) return null;
  const rooms = thread.entries.flatMap((e) => e.rooms);
  const seen = new Set(thread.entries);
  return all.findLast((e) => !seen.has(e) && !e.isolated && !e.hostile && e.status === 'resolved' && e.sortAt >= last.sortAt
    && (e.topic === topic || e.topic === 'other' || BROAD.has(e.topic) || related(thread, e))
    && thread.entries.every((mine) => sameGuest(mine.guest, e.guest))
    && (rooms.length > 0 ? sharesRoom(rooms, e.rooms) : e.rooms.length === 0 && e.topic === topic && (related(thread, e) || traitsOf(e).words.size === 0))
    && !thread.entries.some((mine) => conflicts(traitsOf(mine).which, traitsOf(e).which) || conflicts(traitsOf(mine).places, traitsOf(e).places))
    && statesDone(e.says, topic)) ?? null;
}

/** Null means a routine entry closed on an earlier night: nothing to hand over. */
export function stateOf(thread: Thread, morning: string): State | null {
  const first = thread.entries[0]!;
  if (thread.open) return first.morning === morning ? 'new_tonight' : 'still_open';
  if (!thread.everOpen) return thread.entries.at(-1)!.morning === morning ? 'new_tonight' : null;
  if (thread.closedBy!.morning !== morning) return 'resolved_earlier';
  return first.morning === morning ? 'new_tonight' : 'newly_resolved';
}
