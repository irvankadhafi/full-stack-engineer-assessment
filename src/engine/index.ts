import type { Handover, HandoverItem, HandoverRequest, Priority, ProseReading, Source } from '../types.js';
import { normalize } from './records.js';
import { renderThread } from './render.js';
import { buildThreads, stateOf } from './threads.js';
import { addDays, dayLabel, localIso, shiftEnd } from './time.js';

const PRIORITY_ORDER: Priority[] = ['act', 'pending', 'fyi'];

export function buildHandover(request: HandoverRequest, reading: ProseReading): Handover {
  const { hotel, morningDate } = request;
  const { entries, excludedLater, notShown, warnings } = normalize(request, reading);

  const rendered: (HandoverItem & { rank: number })[] = [];
  const routine: string[] = [];
  for (const thread of buildThreads(entries)) {
    const state = stateOf(thread, morningDate);
    if (state === null) routine.push(...thread.entries.map((e) => e.ref));
    else rendered.push(renderThread(thread, state, entries, morningDate, hotel.timezone));
  }
  rendered.sort((a, b) => PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority)
    || Number(a.state === 'resolved_earlier') - Number(b.state === 'resolved_earlier') || a.rank - b.rank);
  const items = rendered.map(({ rank: _rank, ...item }) => item);

  const cited = new Set(items.flatMap((item) => item.refs));
  const sources: Record<string, Source> = Object.fromEntries(entries.filter((e) => cited.has(e.ref)).map((e) => [e.ref, e.source]));
  for (const ref of routine) {
    if (!cited.has(ref)) notShown.push({ ref, reason: 'Routine entry, closed on an earlier night.' });
  }

  return {
    morningDate, hotel,
    shift: { start: localIso(shiftEnd(morningDate, hotel.timezone) - 8 * 3_600_000, hotel.timezone), end: localIso(shiftEnd(morningDate, hotel.timezone), hotel.timezone) },
    items, sources,
    warnings: [...feedWarnings(request, entries.map((e) => e.morning), excludedLater), ...warnings],
    coverage: { considered: entries.length + reading.ignored.length, excludedLater, notShown },
  };
}

function feedWarnings(request: HandoverRequest, mornings: string[], excludedLater: number): string[] {
  const { morningDate, events, proseText } = request;
  if (events.length === 0 && proseText.trim() === '') return ['No input received; verify the feed.'];
  if (mornings.length === 0) {
    return [excludedLater > 0
      ? `Every entry received is later than 07:00 on ${dayLabel(morningDate)}; verify the feed and the date.`
      : 'The input contains no usable entries; verify the feed.'];
  }
  const covered = new Set(mornings);
  const warnings: string[] = [];
  if (!covered.has(morningDate)) warnings.push(`No entries for the night ending ${dayLabel(morningDate)}. This is not an all-clear: items below are carried over; verify the feed.`);
  const missing: string[] = [];
  const first = mornings.reduce((a, b) => (a < b ? a : b));
  // shortcut: names at most 7 missing nights, raise it if feeds ever span longer gaps.
  for (let day = addDays(morningDate, -1); day > first && missing.length < 7; day = addDays(day, -1)) if (!covered.has(day)) missing.unshift(day);
  if (missing.length > 0) warnings.push(`No entries for the night${missing.length > 1 ? 's' : ''} ending ${missing.map(dayLabel).join(', ')}; carried-over items may be out of date.`);
  return warnings;
}
