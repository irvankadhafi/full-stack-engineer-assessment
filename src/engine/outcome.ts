import type { Topic } from '../types.js';

/** Words that state a finished repair or task, whatever the subject. */
const DONE = String.raw`resolved|fixed|repaired|replaced|serviced|rectified|solved|sorted|completed?|done|restored|unclogged|unblocked|cleaned|cleared|works|worked|(?:now |is |are |again )working(?! on)|all good|fine now|ok(?:ay)? now|back (?:on(?:line)?|in service|up)|returned to service|no (?:longer|further|more)`;
const MONEY = 'settled|paid|received|collected|refunded|reversed|waived|processed';
/** Words that only mean "finished" for one subject. A keycard issued to a moved guest does not repair the aircon. */
const DONE_FOR: Partial<Record<Topic, string>> = {
  aircon: 'cooling (?:again|fine|well|normally)',
  leak: 'dry|stopped|sealed',
  safe: 'opened|unlocked|reset|retrieved',
  wifi: String.raw`stable|rebooted|running|working(?! on)`,
  equipment: String.raw`reset|running|working(?! on)`,
  noise: String.raw`stopped|quiet\w*`,
  deposit: MONEY,
  booking_identity: 'confirmed|verified|matched|corrected',
  no_show: `${MONEY}|approved|confirmed|charged`,
  damage: `${MONEY}|approved|charged`,
  occupancy: 'checked out|confirmed|corrected|returned',
  medical: 'better|recovered|well',
  service: String.raw`apologi[sz]ed|accepted|closed`,
  parcel: 'collected|picked up|handed|delivered|returned',
  keycard: String.raw`(?:re)?issued|deactivated|returned`,
  checkout_request: `${MONEY}|emailed|printed|given|issued`,
  other: `${MONEY}|opened|handed|delivered|returned|stable`,
};
/** Scanning a passport, or repairing the scanner, reports nothing by itself. */
const DONE_IMMIGRATION = String.raw`submitted|uploaded|registered|registration (?:is )?completed|cleared|reported|resolved`;

const NEGATED = /\b(?:not|never|cannot|unable|still|marked|no(?![- ]?show)(?! (?:longer|further|more|need|issues?|problems?)\b)|to be|to (?:begin|start)|needs?|will|would|should|could|may|might|maybe|perhaps|possibly|if|until|unless|refus\w+|declin\w+|fail\w*|attempt(?:ed|ing)|attempts? to|tried|trying|remind\w*|ask\w*|please|schedul\w+|plan(?:s|ned|ning)?|await\w*|wait\w*|says?|claims?|promis\w*|appears?|seems?|hopes?|expects?|expected)\b|n['’]t\b/i;
/** Says the matter is open, or was only passed on. Outweighs any completion stated elsewhere in the entry. */
const UNDONE = /\b(?:leaking|dripping|broken|down|stuck|jammed|dropping) again\b|\bagain (?:leaking|broken|down|stuck|jammed)\b|\bstopped working\b|\bto follow\b(?! up)|\bfor now\b|\btemporar\w*|\bworse\b|\bon order\b|\bcoming back\b|\bno answer\b|\bneeds? (?:follow|checking|attention|repair)|\bstill (?:leaking|dripping|broken|not|jammed|locked|stuck|open|unpaid|waiting|pending|down|out|needs?)\b|\bnot (?:yet|fixed|resolved|repaired|done|submitted|collected|paid)\b|\bremains? (?!(?:ok|okay|fine|dry|stable|good)\b)|\bout of (?:order|service)\b|\bcannot\b|\bcan['’]t\b|\bunable\b|(?<!\b(?:was|were|had) )\bnot (?:cooling|working|draining|heating|closing|opening|locking)\b|\bworking on (?:it|this|the)\b|\bin progress\b|\bwaiting (?:for|on)\b|\bawaiting\b|\bfor (?:the|an?|one) (?:inspection|test|trip|while)\b|\bfor \w+ (?:minutes|hours)\b|\b(?:leak|water|noise|smell|fault|problem|issue) (?:has |have |then )?(?:returned|came back|is back|restarted)\b|\bongoing\b|\b(?:ticket|work order|job|case|request) (?:was |has been )?(?:opened|raised|logged|created|submitted)\b|\b(?:opened|raised|logged|created|submitted) (?:a |an |the )?(?:\w+ )?(?:ticket|work order|job|case|request)\b|\bto (?:begin|start)\b|\b(?:escalated|passed on|handed over) to\b/i;
const PARTLY = /\b(?:\d+|one|two|three|some|most|half) (?:out )?of (?:the )?(?:\d+|passports|rooms)\b|\bfirst (?:two|three|\d+)\b|\b(?:the )?rest (?:in|to|tomorrow|later)\b|\bremaining\b|\bpart(?:ly|ially)\b/i;
const PROBLEM = /\bholding\b|\b(?:cannot|unable|fail\w*|refus\w+|declin\w+|unpaid|worse|broken|jammed|stuck|locked|leak\w*|dripping|dead|outstanding|awaiting|continues|no answer)\b|\bwaiting (?:for|on)\b|\bneeds? (?:to be|follow|repair|fixing|checking|attention)|\bstill (?:needs?|open|not|pending|waiting)\b|\b(?:not|never) (?:yet|fixed|resolved|repaired|done|working|collected|paid|taken|submitted|scanned)\b|\bto be (?:done|collected|fixed|repaired|submitted)\b|n['’]t (?:come|open|work|fix)/i;
const NOT_DUE = /\bwaive[sd]?\b|\bprepaid\b|\bnot required\b|\bno need\b/i;
const GUESS = /\bassum(?:e|ed|ing)\b|\bprobably\b|\bhopefully\b|\bpresumably\b|\bseems? (?:ok|okay|fine|fixed|resolved)\b/i;

/**
 * True only when some clause states a finished action without negating it. A status field alone is not enough:
 * staff mark entries "resolved" to mean "logged" as often as "fixed".
 */
export function statesDone(text: string, topic: Topic): boolean {
  if (UNDONE.test(text) || PARTLY.test(text) || GUESS.test(text)) return false;
  const extra = DONE_FOR[topic];
  const done = new RegExp(String.raw`\b(?:${topic === 'immigration' ? DONE_IMMIGRATION : extra ? `${DONE}|${extra}` : DONE})\b`, 'i');
  // "Fixed, then dropped again", "opened, but still jammed inside": what comes after the contrast decides.
  const outcome = text.split(/\b(?:but|however|though|although|except|yet|then)\b/i).at(-1)!;
  // The question mark stays attached: a question confirms nothing.
  return outcome.split(/(?<=\?)|[.;:!,\n]|\s[-–—]\s/).some((clause) => done.test(clause) && !NEGATED.test(clause) && !clause.includes('?'));
}

const HAZARD = /(?<!\bno )\b(?:smoke|smok(?:y|ing)|fire|burning|gas|sparks?|hospital|collapsed|unconscious|threat\w*|weapon|knife|assault\w*|intruder)\b/i;

/** Danger to people. Never background, whatever label it carries. */
export function statesHazard(text: string): boolean {
  return HAZARD.test(text);
}

/** Negation in the languages night staff commonly use. "No-show" is a name, not a negation. */
const NEGATION = /[没沒不未无無别別]|ไม่|\b(?:tidak|tak|belum|bukan|jangan|không|chưa|not|no(?![- ]?show)|never|cannot|without|unable)\b|n['’]t\b/iu;

export function hasNegation(text: string): boolean {
  return NEGATION.test(text);
}

export function isGuess(text: string): boolean {
  return GUESS.test(text);
}

/** The entry itself describes something unfinished. */
export function statesProblem(text: string, topic: Topic): boolean {
  return (PROBLEM.test(text) || HAZARD.test(text)) && !NOT_DUE.test(text) && !statesDone(text, topic);
}
