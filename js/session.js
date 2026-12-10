// Study-session construction and review bookkeeping. No DOM access.
import { review, newCard, currentR, DAY } from './fsrs.js';

export const ROLLOVER_HOURS = 4; // a study day starts at 04:00 local time
const LEVEL_RANK = { B2: 0, C1: 1, C2: 2, Custom: 3 };
const pad = (n) => String(n).padStart(2, '0');

export function dayKey(t) {
  const d = new Date(t - ROLLOVER_HOURS * 3_600_000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function endOfDay(t) {
  const d = new Date(t - ROLLOVER_HOURS * 3_600_000);
  d.setHours(24 + ROLLOVER_HOURS, 0, 0, 0);
  return d.getTime();
}

export const ACTIVE = new Set(['learning', 'review', 'relearning']);

export function isLevelEnabled(settings, level) {
  return level === 'Custom' || settings.levels[level] !== false;
}

export function introducedOn(state, key) {
  return Object.values(state.cards).filter((c) => c.introducedAt && dayKey(c.introducedAt) === key).length;
}

export function dueCards(state, byId, now) {
  const horizon = endOfDay(now);
  return Object.values(state.cards)
    .filter((c) => ACTIVE.has(c.state) && c.due <= horizon && byId.has(c.id))
    .sort((a, b) => currentR(a, now) - currentR(b, now));
}

/** Unseen words in study order: flagged words first, then by level setting. */
export function newCandidates(state, words, settings = state.settings) {
  const pool = words.filter((w) => {
    const c = state.cards[w.id];
    return isLevelEnabled(settings, w.level) && (!c || (c.state === 'new' && !c.introducedAt));
  });
  const flagged = pool.filter((w) => state.cards[w.id]?.priority);
  const rest = pool.filter((w) => !state.cards[w.id]?.priority);
  let ordered;
  if (settings.levelOrder === 'ascending') {
    ordered = [...rest].sort((a, b) => (LEVEL_RANK[a.level] ?? 9) - (LEVEL_RANK[b.level] ?? 9));
  } else {
    const buckets = new Map();
    for (const w of rest) {
      if (!buckets.has(w.level)) buckets.set(w.level, []);
      buckets.get(w.level).push(w);
    }
    ordered = [];
    const lists = [...buckets.values()];
    for (let i = 0; lists.some((l) => i < l.length); i++) {
      for (const l of lists) if (i < l.length) ordered.push(l[i]);
    }
  }
  return [...flagged, ...ordered];
}

/** Builds today's queue: due reviews (weakest first) with new words interleaved. */
export function buildQueue(state, words, now = Date.now()) {
  const settings = state.settings;
  const byId = new Map(words.map((w) => [w.id, w]));
  // Words introduced in an interrupted session but never tested come first.
  const pending = Object.values(state.cards)
    .filter((c) => c.state === 'new' && c.introducedAt && byId.has(c.id))
    .map((c) => ({ type: 'test', id: c.id }));
  const reviews = [
    ...pending,
    ...dueCards(state, byId, now)
      .slice(0, settings.maxReviews)
      .map((c) => ({ type: 'test', id: c.id })),
  ];
  const quota = Math.max(0, settings.newPerDay - introducedOn(state, dayKey(now)));
  const fresh = newCandidates(state, words)
    .slice(0, quota)
    .map((w) => ({ type: 'meet', id: w.id }));

  const queue = [];
  const gap = fresh.length ? Math.max(1, Math.floor(reviews.length / (fresh.length + 1))) : Infinity;
  let n = 0;
  for (let i = 0; i < reviews.length; i++) {
    queue.push(reviews[i]);
    if ((i + 1) % gap === 0 && n < fresh.length) queue.push(fresh[n++]);
  }
  while (n < fresh.length) queue.push(fresh[n++]);
  return queue;
}

export class Session {
  constructor(queue, now = Date.now()) {
    this.queue = [...queue];
    this.pos = 0;
    this.startedAt = now;
    this.results = []; // {id, g, mode}
    this.met = [];
    this.retries = {};
  }
  get current() {
    return this.queue[this.pos] ?? null;
  }
  get done() {
    return this.pos >= this.queue.length;
  }
  get total() {
    return this.queue.length;
  }
  advance() {
    this.pos += 1;
  }
  /** Insert an item `gap` positions after the current one (or at the end). */
  insertLater(item, gap = 4) {
    const at = Math.min(this.pos + 1 + gap, this.queue.length);
    this.queue.splice(at, 0, item);
  }
  /** Successive relearning: a failed word returns later in the same session. */
  requeueFailed(id, mode, maxRetries = 3) {
    this.retries[id] = (this.retries[id] || 0) + 1;
    if (this.retries[id] > maxRetries) return false;
    this.insertLater({ type: 'test', id, mode, retry: true }, 3 + Math.floor(Math.random() * 3));
    return true;
  }
}

/** Exercise type for a test, graded from recognition to productive recall. */
export function chooseMode(card, mix = 'adaptive', rng = Math.random, word = null) {
  const canCloze = !word || (word.examples && word.examples.length) || word.definition;
  if (mix === 'flashcards') return 'recall';
  if (mix === 'typing') return canCloze ? 'cloze' : 'recall';
  if (!card || card.state === 'new' || card.state === 'learning' || card.reps === 0) return 'choice';
  const s = card.stability;
  const x = rng();
  if (card.state === 'relearning') return x < 0.5 ? 'choice' : 'recall';
  if (s < 3) return x < 0.5 ? 'choice' : 'recall';
  // dictation from a native recording trains the link between sound and spelling
  if (word?.hasAudio && x >= 0.8) return 'listen';
  if (s < 10) return x < 0.4 ? 'recall' : 'cloze';
  return x < 0.6 ? 'cloze' : 'recall';
}

function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Four definitions: the right one plus distractors of the same part of speech. */
export function choiceOptions(word, words, rng = Math.random, n = 4) {
  const others = words.filter((w) => w.id !== word.id && w.definition !== word.definition);
  const tiers = [
    others.filter((w) => w.pos === word.pos && w.level === word.level),
    others.filter((w) => w.pos === word.pos && w.level !== word.level),
    others.filter((w) => w.pos !== word.pos),
  ];
  const picked = [];
  for (const tier of tiers) {
    for (const w of shuffle(tier, rng)) {
      if (picked.length >= n - 1) break;
      if (!picked.some((p) => p.definition === w.definition)) picked.push(w);
    }
  }
  return shuffle([word, ...picked], rng).map((w) => ({ id: w.id, text: w.definition, correct: w.id === word.id }));
}

const round = (x, p) => (x == null ? null : Math.round(x * 10 ** p) / 10 ** p);

/** Record that a new word has been introduced. */
export function recordMeet(state, id, now = Date.now(), ms = 0) {
  const c = state.cards[id] ? { ...state.cards[id] } : newCard(id, now);
  c.introducedAt ||= now;
  delete c.priority;
  state.cards[id] = c;
  state.log.push({ t: now, id, k: 'meet', ms: Math.min(ms, 120_000) });
  return c;
}

/** Apply a rating, store the new memory state and append to the review log. */
export function recordReview(state, id, g, mode, now = Date.now(), ms = 0, opts = {}) {
  const prev = state.cards[id] || { ...newCard(id, now), introducedAt: now };
  const { card, elapsed, r } = review(prev, g, now, { retention: state.settings.retention, ...opts });
  card.introducedAt = prev.introducedAt || now;
  state.cards[id] = card;
  state.log.push({
    t: now,
    id,
    k: 'rev',
    g,
    m: mode,
    ms: Math.min(ms, 60_000),
    e: round(elapsed, 2),
    s: round(card.stability, 2),
    r: round(r, 3),
  });
  return card;
}

/** Triage: learner claims to know a word and verifies it with a quick check. */
export function recordKnownCheck(state, id, ok, now = Date.now(), ms = 0) {
  const c = state.cards[id] ? { ...state.cards[id] } : newCard(id, now);
  if (ok) {
    c.state = 'known';
    c.knownAt = now;
    delete c.priority;
  } else {
    c.priority = true;
  }
  state.cards[id] = c;
  state.log.push({ t: now, id, k: 'check', ok, ms: Math.min(ms, 60_000) });
  return c;
}

export function setCardState(state, id, newState, now = Date.now()) {
  if (newState === 'reset') {
    delete state.cards[id];
    return null;
  }
  const c = state.cards[id] ? { ...state.cards[id] } : newCard(id, now);
  if (newState === 'known') c.knownAt = now;
  if (newState === 'suspended') c.prevState = c.state;
  if (newState === 'restore') {
    c.state = c.prevState && c.prevState !== 'suspended' ? c.prevState : c.stability ? 'review' : 'new';
    delete c.prevState;
  } else c.state = newState;
  state.cards[id] = c;
  return c;
}

export { DAY };
