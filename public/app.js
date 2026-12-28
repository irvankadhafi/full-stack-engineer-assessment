'use strict';

const $ = (id) => document.getElementById(id);
const STATE_WORDS = {
  still_open: 'Still open',
  newly_resolved: 'Resolved overnight',
  new_tonight: 'New tonight',
  resolved_earlier: 'Resolved earlier',
};
const GROUPS = [
  ['act', 'Act now'],
  ['pending', 'Pending'],
  ['fyi', 'FYI'],
];

let feed = null; // { hotel, events, proseText } the date picker applies to: the sample, or pasted data
let retry = null; // repeats whatever failed last
let seq = 0; // ignore stale responses

function el(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}

function setStatus(msg) {
  $('status').textContent = msg;
}

function setBusy(busy) {
  for (const b of document.querySelectorAll('form button')) b.disabled = busy;
  $('status').setAttribute('aria-busy', String(busy));
}

function showError(message, code, requestId) {
  $('result').hidden = true;
  $('error').hidden = false;
  $('error-msg').textContent = message;
  const bits = [];
  if (code) bits.push('Code: ' + code);
  if (requestId) bits.push('Request: ' + requestId);
  $('error-meta').textContent = bits.join(' · ');
  setBusy(false);
  setStatus('');
  $('retry').focus();
}

async function generate(body) {
  retry = () => generate(body);
  const mySeq = ++seq;
  $('error').hidden = true;
  $('result').hidden = true; // another morning's handover must not look current
  setBusy(true);
  setStatus('Loading handover… Reading a free-text log can take up to a minute.');
  let res, data;
  try {
    res = await fetch('/handover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    data = await res.json().catch(() => null);
  } catch {
    if (mySeq === seq) showError('Network error — the server could not be reached.', null, null);
    return;
  }
  if (mySeq !== seq) return; // a newer request is in flight
  if (!res.ok || !data || !Array.isArray(data.items)) {
    const err = data && data.error;
    let message = (err && err.message) || 'The server did not return a handover (' + res.status + ').';
    if (err && Array.isArray(err.issues) && err.issues.length > 0) {
      message += ' ' + err.issues.map((i) => i.path + ': ' + i.message).join('; ');
    }
    showError(message, (err && err.code) || String(res.status), err && err.requestId);
    return;
  }
  render(data);
  setBusy(false);
  setStatus('Handover for ' + data.morningDate + ' loaded.');
}

function render(h) {
  $('error').hidden = true;
  const result = $('result');
  result.hidden = false;

  $('hotel-name').textContent = h.hotel.name;
  $('shift').textContent = 'Shift ' + fmtAt(h.shift.start) + ' → ' + fmtAt(h.shift.end) + ' (hotel time)';
  $('request-id').textContent = 'Request: ' + h.requestId;

  const counts = $('counts');
  counts.replaceChildren();
  for (const [key, label] of GROUPS) {
    const n = h.items.filter((it) => it.priority === key).length;
    counts.append(el('li', label + ': ' + n));
  }

  const wSec = $('warnings-sec');
  const wList = $('warnings');
  wList.replaceChildren();
  wSec.hidden = h.warnings.length === 0;
  for (const w of h.warnings) wList.append(el('li', w));

  const groups = $('groups');
  groups.replaceChildren();
  if (h.items.some((it) => it.priority !== 'fyi')) groups.append(renderGlance(h.items));
  if (h.items.length === 0) groups.append(el('p', 'No items. This is not an all-clear; read the warnings above and check the feed.'));
  for (const [key, label] of GROUPS) {
    const items = h.items.filter((it) => it.priority === key);
    if (items.length === 0) continue;
    const sec = el('section');
    sec.className = 'group group-' + key;
    sec.append(el('h3', label + ' (' + items.length + ')'));
    const earlier = items.filter((it) => it.state === 'resolved_earlier');
    for (const it of items) if (!earlier.includes(it)) sec.append(renderItem(it, h.sources, 'item-' + h.items.indexOf(it)));
    if (earlier.length > 0) {
      const det = el('details');
      det.append(el('summary', 'Resolved on earlier nights (' + earlier.length + ')'));
      for (const it of earlier) det.append(renderItem(it, h.sources));
      sec.append(det);
    }
    groups.append(sec);
  }

  const nsSec = $('notshown-sec');
  const nsList = $('notshown');
  nsList.replaceChildren();
  nsSec.hidden = h.coverage.notShown.length === 0;
  for (const n of h.coverage.notShown) nsList.append(el('li', n.ref + ' — ' + n.reason + (n.text ? ' — "' + n.text + '"' : '')));
}

// Every open headline on one screen; each links to its evidence below.
function renderGlance(items) {
  const nav = el('nav');
  nav.className = 'glance';
  nav.setAttribute('aria-label', 'At a glance');
  for (const [key, label] of GROUPS.slice(0, 2)) {
    const list = el('ul');
    items.forEach((it, i) => {
      if (it.priority !== key) return;
      const link = el('a', it.title);
      link.href = '#item-' + i;
      const li = el('li');
      li.append(link);
      list.append(li);
    });
    if (list.children.length > 0) nav.append(el('h3', label), list);
  }
  return nav;
}

function renderItem(item, sources, id) {
  const card = el('article');
  if (id) card.id = id;
  card.className = 'item';

  const head = el('h4', item.title);
  head.className = 'item-head';
  const state = el('p', STATE_WORDS[item.state] || item.state);
  state.className = 'item-state';
  card.append(head, state, el('p', item.detail));
  if (item.flags.length > 0) {
    const f = el('ul');
    f.className = 'flags';
    for (const flag of item.flags) f.append(el('li', 'Flag: ' + flag));
    card.append(f);
  }

  const det = el('details');
  det.className = 'sources';
  det.append(el('summary', 'Sources (' + item.refs.length + ')'));
  for (const ref of item.refs) {
    const s = sources[ref];
    if (!s) continue;
    const block = el('div');
    block.className = 'source';
    const when = s.at ? fmtAt(s.at) : (s.morning ? 'Night ending ' + s.morning : 'Undated');
    block.append(el('p', ref + ' · ' + (s.kind === 'event' ? 'event' : 'log') + ' · ' + when));
    const pre = el('pre');
    pre.textContent = s.text;
    block.append(pre);
    if (s.translation) {
      const t = el('p', 'Machine translation: ' + s.translation);
      t.className = 'translation';
      block.append(t);
    }
    det.append(block);
  }
  card.append(det);
  return card;
}

function fmtAt(iso) {
  // Keep the hotel-local wall time from the ISO string; no timezone conversion.
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return m ? m[1] + ' ' + m[2] : iso;
}

async function boot() {
  const mySeq = ++seq;
  retry = boot;
  $('error').hidden = true;
  setStatus('Loading sample data…');
  $('pick').querySelector('button').disabled = true; // nothing to generate from yet
  let sample;
  try {
    const res = await fetch('/sample');
    if (!res.ok) throw new Error(String(res.status));
    sample = await res.json();
  } catch (e) {
    if (mySeq !== seq) return;
    showError('Could not load the sample data (' + e.message + '). Retry, or paste a feed under "Use other data".', null, null);
    return;
  }
  if (mySeq !== seq) return; // the user already submitted their own feed
  feed = { hotel: sample.hotel, events: sample.events, proseText: sample.proseText };
  setBusy(false);
  setStatus('');
  const list = $('mornings');
  for (const m of sample.mornings) list.append(el('option', m));
  if (!$('morning').value) $('morning').value = sample.mornings[sample.mornings.length - 1] || ''; // keep a date picked while loading
  if ($('morning').value) generate({ ...feed, morningDate: $('morning').value });
}

$('pick').addEventListener('submit', (e) => {
  e.preventDefault();
  if (feed) generate({ ...feed, morningDate: $('morning').value });
});

$('custom').addEventListener('submit', (e) => {
  e.preventDefault();
  $('e-hotel').textContent = '';
  $('e-events').textContent = '';
  let hotel = null, events = [], ok = true;
  const hotelRaw = $('c-hotel').value.trim();
  const eventsRaw = $('c-events').value.trim();
  try {
    const parsed = eventsRaw ? JSON.parse(eventsRaw) : [];
    if (Array.isArray(parsed)) {
      events = parsed;
    } else if (parsed && Array.isArray(parsed.events)) {
      events = parsed.events;
      if (!hotelRaw && parsed.hotel) hotel = parsed.hotel;
    } else {
      $('e-events').textContent = 'Expected an array or an object with an "events" array.';
      ok = false;
    }
  } catch (err) {
    $('e-events').textContent = 'Invalid JSON: ' + err.message;
    ok = false;
  }
  if (hotelRaw) {
    try {
      hotel = JSON.parse(hotelRaw);
    } catch (err) {
      $('e-hotel').textContent = 'Invalid JSON: ' + err.message;
      ok = false;
    }
  }
  if (!hotel) {
    $('e-hotel').textContent = $('e-hotel').textContent || 'Hotel is required (or include it in the events JSON).';
    ok = false;
  }
  if (!ok) {
    setStatus('Nothing was generated: correct the pasted data first.' + ($('result').hidden ? '' : ' The handover below is the previous one.'));
    return;
  }
  feed = { hotel, events, proseText: $('c-prose').value };
  $('morning').value = $('c-morning').value;
  generate({ ...feed, morningDate: $('c-morning').value });
});

$('retry').addEventListener('click', () => {
  if (retry) retry();
});

// Print the evidence too, then put the page back as it was.
let openedForPrint = [];
window.addEventListener('beforeprint', () => {
  openedForPrint = [...document.querySelectorAll('#result details:not([open])')];
  for (const d of openedForPrint) d.open = true;
});
window.addEventListener('afterprint', () => {
  for (const d of openedForPrint) d.open = false;
  openedForPrint = [];
});

boot();
