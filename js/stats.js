// Statistics derived from cards and the review log. Pure functions.
import { currentR, DAY } from './fsrs.js';
import { dayKey, endOfDay, ACTIVE } from './session.js';

export const STATUSES = ['unseen', 'learning', 'familiar', 'mastered', 'known'];
export const STATUS_LABEL = {
  unseen: 'Not started',
  learning: 'Learning',
  familiar: 'Familiar',
  mastered: 'Mastered',
  known: 'Already known',
  suspended: 'Paused',
};
export const MASTERED_DAYS = 21;
export const FAMILIAR_DAYS = 7;

/** Memory status: learning < 7 days of stability ≤ familiar < 21 days ≤ mastered. */
export function statusOf(card) {
  if (!card || (card.state === 'new' && !card.introducedAt)) return 'unseen';
  if (card.state === 'known') return 'known';
  if (card.state === 'suspended') return 'suspended';
  if (card.state !== 'review' || card.stability < FAMILIAR_DAYS) return 'learning';
  if (card.stability < MASTERED_DAYS) return 'familiar';
  return 'mastered';
}

export function levelBreakdown(words, cards) {
  const out = {};
  for (const w of words) {
    const lv = w.level;
    out[lv] ||= { total: 0, unseen: 0, learning: 0, familiar: 0, mastered: 0, known: 0, suspended: 0 };
    out[lv].total += 1;
    out[lv][statusOf(cards[w.id])] += 1;
  }
  return out;
}

export function statusTotals(words, cards) {
  const t = { unseen: 0, learning: 0, familiar: 0, mastered: 0, known: 0, suspended: 0 };
  for (const w of words) t[statusOf(cards[w.id])] += 1;
  return t;
}

const reviews = (log) => log.filter((e) => e.k === 'rev');

/** Keys of the last `days` study days ending today, oldest first. */
export function lastDays(now, days) {
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(dayKey(now - i * DAY));
  return keys;
}

export function dailySeries(log, now, days = 30) {
  const keys = lastDays(now, days);
  const map = Object.fromEntries(keys.map((k) => [k, { day: k, reviews: 0, again: 0, correct: 0, meets: 0, ms: 0 }]));
  for (const e of log) {
    const row = map[dayKey(e.t)];
    if (!row) continue;
    row.ms += e.ms || 0;
    if (e.k === 'rev') {
      row.reviews += 1;
      if (e.g === 1) row.again += 1;
      else row.correct += 1;
    } else if (e.k === 'meet') row.meets += 1;
  }
  return keys.map((k) => map[k]);
}

export function activityByDay(log) {
  const m = {};
  for (const e of log) {
    if (e.k !== 'rev' && e.k !== 'meet') continue;
    const k = dayKey(e.t);
    m[k] = (m[k] || 0) + 1;
  }
  return m;
}

export function streak(log, now = Date.now()) {
  const days = new Set(log.filter((e) => e.k === 'rev' || e.k === 'meet').map((e) => dayKey(e.t)));
  const today = dayKey(now);
  const doneToday = days.has(today);
  let current = 0;
  let cursor = doneToday ? now : now - DAY;
  while (days.has(dayKey(cursor))) {
    current += 1;
    cursor -= DAY;
  }
  const sorted = [...days].sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const k of sorted) {
    const d = new Date(`${k}T12:00:00`);
    run = prev && Math.round((d - prev) / DAY) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return { current, best, doneToday };
}

/** Share of reviews after at least one day that were recalled (not "Again"). */
export function trueRetention(log, now = Date.now(), days = 30) {
  const since = now - days * DAY;
  const rel = reviews(log).filter((e) => e.t >= since && e.e != null && e.e >= 1);
  if (!rel.length) return { rate: null, n: 0 };
  const ok = rel.filter((e) => e.g > 1).length;
  return { rate: ok / rel.length, n: rel.length };
}

export function forecast(cards, now = Date.now(), days = 14) {
  const out = Array.from({ length: days }, (_, i) => ({ day: dayKey(now + i * DAY), count: 0 }));
  const firstEnd = endOfDay(now);
  for (const c of Object.values(cards)) {
    if (!ACTIVE.has(c.state)) continue;
    const idx = c.due <= firstEnd ? 0 : Math.ceil((c.due - firstEnd) / DAY);
    if (idx < days) out[idx].count += 1;
  }
  return out;
}

/** Expected number of words in the deck you would recall right now. */
export function expectedRecall(cards, now = Date.now()) {
  let sum = 0;
  for (const c of Object.values(cards)) {
    if (c.state === 'known' || ACTIVE.has(c.state)) sum += currentR(c, now);
  }
  return sum;
}

export function averageRecall(cards, now = Date.now()) {
  const active = Object.values(cards).filter((c) => ACTIVE.has(c.state));
  if (!active.length) return null;
  return active.reduce((a, c) => a + currentR(c, now), 0) / active.length;
}

export function accuracyByMode(log, now = Date.now(), days = 30) {
  const since = now - days * DAY;
  const out = {};
  for (const e of reviews(log)) {
    if (e.t < since) continue;
    out[e.m] ||= { n: 0, ok: 0 };
    out[e.m].n += 1;
    if (e.g > 1) out[e.m].ok += 1;
  }
  return out;
}

/** Cumulative words started and mastered at the end of each of the last `days` days. */
export function growth(log, now = Date.now(), days = 60) {
  const keys = lastDays(now, days);
  const sorted = [...log].sort((a, b) => a.t - b.t);
  const stab = new Map();
  const started = new Set();
  const known = new Set();
  const out = [];
  let i = 0;
  for (const k of keys) {
    while (i < sorted.length && dayKey(sorted[i].t) <= k) {
      const e = sorted[i++];
      if (e.k === 'meet' || e.k === 'rev') started.add(e.id);
      if (e.k === 'rev' && e.s != null) stab.set(e.id, e.g === 1 ? 0 : e.s);
      if (e.k === 'check' && e.ok) known.add(e.id);
    }
    let mastered = 0;
    for (const s of stab.values()) if (s >= MASTERED_DAYS) mastered += 1;
    out.push({ day: k, started: started.size, mastered: mastered + known.size });
  }
  return out;
}

export function hardestWords(cards, n = 8) {
  return Object.values(cards)
    .filter((c) => ACTIVE.has(c.state) && (c.lapses > 0 || c.difficulty >= 7))
    .sort((a, b) => b.lapses - a.lapses || b.difficulty - a.difficulty)
    .slice(0, n);
}

export function totals(log) {
  const rev = reviews(log);
  const ms = log.reduce((a, e) => a + (e.ms || 0), 0);
  const ok = rev.filter((e) => e.g > 1).length;
  return { reviews: rev.length, ms, accuracy: rev.length ? ok / rev.length : null };
}

export function todaySummary(log, now = Date.now()) {
  const key = dayKey(now);
  const today = log.filter((e) => dayKey(e.t) === key);
  const rev = today.filter((e) => e.k === 'rev');
  return {
    reviews: rev.length,
    correct: rev.filter((e) => e.g > 1).length,
    meets: today.filter((e) => e.k === 'meet').length,
    ms: today.reduce((a, e) => a + (e.ms || 0), 0),
  };
}

export function formatDuration(ms) {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

export function pct(x, digits = 0) {
  return x == null ? '—' : `${(x * 100).toFixed(digits)}%`;
}
