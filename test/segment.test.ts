import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { segmentProse } from '../src/prose/segment.js';

const sample = readFileSync(new URL('../data/night-logs.md', import.meta.url), 'utf8');
const morningOf = (heading: string, morningDate = '2026-05-30') => {
  const { blocks, warnings } = segmentProse(`${heading}\n\n- Room 101 tap drips.`, morningDate);
  assert.equal(blocks.length, 1, heading);
  return { morning: blocks[0]!.morning, warnings };
};

test('splits the sample log into dated verbatim blocks', () => {
  const { blocks, warnings } = segmentProse(sample, '2026-05-30');
  assert.deepEqual(warnings, []);
  assert.equal(blocks.length, 11);
  assert.ok(blocks.every((block) => block.morning === '2026-05-28' && sample.includes(block.text)));
  assert.deepEqual(blocks.map((block) => block.ref).slice(0, 3), ['log-2026-05-28-01', 'log-2026-05-28-02', 'log-2026-05-28-03']);
  assert.ok(blocks[3]!.text.startsWith('Room 112 aircon') && blocks[3]!.text.endsWith('still in 115.'));
  assert.ok(blocks[5]!.text.startsWith('312 那个'));
  assert.ok(blocks[10]!.text.startsWith("That's it from me."));
});

test('keeps wrapped, indented and nested lines with their bullet, also with CRLF', () => {
  const text = '## Night of 27 May 2026\r\n\r\n1. Room 101 tap\r\nstill drips\r\n   - plumber called\r\n\r\n   Second try failed.\r\n2. Room 102 fine\r\n\r\nBye.\r\n';
  const { blocks } = segmentProse(text, '2026-05-28');
  assert.deepEqual(blocks.map((block) => block.text), [
    'Room 101 tap\r\nstill drips\r\n   - plumber called\r\n\r\n   Second try failed.', 'Room 102 fine', 'Bye.',
  ]);
});

test('reads two nights in one text and keeps sub-headings inside their night', () => {
  const { blocks, warnings } = segmentProse(
    '# Logs\n\n## Night of 27 May → morning 28 May\n- a\n### Maintenance\n- b\n---\n## Night of 28 May → morning 29 May\n- c\n', '2026-05-30');
  assert.deepEqual(blocks.map((block) => block.ref), ['log-2026-05-28-01', 'log-2026-05-28-02', 'log-2026-05-29-01']);
  assert.deepEqual(warnings, []);
});

test('reads the night from many heading styles', () => {
  for (const heading of [
    '## Night of 2026-05-27', '## 27/5 night', '27/05/2026 malam', 'Night of Wed 27 May', '## May 27th night shift', '**Night of 27-28 May**',
    '## Morning of 28 May', '## Night shift ending 28 May 2026', '## Morning of 28 May (night of 27 May)', 'Syif malam 27 Mei', '## 5月27日晚班', '5月27日 至 5月28日', 'กะคืน 27/5/2569 ถึงเช้า 28/5/2569',
  ]) assert.deepEqual(morningOf(heading), { morning: '2026-05-28', warnings: [] }, heading);
});

test('a missing year is the one closest to the requested morning', () => {
  assert.equal(morningOf('## Night of 31 Dec → morning 1 Jan', '2027-01-02').morning, '2027-01-01');
  assert.equal(morningOf('## Night of 30 Dec', '2027-01-02').morning, '2026-12-31');
});

test('a lone date without wording is read as the start of the night, with a warning', () => {
  const { morning, warnings } = morningOf('## 27 May');
  assert.equal(morning, '2026-05-28');
  assert.match(warnings[0]!, /start or the end/);
});

test('undated text is kept and reported', () => {
  for (const text of ['Room 101 tap drips.\n\nRoom 102 fine.', '# Notes\n> Room 101 tap drips.\n\nGuest leaves on 28 May.']) {
    const { blocks, warnings } = segmentProse(text, '2026-05-30');
    assert.deepEqual(blocks.map((block) => [block.ref, block.morning]), [['log-undated-01', null], ['log-undated-02', null]]);
    assert.match(warnings.join(), /log-undated-01, log-undated-02/);
  }
});

test('an unreadable night heading does not inherit the previous night', () => {
  const { blocks } = segmentProse('## Night of 27 May\n- a\n## Night of 31 June\n- b\n', '2026-05-30');
  assert.deepEqual(blocks.map((block) => block.morning), ['2026-05-28', null]);
});

test('a wrong weekday is a warning, unless the night is later than the requested morning', () => {
  const heading = '## Night of Tue 27 May → morning Thu 28 May';
  const { morning, warnings } = morningOf(heading);
  assert.equal(morning, '2026-05-28');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /2026-05-27 is a Wednesday/);
  assert.deepEqual(morningOf(heading, '2026-05-26').warnings, []);
});

test('empty text has no blocks and no warnings', () => {
  assert.deepEqual(segmentProse(' \n\n', '2026-05-30'), { blocks: [], warnings: [] });
});

test('a note that opens with a time after the handover belongs to the next one', () => {
  const { blocks } = segmentProse('## Night of 27 May 2026\n- 08:15 Safe opened.\n- 02:30 Safe jammed.\n- 11pm Late arrival.\n- 8.30am breakfast late\n- Guest cancelled at 21:00', '2026-05-28');
  assert.deepEqual(blocks.map((b) => b.morning), ['2026-05-29', '2026-05-28', '2026-05-28', '2026-05-29', '2026-05-28']);
});
