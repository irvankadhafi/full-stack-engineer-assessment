/** Shared contract. Every module depends on this file; change it deliberately. */

export interface Hotel { id: string; name: string; timezone: string }

export interface FeedEvent {
  id: string;
  /** ISO 8601 with offset; already validated. */
  timestamp: string;
  type: string;
  room: string | null;
  guest: string | null;
  description: string;
  status: string | null;
}

export interface HandoverRequest {
  hotel: Hotel;
  events: FeedEvent[];
  proseText: string;
  /** YYYY-MM-DD; the shift ends at 07:00 hotel time on this date. */
  morningDate: string;
}

export const TOPICS = [
  'immigration', 'deposit', 'no_show', 'booking_identity', 'aircon', 'leak', 'safe', 'wifi',
  'equipment', 'noise', 'occupancy', 'checkout_request', 'damage', 'medical', 'service',
  'parcel', 'keycard', 'check_in', 'walk_in', 'guest_message', 'other',
] as const;
export type Topic = (typeof TOPICS)[number];

/** assumed_resolved: the writer guessed it is fine but nobody confirmed. It never closes a thread. */
export type EntryStatus = 'open' | 'resolved' | 'assumed_resolved' | 'info';

/** A verbatim slice of the prose log (one bullet or paragraph). */
export interface ProseBlock {
  ref: string;
  /** Morning (YYYY-MM-DD) that ends the shift this block belongs to; null when no date could be read. */
  morning: string | null;
  text: string;
}

/** One fact read out of a block. `quote` is guaranteed to be an exact substring of the block text. */
export interface ProseEntry {
  ref: string;
  blockRef: string;
  morning: string | null;
  blockText: string;
  quote: string;
  topic: Topic;
  rooms: string[];
  guest: string | null;
  status: EntryStatus;
  /** English rendering. Equals `quote` when the source is already English. */
  english: string;
  translated: boolean;
  /** Human-readable problems found while reading or verifying this entry. */
  flags: string[];
}

/** Flag on an entry whose reading failed verification; the entry is then the untouched original text. */
export const UNVERIFIED_FLAG = 'This entry could not be read reliably. Read the original text.';

export interface ProseReading {
  entries: ProseEntry[];
  /** Blocks that carry nothing to hand over (greetings, sign-off). */
  ignored: { ref: string; morning: string | null; text: string; reason: string }[];
  warnings: string[];
}

export type Priority = 'act' | 'pending' | 'fyi';
export type State = 'still_open' | 'newly_resolved' | 'new_tonight' | 'resolved_earlier';

export interface HandoverItem {
  /** Self-sufficient line for the manager: action first, then the evidence it rests on. */
  text: string;
  priority: Priority;
  state: State;
  refs: string[];
  /** `text` in two parts: the headline (who and what to do) and the evidence behind it. */
  title: string;
  detail: string;
  /** Suggested next step, or null when nothing is needed. */
  action: string | null;
  /** Missing, contradictory or ambiguous information in the sources. */
  flags: string[];
}

export interface Source {
  /** Original event description, or verbatim prose excerpt. */
  text: string;
  kind: 'event' | 'prose';
  /** ISO timestamp for events; null for prose, which only has a night. */
  at: string | null;
  /** Morning of the shift the entry belongs to; null if undated. */
  morning: string | null;
  room: string | null;
  guest: string | null;
  status: string | null;
  /** Machine translation, present only when the original is not English. */
  translation?: string;
}

export interface Handover {
  morningDate: string;
  hotel: Hotel;
  shift: { start: string; end: string };
  items: HandoverItem[];
  sources: Record<string, Source>;
  warnings: string[];
  coverage: {
    considered: number;
    /** Entries after the 07:00 cutoff, excluded from this handover. */
    excludedLater: number;
    /** Considered entries that no item cites, with the reason. `text` is set for log lines the model judged to be small talk. */
    notShown: { ref: string; reason: string; text?: string }[];
  };
}

/** The client sent something invalid: answered with a 4xx. */
export class BadRequestError extends Error {
  constructor(message: string, readonly issues: { path: string; message: string }[] = []) { super(message); this.name = 'BadRequestError'; }
}

/** The handover could not be generated: answered with a 502, never with an empty handover. */
export class GenerationError extends Error {
  constructor(readonly code: string, message: string, options?: ErrorOptions) { super(message, options); this.name = 'GenerationError'; }
}

/** Structured log sink; Fastify's request.log satisfies it. */
export interface Log {
  info(data: object, msg: string): void;
  warn(data: object, msg: string): void;
  error(data: object, msg: string): void;
}
