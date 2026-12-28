import type { Topic } from '../types.js';

/** Words that state a finished action, whatever the subject. */
const DONE = String.raw`resolved|fixed|repaired|replaced|serviced|rectified|solved|sorted|completed?|done|settled|paid|collected|submitted|uploaded|opened|unlocked|reset|rebooted|restored|cleared|unclogged|unblocked|cleaned|works?|worked|working|running|stable|reversed|waived|refunded|processed|returned|delivered|handed|retrieved|reissued|issued|corrected|all good|fine now|ok(?:ay)? now|back (?:on(?:line)?|in service|up)|no (?:longer|further|more)`;
/** Words that only mean "finished" for one subject. */
const DONE_FOR: Partial<Record<Topic, string>> = {
  leak: 'dry|stopped|sealed',
  noise: String.raw`stopped|quiet\w*`,
  booking_identity: 'confirmed|verified|matched',
  no_show: 'approved|confirmed|charged',
  damage: 'approved|charged',
  occupancy: 'checked out|confirmed|returned',
  medical: 'better|recovered|well',
  service: String.raw`apologi[sz]ed|accepted|closed`,
  parcel: 'picked up',
  checkout_request: 'emailed|printed|given',
};
/** Scanning a passport, or repairing the scanner, reports nothing by itself. */
const DONE_IMMIGRATION = String.raw`submitted|uploaded|registered|registration (?:is )?completed|cleared|reported|resolved`;

const NEGATED = /\b(?:not|never|cannot|unable|still|no(?! (?:longer|further|more|need|issues?|problems?)\b)|to be|needs?|will|would|should|if|until|unless|refus\w+|declin\w+|fail\w*|attempt\w*|tried|trying|remind\w*|ask\w*|please|schedul\w+|await\w*|wait\w*|says?|claims?|promis\w*)\b|n['’]t\b/i;
/** Undoes a completion stated elsewhere in the entry. */
const UNDONE = /\b(?:leaking|dripping|broken|down|stuck|jammed|dropping) again\b|\bagain (?:leaking|broken|down|stuck|jammed)\b|\bstopped working\b|\bto follow\b(?! up)|\bfor now\b|\btemporar\w*|\bworse\b|\bon order\b|\bcoming back\b|\bno answer\b|\bneeds? (?:follow|checking|attention|repair)|\bstill (?:leaking|dripping|broken|not|jammed|locked|stuck|open|unpaid|waiting|pending|down|needs?)\b|\bnot (?:yet|fixed|resolved|repaired|done|working|submitted|collected|paid)\b/i;
const PARTLY = /\b(?:\d+|one|two|three|some|most|half) (?:out )?of (?:the )?(?:\d+|passports|rooms)\b|\bfirst (?:two|three|\d+)\b|\b(?:the )?rest (?:in|to|tomorrow|later)\b|\bremaining\b|\bpart(?:ly|ially)\b/i;
const PROBLEM = /\bholding\b|\b(?:cannot|unable|fail\w*|refus\w+|declin\w+|unpaid|worse|broken|jammed|stuck|locked|leak\w*|dripping|dead|outstanding|awaiting|continues|no answer)\b|\bwaiting (?:for|on)\b|\bneeds? (?:to be|follow|repair|fixing|checking|attention)|\bstill (?:needs?|open|not|pending|waiting)\b|\bnot (?:yet|fixed|resolved|repaired|done|working|collected|paid|submitted|scanned)\b|\bto be (?:done|collected|fixed|repaired|submitted)\b|n['’]t (?:come|open|work|fix)/i;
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
  return text.split(/[.;:!?,\n]|\s[-–—]\s|\b(?:but|however|though|except)\b/i).some((clause) => done.test(clause) && !NEGATED.test(clause));
}

const HAZARD = /(?<!\bno )\b(?:smoke|smok(?:y|ing)|fire|burning|gas|sparks?|hospital|collapsed|unconscious|threat\w*|weapon|knife|assault\w*|intruder)\b/i;

/** Danger to people. Never background, whatever label it carries. */
export function statesHazard(text: string): boolean {
  return HAZARD.test(text);
}

export function isGuess(text: string): boolean {
  return GUESS.test(text);
}

/** The entry itself describes something unfinished. */
export function statesProblem(text: string, topic: Topic): boolean {
  return (PROBLEM.test(text) || HAZARD.test(text)) && !NOT_DUE.test(text) && !statesDone(text, topic);
}
