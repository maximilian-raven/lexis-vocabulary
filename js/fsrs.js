// FSRS-5 — Free Spaced Repetition Scheduler.
// Pure functions, no DOM. Model: Ye, Su & Cao (2022) and the open-spaced-repetition project.
// Memory state per card: stability S (days until recall probability falls to 90 %)
// and difficulty D (1–10). Ratings: 1 Again, 2 Hard, 3 Good, 4 Easy.

export const DEFAULT_W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
  0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

export const DECAY = -0.5;
export const FACTOR = 19 / 81; // chosen so that R(t = S) = 0.9
export const DAY = 86_400_000;
export const Rating = Object.freeze({ Again: 1, Hard: 2, Good: 3, Easy: 4 });
export const RELEARN_DELAY = 10 * 60_000;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Probability of recall after `elapsedDays` for a memory of stability `s`. */
export function retrievability(elapsedDays, s) {
  if (!s || s <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / s, DECAY);
}

/** Interval (days) after which recall probability drops to `retention`. */
export function intervalFor(s, retention = 0.9, maxDays = 36500) {
  const raw = (s / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, maxDays);
}

export function initStability(g, w = DEFAULT_W) {
  return Math.max(w[g - 1], 0.1);
}

export function initDifficulty(g, w = DEFAULT_W) {
  return clamp(w[4] - Math.exp(w[5] * (g - 1)) + 1, 1, 10);
}

export function nextDifficulty(d, g, w = DEFAULT_W) {
  const delta = -w[6] * (g - 3);
  const damped = d + (delta * (10 - d)) / 9; // linear damping (FSRS-5)
  const reverted = w[7] * initDifficulty(4, w) + (1 - w[7]) * damped; // mean reversion
  return clamp(reverted, 1, 10);
}

export function recallStability(d, s, r, g, w = DEFAULT_W) {
  const hardPenalty = g === Rating.Hard ? w[15] : 1;
  const easyBonus = g === Rating.Easy ? w[16] : 1;
  return (
    s *
    (1 +
      Math.exp(w[8]) *
        (11 - d) *
        Math.pow(s, -w[9]) *
        (Math.exp(w[10] * (1 - r)) - 1) *
        hardPenalty *
        easyBonus)
  );
}

export function forgetStability(d, s, r, w = DEFAULT_W) {
  const sf =
    w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r));
  return Math.min(sf, s);
}

export function shortTermStability(s, g, w = DEFAULT_W) {
  return s * Math.exp(w[17] * (g - 3 + w[18]));
}

/** Small random spread so cards learned together do not stay clumped together. */
export function fuzzInterval(ivl, rng = Math.random) {
  if (ivl < 3) return ivl;
  const spread = Math.max(1, Math.round(ivl * 0.05));
  return Math.max(1, ivl + Math.round((rng() * 2 - 1) * spread));
}

export function newCard(id, now = Date.now()) {
  return {
    id,
    state: 'new', // new | learning | review | relearning | known | suspended
    due: now,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    lastReview: 0,
    interval: 0,
  };
}

/**
 * Apply a rating to a card. Returns the updated card plus data for the review log.
 * Never mutates the input.
 */
export function review(card, g, now = Date.now(), opts = {}) {
  const { retention = 0.9, w = DEFAULT_W, rng = Math.random, fuzz = true, maxInterval = 36500 } = opts;
  if (![1, 2, 3, 4].includes(g)) throw new RangeError(`Invalid rating ${g}`);
  const c = { ...card };
  const prev = c.state;
  const fresh = prev === 'new' || !c.stability;
  let elapsed = 0;
  let r = null;

  if (fresh) {
    c.stability = initStability(g, w);
    c.difficulty = initDifficulty(g, w);
  } else {
    elapsed = Math.max(0, (now - c.lastReview) / DAY);
    r = retrievability(elapsed, c.stability);
    if (elapsed < 1) c.stability = shortTermStability(c.stability, g, w);
    else if (g === Rating.Again) c.stability = forgetStability(c.difficulty, c.stability, r, w);
    else c.stability = recallStability(c.difficulty, c.stability, r, g, w);
    c.difficulty = nextDifficulty(c.difficulty, g, w);
  }
  c.stability = clamp(c.stability, 0.1, maxInterval);

  if (g === Rating.Again) {
    if (prev === 'review') c.lapses += 1;
    c.state = fresh || prev === 'learning' ? 'learning' : 'relearning';
    c.interval = 0;
    c.due = now + RELEARN_DELAY;
  } else {
    let ivl = intervalFor(c.stability, retention, maxInterval);
    if (fuzz) ivl = fuzzInterval(ivl, rng);
    c.state = 'review';
    c.interval = ivl;
    c.due = now + ivl * DAY;
  }
  c.reps += 1;
  c.lastReview = now;
  return { card: c, elapsed, r };
}

/** Interval each rating would produce — shown on the rating buttons. */
export function previewIntervals(card, now = Date.now(), opts = {}) {
  const out = {};
  for (const g of [1, 2, 3, 4]) {
    const { card: c } = review(card, g, now, { ...opts, fuzz: false });
    out[g] = g === 1 ? null : c.interval;
  }
  return out;
}

/** Current recall probability of a card (0 for unseen cards, 1 for verified-known words). */
export function currentR(card, now = Date.now()) {
  if (!card) return 0;
  if (card.state === 'known') return 1;
  if (!card.stability || !card.lastReview) return 0;
  return retrievability((now - card.lastReview) / DAY, card.stability);
}

export function formatInterval(days) {
  if (days == null) return '10 min';
  if (days < 30) return `${days}d`;
  if (days < 365) return `${(days / 30).toFixed(days < 60 ? 1 : 0)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}
