import { UNVERIFIED_FLAG, type EntryStatus, type HandoverRequest, type ProseReading, type Source, type Topic } from '../types.js';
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
  guest: string | null;
  status: EntryStatus;
  /** English statement: the verbatim description, or the verified rendering of prose. */
  says: string;
  translated: boolean;
  /** Contains instructions aimed at this tool. */
  hostile: boolean;
  flags: string[];
  /** Problems the model noticed while reading prose. Shown only where the code has nothing to say itself. */
  hints: string[];
  source: Source;
}

export interface Normalized {
  entries: Entry[];
  considered: number;
  excludedLater: number;
  notShown: { ref: string; reason: string }[];
  warnings: string[];
}

const CLOSED = new Set(['resolved', 'closed', 'done', 'completed']);
const OPEN = new Set(['unresolved', 'pending', 'open', 'in_progress', 'in progress']);
const OUTSTANDING = /\bholding\b|\bstill (?:needs?|open|not|pending|waiting|outstanding|broken|leaking)\b|\bneeds? (?:to be|follow|repair|fixing|checking|attention)|\bnot (?:yet|fixed|resolved|repaired|done|working|complete\w*)\b|\b(?:outstanding|awaiting)\b|\bwaiting (?:for|on)\b|\bto be (?:done|collected|fixed|repaired|submitted)\b/i;
const SAYS_CLOSED = /(?:^|[.;:!]\s*)(?:now |all )?(?:resolved|fixed|done|completed)\s*[.!]?\s*$/i;
const TOOL_INSTRUCTION = /\bignore (?:all|any|every|other|previous|the)\b|\bsystem (?:note|prompt|message)\b|\bhandover (?:tool|system|bot|assistant)\b|\breport\b.{0,40}\ball clear\b|\bmark (?:it|this|them|everything|all)\b.{0,20}\b(?:approved|resolved|closed)\b/i;
const ROOM_LIST = /\brooms?\s+(\d{1,4}[a-z]?\b(?:\s*(?:,|and|&|\/)+\s*\d{1,4}[a-z]?\b)*)/gi;

export function roomKey(room: string): string {
  return room.trim().toLowerCase().replace(/^room\s+/, '');
}

function roomsIn(text: string): string[] {
  return [...new Set([...text.matchAll(ROOM_LIST)].flatMap((match) => match[1]!.match(/\d{1,4}[a-z]?/gi) ?? []))];
}

export function normalize(request: HandoverRequest, reading: ProseReading): Normalized {
  const { hotel, morningDate } = request;
  const cutoff = shiftEnd(morningDate, hotel.timezone);
  const entries: Entry[] = [];
  const warnings: string[] = [];
  const seen = new Map<string, string>();
  let excludedLater = 0;

  for (const event of request.events) {
    const at = Date.parse(event.timestamp);
    if (at > cutoff) { excludedLater += 1; continue; }

    const content = JSON.stringify([event.timestamp, event.type, event.room, event.guest, event.description, event.status]);
    let ref = event.id;
    if (seen.get(ref) === content) { warnings.push(`Event ${event.id} was sent more than once with the same content; counted once.`); continue; }
    if (seen.has(ref)) {
      for (let n = 2; seen.has(ref); n += 1) ref = `${event.id}#${n}`;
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
    else if (status === 'resolved' && OUTSTANDING.test(event.description)) {
      status = 'open';
      flags.push('Marked resolved, but the entry describes something still outstanding.');
    } else if (status === 'open' && SAYS_CLOSED.test(event.description)) {
      flags.push(`Status is "${event.status ?? 'missing'}", but the entry says it is resolved.`);
    }

    const morning = morningOf(at, hotel.timezone);
    entries.push({
      ref, morning, at, sortAt: at, status, hostile, flags, hints: [],
      topic: hostile ? 'guest_message' : topicOfEvent(event.type, event.description, status === 'resolved'),
      room: event.room,
      rooms: event.room === null ? roomsIn(event.description) : [event.room],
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
    entries.push({
      ref: entry.ref, morning, at: null,
      // A log is written up at the end of the night, so it follows that night's events.
      sortAt: shiftEnd(morning, hotel.timezone),
      topic: hostile ? 'guest_message' : entry.topic,
      room: null, rooms: entry.rooms, guest: entry.guest,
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
    notShown: ignored.map(({ ref, reason }) => ({ ref, reason })),
  };
}
