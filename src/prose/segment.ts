import type { ProseBlock } from '../types.js';

const DAY_MS = 86_400_000;

const MONTHS: Record<string, number> = {};
[
  'january januari jan', 'february februari pebruari feb', 'march maret mac mar', 'april apr', 'may mei', 'june juni jun',
  'july juli julai jul', 'august agustus ogos aug agu agt ogo', 'september sept sep', 'october oktober oct okt',
  'november nopember nov', 'december desember disember dec des dis',
].forEach((names, i) => { for (const name of names.split(' ')) MONTHS[name] = i + 1; });

const WEEKDAYS: Record<string, number> = {};
[
  'sunday sun minggu ahad 周日 周天 星期日 星期天', 'monday mon senin isnin 周一 星期一', 'tuesday tues tue selasa 周二 星期二',
  'wednesday wed rabu 周三 星期三', 'thursday thurs thur thu kamis khamis 周四 星期四', 'friday fri jumat jumaat 周五 星期五',
  'saturday sat sabtu 周六 星期六',
].forEach((names, i) => { for (const name of names.split(' ')) WEEKDAYS[name] = i; });

// Longest first, so "wednesday" is not read as "wed".
const oneOf = (words: Record<string, number>) => Object.keys(words).sort((a, b) => b.length - a.length).join('|');
const MONTH = `(?<month>${oneOf(MONTHS)})(?!\\p{L})\\.?`;
const WEEKDAY = `(?<![A-Za-z])(${oneOf(WEEKDAYS)})(?![A-Za-z])`;
const ORDINAL = '(?:st|nd|rd|th)?';
const TO = '\\s*(?:-|–|—|/|&|→|to|ke|hingga)\\s*';
const YEAR = '(?:,?\\s+(?<year>\\d{4}))?(?!\\d)';

// Tried together at each position, in this order. `day0` is the first day of a range such as "27-28 May".
const DATE_PATTERNS = [
  '(?<!\\d)(?<year>\\d{4})[-/.](?<monthNo>\\d{1,2})[-/.](?<day>\\d{1,2})(?!\\d)',
  '(?:(?<year>\\d{4})年)?(?<!\\d)(?<monthNo>\\d{1,2})月(?:(?<day0>\\d{1,2})[日号號]?\\s*[-–—~至到]\\s*)?(?<day>\\d{1,2})[日号號]',
  `(?<!\\d)(?:(?<day0>\\d{1,2})${ORDINAL}${TO})?(?<day>\\d{1,2})${ORDINAL}(?:\\s+of)?\\s*${MONTH}${YEAR}`,
  `(?<!\\p{L})${MONTH}\\s*(?:(?<day0>\\d{1,2})${ORDINAL}${TO})?(?<day>\\d{1,2})(?!\\d)${ORDINAL}${YEAR}`,
  '(?<![\\d/])(?<day>\\d{1,2})/(?<monthNo>\\d{1,2})(?:/(?<year>\\d{4}|\\d{2}))?(?![\\d/])',
  '(?<!\\d)(?<day>\\d{1,2})[-.](?<monthNo>\\d{1,2})[-.](?<year>\\d{4})(?!\\d)',
].map((source) => new RegExp(source, 'iuy'));

const NIGHT = 'night|evening|malam|晚|夜|คืน';
const MORNING = 'morning|ending|ends|ended|until|pagi|berakhir|hingga|sampai|早|凌晨|เช้า';
const CUE = new RegExp(`(${NIGHT})|(${MORNING})`, 'giu');
const HEADING_WORDS = new RegExp(
  `${NIGHT}|${MORNING}|${WEEKDAY}|\\d{1,2}[:.]\\d{2}|(?<!\\p{L})(?:over|the|of|to|for|end|shift|syif|sif|handover|log|logs|report|notes?|date|tarikh|tanggal|laporan|dan|and|am|pm)(?!\\p{L})|[至到的班交接日志记录]|กะ|ถึง|วันที่|\\P{L}`,
  'giu',
);

const RULE = /^\s*([-*_=])(?:\s*\1){2,}\s*$/;
const BULLET = /^(\s*)(?:[-*+•·–—‣◦]|\d{1,2}[.)]|[a-z][.)])\s+(?=\S)|^(\s*)\d{1,2}、\s*(?=\S)/;

interface Written { year?: number; month: number; day: number; weekday?: number; start: number; end: number }

const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);

function utc(year: number, month: number, day: number): number | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() : null;
}

function findDates(line: string): Written[] {
  const found: Written[] = [];
  for (let at = 0; at < line.length; at++) {
    for (const pattern of DATE_PATTERNS) {
      pattern.lastIndex = at;
      const match = pattern.exec(line);
      const g = match?.groups;
      if (!match || !g) continue;
      const month = g.month ? MONTHS[g.month.toLowerCase()]! : Number(g.monthNo);
      const day = Number(g.day);
      // 2024 is a leap year, so 29 February survives until the real year is known.
      if (utc(2024, month, day) === null) continue;
      const written = Number(g.year);
      // Thai logs may count years in the Buddhist era, 543 ahead.
      const year = g.year ? written + (written < 100 ? 2000 : written > 2400 ? -543 : 0) : undefined;
      const end = at + match[0].length;
      if (g.day0) {
        const first = Number(g.day0);
        const firstMonth = first > day ? ((month + 10) % 12) + 1 : month;
        const firstYear = year !== undefined && firstMonth > month ? year - 1 : year;
        if (utc(2024, firstMonth, first) === null) continue;
        found.push({ year: firstYear, month: firstMonth, day: first, start: at, end: at });
      }
      found.push({ year, month, day, start: at, end });
      at = end - 1;
      break;
    }
  }
  attachWeekdays(line, found);
  return found;
}

function attachWeekdays(line: string, dates: Written[]): void {
  const before = new RegExp(`${WEEKDAY}(?:\\s*(?:night|morning|malam|pagi))?[\\s,.(]*$`, 'iu');
  const after = new RegExp(`^[\\s,(（]*${WEEKDAY}`, 'iu');
  let from = 0;
  for (const date of dates) {
    const match = before.exec(line.slice(from, date.start)) ?? after.exec(line.slice(date.end));
    if (match) date.weekday = WEEKDAYS[match[1]!.toLowerCase()];
    from = date.end + (match && line.startsWith(match[0], date.end) ? match[0].length : 0);
  }
}

function resolve(date: Written, anchor: number): number | null {
  if (date.year !== undefined) return utc(date.year, date.month, date.day);
  const year = new Date(anchor).getUTCFullYear();
  // Four years either way reaches the nearest 29 February.
  return Array.from({ length: 9 }, (_, i) => utc(year - 4 + i, date.month, date.day))
    .filter((time) => time !== null)
    .sort((a, b) => Math.abs(a - anchor) - Math.abs(b - anchor))[0] ?? null;
}

function readHeading(line: string, morningDate: string): { morning: string | null; warnings: string[] } {
  const written = findDates(line);
  const heading = `Night heading "${line.replace(/^[\s#*]+|(?<![\s*])[\s*]+$/g, '')}"`;
  const reference = Date.parse(morningDate);
  const dated = written.find((date) => date.year !== undefined);
  const anchor = (dated && resolve(dated, reference)) ?? reference;
  const warnings: string[] = [];
  const times: number[] = [];
  for (const date of written) {
    const time = resolve(date, anchor);
    if (time === null) continue;
    times.push(time);
    if (date.weekday !== undefined && new Date(time).getUTCDay() !== date.weekday) {
      const actual = new Date(time).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
      warnings.push(`${heading}: the weekday does not match the date; ${toIso(time)} is a ${actual}. The date was used.`);
    }
  }
  if (times.length === 0) return { morning: null, warnings };

  const first = Math.min(...times);
  const last = Math.max(...times);
  if (first !== last) {
    if (last - first !== DAY_MS) warnings.push(`${heading}: the dates are not one night apart; ${toIso(last)} was used as the morning.`);
    return { morning: toIso(last), warnings };
  }
  const { start, end } = written[0]!;
  const cue = [...line.slice(0, start).matchAll(CUE)].at(-1) ?? [...line.slice(end).matchAll(CUE)][0];
  if (cue?.[2]) return { morning: toIso(first), warnings };
  const morning = toIso(first + DAY_MS);
  if (!cue) warnings.push(`${heading}: unclear whether the date is the start or the end of the night; read as the start, so the morning is ${morning}.`);
  return { morning, warnings };
}

/** Longer lines are notes, whatever dates they mention. */
const MAX_HEADING = 200;

const isDateLine = (line: string) => {
  if (line.length > MAX_HEADING) return false;
  const dates = findDates(line);
  if (dates.length === 0) return false;
  let rest = line;
  for (const { start, end } of dates.toReversed()) rest = `${rest.slice(0, start)} ${rest.slice(end)}`;
  return rest.replace(HEADING_WORDS, '') === '';
};

const LEADING_TIME = /^\W*(?:at |around |jam |pukul )?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\b/i;

/** The note opens with a clock time between 07:01 and 14:59. */
function isAfterHandover(block: string): boolean {
  const [, hour, minute, half] = LEADING_TIME.exec(block) ?? [];
  if (!hour || (!minute && !half) || Number(hour) > 23 || Number(minute ?? 0) > 59) return false;
  const time = ((Number(hour) % (half ? 12 : 24)) + (half?.toLowerCase() === 'pm' ? 12 : 0)) * 60 + Number(minute ?? 0);
  return time > 7 * 60 && time < 15 * 60;
}

export function segmentProse(text: string, morningDate: string): { blocks: ProseBlock[]; warnings: string[] } {
  const found: { morning: string | null; start: number; end: number }[] = [];
  const warnings: string[] = [];
  let morning: string | null = null;
  let datedLevel = 0;
  let titled = false;
  let current: { start: number; end: number; indent: number | null } | null = null;
  let afterBreak = true;
  let quoted: { start: number; end: number }[] = [];

  const close = () => {
    if (current) found.push({ morning, start: current.start, end: current.end });
    current = null;
  };

  let offset = 0;
  for (const raw of text.split('\n')) {
    const lineStart = offset;
    offset += raw.length + 1;
    const line = raw.trimEnd();
    const start = lineStart + line.length - line.trimStart().length;
    const end = lineStart + line.length;
    const indent = start - lineStart;

    if (line === '') { afterBreak = true; if (current?.indent === null) close(); continue; }
    if (RULE.test(line)) { close(); afterBreak = true; continue; }

    const bullet = BULLET.exec(line);
    const level = /^\s{0,3}(#{1,6})\s/.exec(line)?.[1]?.length;
    if (level || (afterBreak && !bullet && isDateLine(line))) {
      close();
      afterBreak = true;
      const heading = readHeading(line.slice(0, MAX_HEADING), morningDate);
      if (heading.morning) {
        if (datedLevel === 0) quoted = [];
        datedLevel = level ?? 1;
      } else if (datedLevel === 0) {
        titled = true;
        continue;
      } else if (level! > datedLevel) {
        continue;
      }
      morning = heading.morning;
      // A later night must not influence this handover, not even with a warning.
      if (!morning || morning <= morningDate) warnings.push(...heading.warnings);
      continue;
    }

    if (titled && datedLevel === 0 && !current && line.trimStart().startsWith('>')) {
      quoted.push({ start, end });
      afterBreak = false;
      continue;
    }

    const nested: boolean = current?.indent != null && indent >= current.indent + 2;
    if (current && (nested || (!bullet && !afterBreak))) {
      current.end = end;
    } else {
      close();
      current = { start: bullet ? lineStart + bullet[0].length : start, end, indent: bullet ? indent : null };
    }
    afterBreak = false;
  }
  close();
  // With no dated heading there is no telling an introduction from a note, so the quoted lines are kept.
  for (const lines of quoted) found.push({ morning: null, ...lines });
  found.sort((a, b) => a.start - b.start);

  const counts = new Map<string, number>();
  const blocks = found.map(({ morning: night, start, end }) => {
    // "08:15 ..." under last night's heading was written after the 07:00 handover, so it belongs to the next one.
    const morning = night && isAfterHandover(text.slice(start, end)) ? toIso(Date.parse(night) + DAY_MS) : night;
    const label = morning ?? 'undated';
    const n = (counts.get(label) ?? 0) + 1;
    counts.set(label, n);
    return { ref: `log-${label}-${String(n).padStart(2, '0')}`, morning, text: text.slice(start, end) };
  });
  const undated = blocks.filter((block) => block.morning === null).map((block) => block.ref);
  if (undated.length > 0) warnings.push(`No night could be read for these log entries: ${undated.join(', ')}. Check which shift they belong to.`);
  return { blocks, warnings };
}
