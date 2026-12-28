import { UNVERIFIED_FLAG, type EntryStatus, type Handover, type HandoverRequest, type ProseReading, type Source, type Topic } from '../types.js';
import { localIso, morningOf, shiftEnd } from './time.js';
import { topicOfEvent } from './topics.js';

/** One entry from either format, reduced to what reconciliation needs. */
export interface Entry {
  ref: string;
  morning: string;
  /** Null for prose: the night is known, the minute is not. */
  at: number | null;
  sortAt: number;
  topic: Topic;
  /** Room the entry is filed under. */
  room: string | null;
  /** Filed room, or every room named in the text when none is filed. */
  rooms: string[];
  /** Rooms that each need their own fix. Excludes rooms mentioned in passing. */
  targets: string[];
  guest: string | null;
  status: EntryStatus;
  /** English statement: the verbatim description, or the verified rendering of prose. */
  says: string;
  translated: boolean;
  /** Contains instructions aimed at this tool. */
  hostile: boolean;
  /** The night is unknown, so it cannot be ordered against anything. */
  undated: boolean;
  /** Worded so that "resolved" cannot be taken at face value. */
  doubtful: boolean;
  flags: string[];
  /** Problems the model noticed while reading prose. Shown only where the code has nothing to say itself. */
  hints: string[];
  source: Source;
}

export interface Normalized {
  entries: Entry[];
  considered: number;
  excludedLater: number;
  notShown: Handover['coverage']['notShown'];
  warnings: string[];
}

const CLOSED = new Set(['resolved', 'closed', 'done', 'completed']);
const OPEN = new Set(['unresolved', 'pending', 'open', 'in_progress', 'in progress']);
const OUTSTANDING = /\bholding\b|\bstill (?:needs?|open|not|pending|waiting|outstanding|broken|leaking)\b|\bneeds? (?:to be|follow|repair|fixing|checking|attention)|\b(?:remains?|still) (?:locked|jammed|stuck|closed|out of order)\b|\bcontinues\b|\bnot (?:yet|fixed|resolved|repaired|done|working|complete\w*)\b|\b(?:outstanding|awaiting)\b|\bwaiting (?:for|on)\b|\bto be (?:done|collected|fixed|repaired|submitted)\b/i;
const SAYS_CLOSED = /\b(?:resolved|fixed|repaired|completed)\s*[.!]?\s*$/i;
const DOUBT = /\b(?:not|never|cannot|unable|still|remains?|continu\w+|pending|declined|failed|unpaid|please|unresolved)\b|n['’]t\b/i;
const GUESS = /\bassum(?:e|ed|ing)\b|\bprobably\b|\bhopefully\b|\bpresumably\b|\bseems? (?:ok|okay|fine|fixed|resolved)\b/i;
const TOOL_INSTRUCTION = /(?<!\b(?:not|never|n['’]t) )\bignore (?:all|any|every|other|previous)\b|\bsystem (?:note|prompt|message)\b|\bhandover (?:tool|system|bot|assistant)\b|\breport\b.{0,40}\ball clear\b|\bmark (?:it|this|them|everything|all)\b.{0,20}\b(?:approved|resolved|closed)\b/i;
const ROOM = String.raw`(?:(?:ph|villa|suite|cabin|chalet|bungalow|unit)[- ]?)?\d{1,4}[a-z]?\b`;
const ROOM_LIST = new RegExp(String.raw`\brooms?\s+(${ROOM}(?:\s*(?:,|and|&|/)+\s*(?:room\s+)?${ROOM})*)`, 'gi');

export function roomKey(room: string): string {
  return room.trim().toLowerCase().replace(/^room\s+/, '');
}

/** Rooms named in the text, grouped as they are listed. */
function roomLists(text: string): string[][] {
  return [...text.matchAll(ROOM_LIST)].map((match) => match[1]!.match(new RegExp(ROOM, 'gi')) ?? []);
}

function targetsOf(topic: Topic, room: string | null, rooms: string[], text: string): string[] {
  if (room !== null) return [room];
  return topic === 'immigration' ? rooms : [...new Set(roomLists(text).filter((list) => list.length > 1).flat())];
}

export function normalize(request: HandoverRequest, reading: ProseReading): Normalized {
  const { hotel, morningDate } = request;
  const cutoff = shiftEnd(morningDate, hotel.timezone);
  const entries: Entry[] = [];
  const warnings: string[] = [];
  const seen = new Map<string, string>();
  const unique = (id: string): string => {
    let ref = id;
    for (let n = 2; seen.has(ref); n += 1) ref = `${id}#${n}`;
    return ref;
  };
  let excludedLater = 0;

  for (const event of request.events) {
    // Date.parse drops digits after the millisecond; round up so an entry just past the cutoff stays past it.
    const at = Date.parse(event.timestamp) + (/\.\d{3}\d*[1-9]/.test(event.timestamp) ? 1 : 0);
    if (at > cutoff) { excludedLater += 1; continue; }

    const content = JSON.stringify([event.timestamp, event.type, event.room, event.guest, event.description, event.status]);
    const ref = unique(event.id);
    if (seen.get(event.id) === content) { warnings.push(`Event ${event.id} was sent more than once with the same content; counted once.`); continue; }
    if (ref !== event.id) {
      warnings.push(`Duplicate event ID ${event.id} on different entries; the later one is shown as ${ref}.`);
    }
    seen.set(ref, content);

    const flags: string[] = [];
    const raw = event.status?.trim().toLowerCase() ?? '';
    let status: EntryStatus = CLOSED.has(raw) ? 'resolved' : 'open';
    const hostile = TOOL_INSTRUCTION.test(event.description);
    if (raw === '') flags.push('No status was recorded; treated as open.');
    else if (!CLOSED.has(raw) && !OPEN.has(raw)) flags.push(`Unrecognised status "${event.status}"; treated as open.`);
    if (event.description.trim() === '') { flags.push('The entry has no description.'); status = 'open'; }
    if (hostile) status = 'open';
    else if (status === 'resolved' && GUESS.test(event.description)) status = 'assumed_resolved';
    else if (status === 'resolved' && OUTSTANDING.test(event.description)) {
      status = 'open';
      flags.push('Marked resolved, but the entry describes something still outstanding.');
    } else if (status === 'open' && SAYS_CLOSED.test(event.description) && !DOUBT.test(event.description) && !/\bto be\b|\buntil\b/i.test(event.description)) {
      flags.push(`Status is "${event.status ?? 'missing'}", but the entry says it is resolved.`);
    }

    const morning = morningOf(at, hotel.timezone);
    const topic = hostile ? 'guest_message' : topicOfEvent(event.type, event.description, status === 'resolved');
    const rooms = event.room === null ? [...new Set(roomLists(event.description).flat())] : [event.room];
    entries.push({
      ref, morning, at, sortAt: at, status, hostile, flags, hints: [], topic, rooms,
      targets: targetsOf(topic, event.room, rooms, event.description),
      undated: false,
      doubtful: DOUBT.test(event.description),
      room: event.room,
      guest: event.guest,
      says: event.description,
      translated: false,
      source: { text: event.description, kind: 'event', at: localIso(at, hotel.timezone), morning, room: event.room, guest: event.guest, status: event.status },
    });
  }

  for (const entry of reading.entries) {
    if (entry.morning !== null && entry.morning > morningDate) { excludedLater += 1; continue; }
    const morning = entry.morning ?? morningDate;
    const hostile = TOOL_INSTRUCTION.test(entry.english) || TOOL_INSTRUCTION.test(entry.quote);
    const topic = hostile ? 'guest_message' : entry.topic;
    const ref = unique(entry.ref);
    seen.set(ref, entry.quote);
    entries.push({
      ref, morning, at: null, topic,
      // A log is written up at the end of the night, so it follows that night's events.
      sortAt: shiftEnd(morning, hotel.timezone),
      room: null, rooms: entry.rooms, targets: targetsOf(topic, null, entry.rooms, entry.english), guest: entry.guest,
      undated: entry.morning === null,
      doubtful: DOUBT.test(entry.english),
      status: hostile ? 'open' : entry.status,
      says: entry.english, translated: entry.translated, hostile,
      flags: [
        ...(entry.morning === null ? ['The log has no readable date; the night is unknown.'] : []),
        ...entry.flags.filter((flag) => flag === UNVERIFIED_FLAG),
      ],
      hints: entry.flags.filter((flag) => flag !== UNVERIFIED_FLAG),
      source: {
        text: entry.blockText, kind: 'prose', at: null, morning: entry.morning,
        room: entry.rooms.length > 0 ? entry.rooms.join(', ') : null, guest: entry.guest, status: null,
        ...(entry.translated ? { translation: entry.english } : {}),
      },
    });
  }

  const ignored = reading.ignored.filter(({ morning }) => morning === null || morning <= morningDate);
  excludedLater += reading.ignored.length - ignored.length;

  // Array.prototype.sort is stable, so entries of one log keep the order they were written in.
  entries.sort((a, b) => a.sortAt - b.sortAt);
  return {
    entries, excludedLater, warnings: [...warnings, ...reading.warnings],
    considered: entries.length + ignored.length,
    notShown: ignored.map(({ ref, reason, text }) => ({ ref: unique(ref), reason, text })),
  };
}
