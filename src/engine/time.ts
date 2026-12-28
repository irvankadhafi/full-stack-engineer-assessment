const MINUTE = 60_000;
const DAY = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function offsetMs(timezone: string): number {
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(timezone);
  if (!match) return 0;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) * MINUTE;
}

/** 07:00 hotel time on `morning`, as epoch ms. */
export function shiftEnd(morning: string, timezone: string): number {
  return Date.parse(`${morning}T07:00:00Z`) - offsetMs(timezone);
}

/** The first 07:00 at or after the instant names its shift, so daytime entries fall into the coming night. */
export function morningOf(at: number, timezone: string): string {
  return new Date(Math.ceil((at + offsetMs(timezone) - 7 * 60 * MINUTE) / DAY) * DAY).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** ISO string carrying the hotel offset. */
export function localIso(at: number, timezone: string): string {
  return new Date(at + offsetMs(timezone)).toISOString().slice(0, 19) + (timezone === 'Z' ? 'Z' : timezone);
}

export function dayLabel(date: string): string {
  return `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
}

export function timeLabel(at: number, timezone: string): string {
  const iso = localIso(at, timezone);
  return `${dayLabel(iso.slice(0, 10))} ${iso.slice(11, 16)}`;
}

/** First date on or after `from` that falls on the named weekday. */
export function nextWeekday(from: string, weekday: string): string {
  const target = WEEKDAYS.indexOf(weekday.toLowerCase());
  const current = new Date(`${from}T00:00:00Z`).getUTCDay();
  return addDays(from, (target - current + 7) % 7);
}
