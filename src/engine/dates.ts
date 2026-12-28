import type { Entry } from './records.js';
import { sameGuest, sharesRoom, type Thread } from './threads.js';
import { addDays, dayLabel, localIso, nextWeekday, timeLabel } from './time.js';

/** What the sources say about when something is due, resolved from the night each entry was written. */
export interface Timing {
  /** Includes dates this code calculated, always worded as "Worked out", so item text stays source-only. */
  flags: string[];
  /** Other entries the calculations rely on; the item must cite them. */
  evidence: Entry[];
  /** The guest is, or may be, leaving on or before the requested morning. */
  leaving: boolean;
  /** A scheduled day falls on the requested morning. */
  dueToday: boolean;
}

const LEAVING = /\bcheck(?:s|ing|ed)?[- ]?out\b|\bleav(?:e|es|ing)\b|\bdepart\w*|\bflight\b|\bplane\b/i;
const SCHEDULED = /\b(?:scheduled(?: for| on)?|due|by|until|through|checkout|coming)\s+(?:on\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b(?!['’]s)/gi;
const STAY = /\bstay(?:ing)?\b.{0,12}?\b(\d{1,2}) nights?\b/i;
const HOURS_FROM_CHECK_IN = /\b(\d{1,3})[- ]?h(?:ou)?rs?\b.{0,20}?\bcheck[- ]?in\b/i;

/** "Tomorrow" written after midnight can mean the coming daylight or the day after it. */
function tomorrowOf(entry: Entry, timezone: string): string[] {
  if (entry.at !== null) {
    const local = localIso(entry.at, timezone);
    if (local.slice(11, 13) >= '07') return [addDays(local.slice(0, 10), 1)];
  }
  return [entry.morning, addDays(entry.morning, 1)];
}

/** Departure date implied by "staying N nights"; the first night is the one the entry was logged on. */
function stayEnd(entry: Entry): string {
  return addDays(entry.morning, Number(STAY.exec(entry.says)?.[1] ?? 1) - 1);
}

export function timingOf(thread: Thread, all: readonly Entry[], morning: string, timezone: string): Timing {
  const timing: Timing = { flags: [], evidence: [], leaving: false, dueToday: false };
  const rooms = thread.entries.flatMap((e) => e.rooms);
  const guest = thread.entries.find((e) => e.guest !== null)?.guest ?? null;

  const stay = all.some((e) => /\bextend/i.test(e.says) && sharesRoom(rooms, e.rooms)) ? undefined : all.findLast((e) => STAY.test(e.says) && e.topic !== 'guest_message' && e.room !== null && sharesRoom(rooms, e.rooms)
    && guest !== null && e.guest !== null && sameGuest(guest, e.guest) && stayEnd(e) >= thread.entries[0]!.morning);
  const nights = stay ? Number(STAY.exec(stay.says)![1]) : 0;
  const stayEnds = stay ? stayEnd(stay) : null;

  let stated: string[] = [];
  for (const entry of thread.entries) {
    if (entry.undated) continue;
    const sentence = entry.says.split(/(?<=[.!?])\s+/).find((s) => /\btomorrow\b/i.test(s));
    if (!sentence) continue;
    const days = tomorrowOf(entry, timezone);
    const isLeaving = LEAVING.test(sentence) && !/(?:\bnot|n['’]t)\s+(?:be\s+)?(?:leav|check|depart)|\bextend/i.test(sentence);
    if (isLeaving) stated = days;
    if (days.length > 1) {
      const written = entry.at === null ? `on the night ending ${dayLabel(entry.morning)}` : `at ${timeLabel(entry.at, timezone)}`;
      timing.flags.push(`${isLeaving ? 'Departure date is ambiguous: "tomorrow"' : '"Tomorrow"'} was written ${written} and could mean ${days.map(dayLabel).join(' or ')}.`);
    }
  }

  if (stay && stayEnds && ['deposit', 'booking_identity', 'occupancy', 'checkout_request', 'safe'].includes(thread.entries[0]!.topic)) {
    timing.flags.push(`Worked out: the ${nights}-night stay logged on the night ending ${dayLabel(stay.morning)} points to departure on ${dayLabel(stayEnds)}.`);
    timing.evidence.push(stay);
    timing.leaving = stayEnds <= morning;
    if (stated.length > 0 && !stated.includes(stayEnds)) timing.flags.push('The stated departure does not match the length of stay.');
  }
  if (stated.some((day) => day <= morning)) timing.leaving = true;
  const last = thread.entries.at(-1)!;
  if (thread.open && stated.length > 0 && stated[0]! < morning && last.morning < morning) {
    timing.flags.push(`The departure date written in the log (${stated.map(dayLabel).join(' or ')}) may have passed; no later entry says whether the guest left.`);
  }

  const days = new Set(thread.entries.filter((e) => !e.undated).flatMap((e) => {
    const from = e.at === null ? addDays(e.morning, -1) : localIso(e.at, timezone).slice(0, 10);
    return [...e.says.matchAll(SCHEDULED)].map((match) => nextWeekday(from, match[1]!));
  }));
  for (const day of days) {
    if (day === morning) { timing.dueToday = true; timing.flags.push(`Worked out: the scheduled day is this morning, ${dayLabel(day)}.`); }
    else if (day < morning && last.morning < day) timing.flags.push(`The scheduled day (${dayLabel(day)}) has passed with no outcome recorded.`);
  }

  if (thread.open && thread.entries[0]!.topic === 'immigration') deadline(thread, all, morning, timezone, timing);
  return timing;
}

function deadline(thread: Thread, all: readonly Entry[], morning: string, timezone: string, timing: Timing): void {
  const rule = thread.entries.find((e) => HOURS_FROM_CHECK_IN.test(e.says));
  if (!rule) return;
  const hours = Number(HOURS_FROM_CHECK_IN.exec(rule.says)![1]);
  const end = Date.parse(`${morning}T07:00:00${timezone}`);
  const unknown: string[] = [];
  for (const room of thread.waiting) {
    const reported = thread.entries.find((e) => sharesRoom(e.rooms, [room]))!;
    const checkIn = all.findLast((e) => e.topic === 'check_in' && e.at !== null && e.at <= reported.sortAt && e.at > reported.sortAt - 86_400_000 && sharesRoom(e.rooms, [room]));
    if (!checkIn) { unknown.push(room); continue; }
    const due = checkIn.at! + hours * 3_600_000;
    timing.flags.push(`Worked out: room ${room} checked in ${timeLabel(checkIn.at!, timezone)}, so its ${hours}-hour deadline ${due <= end ? 'passed' : 'is'} ${timeLabel(due, timezone)}.`);
    timing.evidence.push(checkIn);
  }
  if (unknown.length > 0) timing.flags.push(`No check-in before the first report was found for room${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}, so the ${hours}-hour deadline cannot be confirmed.`);
  for (const room of unknown) {
    const reported = thread.entries.find((e) => sharesRoom(e.rooms, [room]))!;
    const later = all.find((e) => e.topic === 'check_in' && e.sortAt > reported.sortAt && sharesRoom(e.rooms, [room]));
    if (!later) continue;
    timing.flags.push(`Room ${room} has another check-in on the night ending ${dayLabel(later.morning)}; the entries do not say whose passport is outstanding.`);
    timing.evidence.push(later);
  }
}
