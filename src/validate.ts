import { z } from 'zod';
import { BadRequestError, type HandoverRequest } from './types.js';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const OFFSET_RE = /^([+-])(\d{2}):(\d{2})$/;
const TIMESTAMP_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function isOffset(value: string): boolean {
  if (value === 'Z') return true;
  const match = OFFSET_RE.exec(value);
  if (!match) return false;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  return minutes <= 59 && hours <= 14 && (hours < 14 || minutes === 0);
}

function isCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  return day <= days;
}

function isMorningDate(value: string): boolean {
  const match = DATE_RE.exec(value);
  return !!match && isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function isTimestamp(value: string): boolean {
  const match = TIMESTAMP_RE.exec(value);
  if (!match) return false;
  const [, year, month, day, hour, minute, second, offset] = match;
  return isCalendarDate(Number(year), Number(month), Number(day))
    && Number(hour) <= 23
    && Number(minute) <= 59
    && (second === undefined || Number(second) <= 59)
    && isOffset(offset!);
}

/** Far above any real feed; they bound the work and model cost of one request. */
const MAX = { events: 2_000, prose: 60_000, text: 10_000, name: 200 };
const name = z.string().min(1, 'must not be empty').max(MAX.name);

const nullableString = z
  .string()
  .max(MAX.name)
  .nullable()
  .optional()
  // An empty field means "not recorded", which is what null means to the engine.
  .transform((value) => value?.trim() ? value : null);

const eventSchema = z.object({
  id: name,
  timestamp: z.string().refine(isTimestamp, 'must be an ISO 8601 timestamp with an explicit offset or Z'),
  type: name,
  room: nullableString,
  guest: nullableString,
  description: z.string().max(MAX.text),
  status: nullableString,
});

const hotelSchema = z.object({
  id: name,
  name,
  timezone: z.string().refine(isOffset, 'must be Z or ±HH:MM within ±14:00'),
});

const requestSchema = z.object({
  hotel: hotelSchema,
  events: z.array(eventSchema).max(MAX.events),
  proseText: z.string().max(MAX.prose),
  morningDate: z.string().refine(isMorningDate, 'must be a real calendar date in YYYY-MM-DD format'),
});

function formatPath(path: PropertyKey[]): string {
  return path.reduce<string>((out, part) => {
    if (typeof part === 'number') return `${out}[${part}]`;
    return out ? `${out}.${String(part)}` : String(part);
  }, '');
}

export function parseRequest(body: unknown): HandoverRequest {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestError(
      'Invalid request body',
      parsed.error.issues.map((issue) => ({ path: formatPath(issue.path), message: issue.message })),
    );
  }
  return parsed.data;
}
