import { UNVERIFIED_FLAG, type EntryStatus, type Handover, type HandoverRequest, type ProseReading, type Source, type Topic } from '../types.js';
import { hasNegation, isGuess, statesDone, statesHazard, statesProblem } from './outcome.js';
import { roomKey, roomLists } from './rooms.js';
import { localIso, morningOf, shiftEnd } from './time.js';
import { supportsTopic, topicInText, topicOfEvent } from './topics.js';

/** One entry from either format, reduced to what reconciliation needs. */
export interface Entry {
  ref: string;
  morning: string;
  /** Null for prose: the night is known, the minute is not. */
  at: number | null;
  sortAt: number;
  topic: Topic;
  /** The feed's own event type; null for prose. */
  type: string | null;
  /** Room the entry is filed under. */
  room: string | null;
  /** Filed room, or the rooms the text is about when none is filed. */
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
  undated: boolean;
  /** Undated or unreadable: it must not be linked to anything. */
  isolated: boolean;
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
/** Never mere background: an entry about one of these is an issue until it says it is finished. */
const ISSUES: ReadonlySet<Topic> = new Set<Topic>(['safe', 'leak', 'immigration', 'occupancy', 'damage', 'medical']);
const NO_ROOMS: ReadonlySet<string> = new Set();
const SAYS_CLOSED = /\b(?:resolved|fixed|repaired|completed)\s*(?:[.!]\s*)?$/i;
const TOOL_INSTRUCTION = /(?<!\b(?:not|never|n['’]t) )\bignore (?:all|any|every|other|previous)\b|\bsystem (?:note|prompt|message)\b|\bhandover (?:tool|system|bot|assistant)\b|\breport\b.{0,40}\ball clear\b|\bmark (?:it|this|them|everything|all)\b.{0,20}\b(?:approved|resolved|closed)\b/i;

function targetsOf(topic: Topic, room: string | null, lists: string[][]): string[] {
  if (room !== null) return [room];
  return [...new Set(lists.filter((list) => topic === 'immigration' || list.length > 1).flat())];
}

export function normalize(request: HandoverRequest, reading: ProseReading): Normalized {
  const { hotel, morningDate } = request;
  const cutoff = shiftEnd(morningDate, hotel.timezone);
  const entries: Entry[] = [];
  const warnings: string[] = [];
  const seen = new Map<string, string>();
  const suffixes = new Map<string, number>();
  const unique = (id: string): string => {
    if (!seen.has(id)) return id;
    let n = suffixes.get(id) ?? 2;
    while (seen.has(`${id}#${n}`)) n += 1;
    suffixes.set(id, n);
    return `${id}#${n}`;
  };
  let excludedLater = 0;

  const known = new Set<string>();
  for (const event of request.events) {
    if (Date.parse(event.timestamp) > cutoff) continue;
    if (event.room !== null) known.add(roomKey(event.room));
    for (const room of roomLists(event.description, NO_ROOMS).flat()) known.add(roomKey(room));
  }
  for (const entry of reading.entries) if (entry.morning === null || entry.morning <= morningDate) for (const room of entry.rooms) known.add(roomKey(room));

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
    const topic = hostile ? 'guest_message' : topicOfEvent(event.type, event.description, status === 'resolved');
    if (raw === '') flags.push('No status was recorded; treated as open.');
    else if (!CLOSED.has(raw) && !OPEN.has(raw)) flags.push(`Unrecognised status "${event.status}"; treated as open.`);
    if (event.description.trim() === '') { flags.push('The entry has no description.'); status = 'open'; }
    if (hostile) status = 'open';
    else if (status === 'resolved' && isGuess(event.description)) status = 'assumed_resolved';
    else if (status === 'resolved' && statesProblem(event.description, topic)) {
      status = 'open';
      flags.push('Marked resolved, but the entry describes something still outstanding.');
    } else if (status === 'open' && !statesProblem(event.description, topic) && SAYS_CLOSED.test(event.description) && statesDone(event.description, topic)) {
      flags.push(`Status is "${event.status ?? 'missing'}", but the entry says it is resolved.`);
    }

    const morning = morningOf(at, hotel.timezone);
    const lists = event.room === null ? roomLists(event.description, known) : [];
    entries.push({
      ref, morning, at, sortAt: at, status, hostile, flags, hints: [], topic, type: event.type.trim().toLowerCase(),
      rooms: event.room === null ? [...new Set(lists.flat())] : [event.room],
      targets: targetsOf(topic, event.room, lists),
      undated: false,
      isolated: false,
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
    const topic = hostile ? 'guest_message' : entry.topic !== 'other' && supportsTopic(entry.topic, entry.english) ? entry.topic : topicInText(entry.english) ?? 'other';
    const lists = roomLists(entry.english, known);
    // A note about one room often mentions another ; it is about the first, or the first list.
    const rooms = topic === 'immigration' ? entry.rooms : lists[0] ?? entry.rooms.slice(0, 1);
    // A translation can turn "not repaired" into "repaired", so it may not close anything the original negates.
    const uncertain = entry.translated && entry.status === 'resolved' && hasNegation(entry.quote);
    const lying = (entry.status === 'resolved' && statesProblem(entry.english, topic)) || (entry.status === 'info' && (ISSUES.has(topic) || statesHazard(entry.english) || statesProblem(entry.english, topic)) && !statesDone(entry.english, topic));
    const ref = unique(entry.ref);
    seen.set(ref, entry.quote);
    entries.push({
      ref, morning, at: null, topic, type: null,
      // A log is written up at the end of the night, so it follows that night's events.
      sortAt: shiftEnd(morning, hotel.timezone),
      room: null, rooms, targets: targetsOf(topic, null, topic === 'immigration' ? [entry.rooms] : [rooms]), guest: entry.guest,
      undated: entry.morning === null,
      isolated: entry.morning === null || entry.flags.includes(UNVERIFIED_FLAG),
      // A guest's note is always for a person to read, however the model labelled it.
      status: topic === 'guest_message' || lying || uncertain ? 'open' : entry.status,
      says: entry.english, translated: entry.translated, hostile,
      flags: [
        ...(entry.morning === null ? ['The log has no readable date; the night is unknown.'] : []),
        ...entry.flags.filter((flag) => flag === UNVERIFIED_FLAG),
        ...(uncertain && !lying ? ['The original contains a negation. Check it before treating this as finished.'] : []),
        ...(lying ? ['The log reader saw nothing to do here, but the entry describes an open issue.'] : []),
      ],
      hints: entry.flags.filter((flag) => flag !== UNVERIFIED_FLAG).map((flag) => `Noted while reading the log: ${flag}`),
      source: {
        text: entry.blockText, kind: 'prose', at: null, morning: entry.morning,
        room: entry.rooms.length > 0 ? entry.rooms.join(', ') : null, guest: entry.guest, status: null,
        ...(entry.translated ? { translation: entry.english } : {}),
      },
    });
  }

  const ignored = reading.ignored.filter(({ morning }) => morning === null || morning <= morningDate);
  excludedLater += reading.ignored.length - ignored.length;

  // Input order must not matter. At the same minute an open report goes last, so it is never closed by a tie.
  // The sort is stable, so entries of one log keep the order they were written in.
  entries.sort((a, b) => a.sortAt - b.sortAt || (a.at === null || b.at === null ? Number(a.at === null) - Number(b.at === null)
    : Number(a.status !== 'resolved') - Number(b.status !== 'resolved') || (a.ref < b.ref ? -1 : 1)));
  return {
    entries, excludedLater, warnings: [...warnings, ...reading.warnings],
    considered: entries.length + ignored.length,
    notShown: ignored.map(({ ref, reason, text }) => ({ ref: unique(ref), reason, text })),
  };
}
