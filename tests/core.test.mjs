import test from 'node:test';
import assert from 'node:assert/strict';

import * as F from '../js/fsrs.js';
import { gradeTyped, suggestRating, parseExample, hintFor, levenshtein, normalize } from '../js/grading.js';
import {
  buildQueue, Session, chooseMode, choiceOptions, recordMeet, recordReview, recordKnownCheck,
  newCandidates, dayKey, endOfDay,
} from '../js/session.js';
import * as S from '../js/stats.js';
import { emptyState, exportJSON, importJSON, load, save } from '../js/store.js';
import { WORDS, parse } from '../data/index.js';

const DAY = F.DAY;
const T0 = new Date('2026-03-02T10:00:00').getTime();
const fixed = () => 0.5;

/* ---------------- FSRS ---------------- */
test('retrievability is 90 % after exactly one stability period', () => {
  assert.ok(Math.abs(F.retrievability(10, 10) - 0.9) < 1e-9);
  assert.equal(F.retrievability(0, 5), 1);
  assert.ok(F.retrievability(30, 10) < F.retrievability(20, 10));
});

test('interval equals stability at 90 % target retention and shrinks for higher targets', () => {
  assert.equal(F.intervalFor(12, 0.9), 12);
  assert.ok(F.intervalFor(12, 0.95) < 12);
  assert.ok(F.intervalFor(12, 0.8) > 12);
});

test('first rating sets initial stability from the weights', () => {
  const c = F.newCard('x', T0);
  for (const g of [1, 2, 3, 4]) {
    const { card } = F.review(c, g, T0, { fuzz: false });
    assert.equal(card.stability, F.DEFAULT_W[g - 1]);
    assert.ok(card.difficulty >= 1 && card.difficulty <= 10);
  }
});

test('ratings are ordered: Again < Hard < Good < Easy for intervals', () => {
  let c = F.review(F.newCard('x', T0), 3, T0, { fuzz: false }).card;
  const later = T0 + 3 * DAY;
  const iv = F.previewIntervals(c, later);
  assert.equal(iv[1], null);
  assert.ok(iv[2] <= iv[3] && iv[3] <= iv[4], JSON.stringify(iv));
});

test('successful reviews grow stability; a lapse shrinks it and counts', () => {
  let c = F.review(F.newCard('x', T0), 3, T0, { fuzz: false }).card;
  let t = T0;
  for (let i = 0; i < 4; i++) {
    t += c.interval * DAY;
    const before = c.stability;
    c = F.review(c, 3, t, { fuzz: false }).card;
    assert.ok(c.stability > before);
  }
  const s = c.stability;
  t += c.interval * DAY;
  c = F.review(c, 1, t, { fuzz: false }).card;
  assert.ok(c.stability < s);
  assert.equal(c.lapses, 1);
  assert.equal(c.state, 'relearning');
  assert.equal(c.due, t + F.RELEARN_DELAY);
});

test('difficulty rises after Again and falls after Easy, staying within 1–10', () => {
  const c = F.review(F.newCard('x', T0), 3, T0, { fuzz: false }).card;
  assert.ok(F.nextDifficulty(c.difficulty, 1) > c.difficulty);
  assert.ok(F.nextDifficulty(c.difficulty, 4) < c.difficulty);
  assert.ok(F.nextDifficulty(10, 1) <= 10 && F.nextDifficulty(10, 1) > 9.9);
  assert.ok(F.nextDifficulty(1, 4) >= 1);
});

test('review never mutates the input card and rejects invalid ratings', () => {
  const c = F.newCard('x', T0);
  const copy = { ...c };
  F.review(c, 3, T0);
  assert.deepEqual(c, copy);
  assert.throws(() => F.review(c, 5, T0), RangeError);
});

test('fuzz keeps intervals close to the original', () => {
  for (const r of [0, 0.25, 0.5, 0.99]) {
    const v = F.fuzzInterval(100, () => r);
    assert.ok(v >= 95 && v <= 105);
  }
  assert.equal(F.fuzzInterval(2, () => 0), 2);
});

/* ---------------- grading ---------------- */
test('typed answers: exact, lemma, typo and wrong', () => {
  assert.equal(gradeTyped('Corroborated', 'corroborated', 'corroborate').verdict, 'correct');
  const lemma = gradeTyped('corroborate', 'corroborated', 'corroborate');
  assert.equal(lemma.verdict, 'correct');
  assert.match(lemma.note, /corroborated/);
  assert.equal(gradeTyped('coroborated', 'corroborated', 'corroborate').verdict, 'close');
  assert.equal(gradeTyped('confirmed', 'corroborated', 'corroborate').verdict, 'wrong');
  assert.equal(gradeTyped('  ', 'x', 'x').verdict, 'wrong');
  assert.equal(gradeTyped('vague.', 'vague', 'vague').verdict, 'correct');
  assert.equal(gradeTyped('emphasizes', 'emphasises', 'emphasise').verdict, 'correct');
  assert.equal(gradeTyped('favorable', 'favourable', 'favourable').verdict, 'correct');
});

test('rating suggestions follow the verdict and hint use', () => {
  assert.equal(suggestRating('correct'), 3);
  assert.equal(suggestRating('correct', { hintUsed: true }), 2);
  assert.equal(suggestRating('close'), 2);
  assert.equal(suggestRating('wrong'), 1);
});

test('example parsing, hints and helpers', () => {
  const p = parseExample('New data [corroborated] it.');
  assert.deepEqual([p.before, p.target, p.after], ['New data ', 'corroborated', ' it.']);
  assert.equal(parseExample('No marker').target, '');
  assert.equal(hintFor('vague'), 'v____');
  assert.equal(hintFor('step in'), 's___ i_');
  assert.equal(levenshtein('kitten', 'sitting'), 3);
  assert.equal(normalize('  It’s   fine! '), "it's fine");
});

/* ---------------- sessions ---------------- */
const words = WORDS.slice(0, 40);

function freshState(settings = {}) {
  const s = emptyState();
  Object.assign(s.settings, settings);
  return s;
}

test('day keys roll over at 04:00 local time', () => {
  const late = new Date('2026-03-02T23:30:00').getTime();
  const early = new Date('2026-03-03T03:30:00').getTime();
  const morning = new Date('2026-03-03T04:30:00').getTime();
  assert.equal(dayKey(late), dayKey(early));
  assert.notEqual(dayKey(early), dayKey(morning));
  assert.equal(new Date(endOfDay(late)).getHours(), 4);
});

test('a new learner gets exactly newPerDay new words', () => {
  const s = freshState({ newPerDay: 7 });
  const q = buildQueue(s, words, T0);
  assert.equal(q.length, 7);
  assert.ok(q.every((i) => i.type === 'meet'));
});

test('new words introduced today count against the daily quota', () => {
  const s = freshState({ newPerDay: 5 });
  for (const w of words.slice(0, 3)) {
    recordMeet(s, w.id, T0);
    recordReview(s, w.id, 3, 'choice', T0 + 1000, 0, { fuzz: false });
  }
  const q = buildQueue(s, words, T0 + 5000);
  assert.equal(q.filter((i) => i.type === 'meet').length, 2);
});

test('due reviews are included and new words are interleaved', () => {
  const s = freshState({ newPerDay: 3 });
  for (const w of words.slice(0, 9)) {
    recordMeet(s, w.id, T0 - 10 * DAY);
    recordReview(s, w.id, 3, 'choice', T0 - 10 * DAY, 0, { fuzz: false });
  }
  const q = buildQueue(s, words, T0);
  assert.equal(q.filter((i) => i.type === 'test').length, 9);
  assert.equal(q.filter((i) => i.type === 'meet').length, 3);
  assert.notEqual(q[q.length - 1].type, 'meet', 'new words should not all be at the end');
});

test('met-but-untested words return as tests, not as new words', () => {
  const s = freshState({ newPerDay: 2 });
  recordMeet(s, words[0].id, T0);
  const q = buildQueue(s, words, T0 + 60_000);
  assert.deepEqual(q[0], { type: 'test', id: words[0].id });
  assert.ok(!q.some((i) => i.type === 'meet' && i.id === words[0].id));
});

test('disabled levels provide no new words; flagged words come first', () => {
  const all = WORDS;
  const s = freshState({ newPerDay: 50, levels: { B2: false, C1: true, C2: false } });
  assert.ok(newCandidates(s, all).every((w) => w.level === 'C1'));
  const target = all.find((w) => w.level === 'C1' && w.order > 20);
  recordKnownCheck(s, target.id, false, T0);
  assert.equal(newCandidates(s, all)[0].id, target.id);
});

test('mixed order rotates through levels; ascending starts with B2', () => {
  const mixed = newCandidates(freshState({ levelOrder: 'mixed' }), WORDS).slice(0, 3).map((w) => w.level);
  assert.deepEqual(mixed, ['B2', 'C1', 'C2']);
  const asc = newCandidates(freshState({ levelOrder: 'ascending' }), WORDS).slice(0, 3).map((w) => w.level);
  assert.deepEqual(asc, ['B2', 'B2', 'B2']);
});

test('verified known words leave the pool; failed checks are flagged', () => {
  const s = freshState();
  recordKnownCheck(s, words[0].id, true, T0);
  recordKnownCheck(s, words[1].id, false, T0);
  assert.equal(s.cards[words[0].id].state, 'known');
  assert.equal(s.cards[words[1].id].priority, true);
  assert.ok(!newCandidates(s, words).some((w) => w.id === words[0].id));
});

test('failed items are requeued later in the session, with a cap', () => {
  const sess = new Session([{ type: 'test', id: 'a' }, { type: 'test', id: 'b' }], T0);
  assert.ok(sess.requeueFailed('a', 'cloze'));
  assert.equal(sess.total, 3);
  assert.equal(sess.queue[2].id, 'a');
  assert.equal(sess.queue[2].retry, true);
  sess.requeueFailed('a', 'cloze');
  sess.requeueFailed('a', 'cloze');
  assert.equal(sess.requeueFailed('a', 'cloze'), false);
});

test('exercise type progresses from recognition to production', () => {
  assert.equal(chooseMode(undefined), 'choice');
  assert.equal(chooseMode({ state: 'review', reps: 3, stability: 30 }, 'adaptive', () => 0.1), 'cloze');
  assert.equal(chooseMode({ state: 'review', reps: 1, stability: 1 }, 'adaptive', () => 0.9), 'recall');
  assert.equal(chooseMode({ state: 'review', reps: 1, stability: 1 }, 'flashcards'), 'recall');
  assert.equal(chooseMode({ state: 'review', reps: 1, stability: 1 }, 'typing'), 'cloze');
});

test('multiple-choice options contain the answer exactly once and no duplicates', () => {
  for (const w of WORDS.slice(0, 60)) {
    const opts = choiceOptions(w, WORDS);
    assert.equal(opts.length, 4);
    assert.equal(opts.filter((o) => o.correct).length, 1);
    assert.equal(new Set(opts.map((o) => o.text)).size, 4);
  }
});

/* ---------------- stats ---------------- */
test('statuses follow stability thresholds', () => {
  assert.equal(S.statusOf(undefined), 'unseen');
  assert.equal(S.statusOf({ state: 'learning', stability: 1 }), 'learning');
  assert.equal(S.statusOf({ state: 'review', stability: 3 }), 'learning');
  assert.equal(S.statusOf({ state: 'review', stability: 10 }), 'familiar');
  assert.equal(S.statusOf({ state: 'review', stability: 40 }), 'mastered');
  assert.equal(S.statusOf({ state: 'known' }), 'known');
});

test('streak counts consecutive study days and tolerates an unfinished today', () => {
  const log = [0, 1, 2].map((d) => ({ t: T0 - d * DAY, k: 'rev', g: 3 }));
  assert.deepEqual(S.streak(log, T0), { current: 3, best: 3, doneToday: true });
  const s2 = S.streak(log, T0 + DAY);
  assert.equal(s2.current, 3);
  assert.equal(s2.doneToday, false);
  assert.equal(S.streak(log, T0 + 2 * DAY).current, 0);
});

test('true retention uses only reviews after at least a day', () => {
  const log = [
    { t: T0, k: 'rev', g: 3, e: 2 },
    { t: T0, k: 'rev', g: 1, e: 5 },
    { t: T0, k: 'rev', g: 1, e: 0.01 },
    { t: T0, k: 'rev', g: 3, e: null },
  ];
  assert.deepEqual(S.trueRetention(log, T0), { rate: 0.5, n: 2 });
});

test('forecast puts overdue cards on today and respects the horizon', () => {
  const cards = {
    a: { state: 'review', due: T0 - 5 * DAY },
    b: { state: 'review', due: T0 + 2 * DAY },
    c: { state: 'review', due: T0 + 100 * DAY },
    d: { state: 'known', due: T0 },
  };
  const f = S.forecast(cards, T0, 14);
  assert.equal(f[0].count, 1);
  assert.equal(f.reduce((a, r) => a + r.count, 0), 2);
});

test('growth and daily series reflect the log', () => {
  const s = freshState();
  recordMeet(s, words[0].id, T0 - 2 * DAY);
  recordReview(s, words[0].id, 3, 'choice', T0 - 2 * DAY, 4000, { fuzz: false });
  recordKnownCheck(s, words[1].id, true, T0 - DAY);
  const g = S.growth(s.log, T0, 5);
  assert.equal(g.at(-1).started, 1);
  assert.equal(g.at(-1).mastered, 1);
  const d = S.dailySeries(s.log, T0, 5);
  assert.equal(d.reduce((a, r) => a + r.reviews, 0), 1);
  assert.equal(d.reduce((a, r) => a + r.meets, 0), 1);
});

/* ---------------- storage ---------------- */
test('state survives save/load and export/import', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const s = freshState({ newPerDay: 12 });
  recordMeet(s, words[0].id, T0);
  assert.ok(save(s, storage));
  const back = load(storage);
  assert.equal(back.settings.newPerDay, 12);
  assert.ok(back.cards[words[0].id]);
  const imported = importJSON(exportJSON(s));
  assert.equal(imported.log.length, 1);
  assert.throws(() => importJSON('{"hello":1}'), /not a Lexis backup/);
});

/* ---------------- data ---------------- */
test('word list is complete and well-formed', () => {
  const counts = {};
  const ids = new Set();
  for (const w of WORDS) {
    counts[w.level] = (counts[w.level] || 0) + 1;
    assert.ok(!ids.has(w.id), `duplicate ${w.id}`);
    ids.add(w.id);
    assert.ok(w.definition.length > 10, w.word);
    assert.ok(['verb', 'noun', 'adjective', 'adverb'].includes(w.pos), w.word);
    assert.ok(w.examples.length >= 2, w.word);
    for (const e of w.examples) assert.ok(parseExample(e).target, `${w.word}: ${e}`);
    assert.ok(w.collocations.length >= 1 && w.synonyms.length >= 2, w.word);
  }
  for (const l of ['B2', 'C1', 'C2']) assert.ok(counts[l] >= 120, `${l}: ${counts[l]}`);
});

test('parser handles the compact format', () => {
  const [w] = parse('test word|n|a definition here|One [test word] here.~Two|a~b|c~d', 'C1');
  assert.equal(w.id, 'test-word');
  assert.equal(w.pos, 'noun');
  assert.deepEqual(w.collocations, ['a', 'b']);
});
