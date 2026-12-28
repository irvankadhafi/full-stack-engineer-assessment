const TOKEN = /(?<![\w.:$€£¥-])(?:(?:ph|villa|suite|cabin|chalet|bungalow|unit)[- ]?)?\d{1,4}[a-z]?(?!\w)/gi;
const JOINER = /^(?:\s*(?:,|and\b|&|\/))+\s*(?:rooms?\s+)?$/i;
const AFTER_ROOM = /\brooms?\s+$/i;
/** A number in front of or behind these is an amount, a time or a count, even when a room has the same number. */
const NOT_A_ROOM_BEFORE = /(?:\b[A-Z]{3}|\bRM|\bRp)\s?$/;
const NOT_A_ROOM_AFTER = /^(?:[:.]\d|\s*%|\s*(?:nights?|am|pm|hours?|hrs?|minutes?|mins?|guests?|pax|of|passports?)\b)/i;

export function roomKey(room: string): string {
  return room.trim().toLowerCase().replace(/^room\s+/, '');
}

/** Rooms named in the text, grouped as they are listed. A bare number counts only if it is a room seen elsewhere in the feed. */
export function roomLists(text: string, known: ReadonlySet<string>): string[][] {
  const lists: string[][] = [];
  let end = -1;
  for (const match of text.matchAll(TOKEN)) {
    const before = text.slice(Math.max(0, match.index - 12), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 12);
    const listed = end >= 0 && JOINER.test(text.slice(end, match.index));
    const named = AFTER_ROOM.test(before) || (listed && !NOT_A_ROOM_AFTER.test(after));
    if (!named && (!known.has(roomKey(match[0])) || NOT_A_ROOM_BEFORE.test(before) || NOT_A_ROOM_AFTER.test(after))) { end = -1; continue; }
    if (listed) lists.at(-1)!.push(match[0]); else lists.push([match[0]]);
    end = match.index + match[0].length;
  }
  return lists;
}
