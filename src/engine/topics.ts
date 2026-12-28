import type { Topic } from '../types.js';

/** First match wins, so specific subjects come before broad ones. */
const PATTERNS: [Topic, RegExp][] = [
  ['immigration', /\bimmigration\b.{0,60}\b(?:scan|submi|report|regist|passport)|passports?\b.{0,40}\b(?:scan|submi|report)|\b(?:re-?)?(?:scan|submi)\w*.{0,40}\bpassports?\b/i],
  ['no_show', /(?<!\b(?:vendor|technician|plumber|contractor|staff|engineer) )\bno[- ]?show\b/i],
  ['damage', /\bdamaged?\b|\bcracked\b|\bvandal/i],
  ['occupancy', /\bbed\b.{0,30}\bnot (?:been )?slept\b|\bappears? (?:empty|vacant|unoccupied)\b|\bskipper\b|\bno luggage\b|\b(?:nobody|no one) (?:has )?been in\b/i],
  ['deposit', /\bdeposit\b/i],
  ['aircon', /\bair[- ]?con\w*|\ba\/c\b|\bhvac\b|\bcompressor\b/i],
  ['leak', /\bleak\w*|\bflood\w*|\bburst pipe\b|\bdripping\b/i],
  ['safe', /(?<!\b(?:feel|feels|felt|is|are|was|not) )\bsafe\b.{0,60}\b(?:open|lock|code|jam|stuck|password|pin|fix|repair)|\b(?:open|locked|jammed|stuck)\b.{0,40}\bsafe\b/i],
  ['wifi', /\bwi-?fi\b|\binternet\b/i],
  ['parcel', /\bparcel\b|\bpackage (?:for|at)\b/i],
  ['keycard', /\bkey ?cards?\b|\broom keys?\b/i],
  ['noise', /\bnois[ey]\w*|\bloud\b/i],
  ['medical', /\bunwell\b|\bambulance\b|\bmedic\w*|\binjur\w*|\bcollapsed\b|\bhospital\b|\bfainted\b/i],
  ['equipment', /\bmachine\b|\balarm\b|\bdetector\b|\bheater\b|\blift\b|\belevator\b|\btv\b|\btelevision\b|\bfridge\b|\bboiler\b|\bprinter\b|\bhot water\b|\bshower\b|\btoilet\b|\bworking\b|\bbroken\b/i],
  ['service', /\bbreakfast\b|\bkitchen\b|\bhousekeeping\b|\bangry\b|\bcomplain\w*/i],
];

/** Topics the log reader may assign that have no pattern of their own above. */
const SUPPORT: Partial<Record<Topic, RegExp>> = {
  booking_identity: /\bbooking\b|\breservation\b|\bname\b|\bota\b/i,
  checkout_request: /\bcheck(?:s|ing|ed)?[- ]?out\b|\bleav(?:e|es|ing)\b|\binvoice\b|\brefund/i,
  check_in: /\bcheck(?:s|ing|ed)?[- ]?in\b|\barriv/i,
  walk_in: /\bwalk[- ]?in\b/i,
};

/** A topic picks the action the manager reads, so the text has to mention it. */
export function supportsTopic(topic: Topic, text: string): boolean {
  if (topic === 'other' || topic === 'guest_message') return true;
  return (SUPPORT[topic] ?? PATTERNS.find(([name]) => name === topic)![1]).test(text);
}

const BY_TYPE: Record<string, Topic> = {
  check_in_issue: 'booking_identity',
  deposit_issue: 'deposit',
  no_show: 'no_show',
  walk_in: 'walk_in',
  lost_keycard: 'keycard',
  early_checkout_request: 'checkout_request',
  checkout_request: 'checkout_request',
  damage_report: 'damage',
  guest_message: 'guest_message',
};

export function topicInText(text: string): Topic | null {
  return PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

export function topicOfEvent(type: string, description: string, closed: boolean): Topic {
  const key = type.trim().toLowerCase();
  // An arrival note mentions deposits and keycards in passing; it is about them only when something is open.
  if (key === 'check_in' && closed) return 'check_in';
  if (Object.hasOwn(BY_TYPE, key)) return BY_TYPE[key]!;
  return topicInText(description) ?? (key === 'complaint' ? 'service' : 'other');
}

/** Too broad for "same room, same topic" to mean "same issue"; these also need shared wording. */
export const BROAD: ReadonlySet<Topic> = new Set<Topic>(['other', 'equipment', 'service', 'damage', 'guest_message', 'checkout_request']);

/** About the property, so a change of guest does not start a new issue. */
export const PROPERTY: ReadonlySet<Topic> = new Set<Topic>(['aircon', 'leak', 'safe', 'wifi', 'equipment', 'occupancy']);

/** Each occurrence stands alone: a second one is a new issue, not the old one reopened. */
export const EPISODIC: ReadonlySet<Topic> = new Set<Topic>(['noise', 'keycard', 'check_in', 'walk_in', 'parcel', 'medical', 'guest_message']);

export const TOPIC_LABEL: Record<Topic, string> = {
  immigration: 'Immigration reporting', deposit: 'Deposit', no_show: 'No-show charge', booking_identity: 'Booking check',
  aircon: 'Aircon', leak: 'Leak', safe: 'Room safe', wifi: 'Wifi', equipment: 'Equipment', noise: 'Noise',
  occupancy: 'Room may be empty', checkout_request: 'Checkout request', damage: 'Damage', medical: 'Guest unwell',
  service: 'Guest complaint', parcel: 'Parcel', keycard: 'Keycard', check_in: 'Check-in', walk_in: 'Walk-in',
  guest_message: 'Guest message', other: 'Other',
};
