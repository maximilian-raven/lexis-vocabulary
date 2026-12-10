// Answer checking for typed (productive) recall.

export function normalize(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[‐-―]/g, '-')
    .trim()
    .replace(/[.,!?;:"]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Typos tolerated: 1 edit for short words, 2 for words longer than 7 letters. */
export function tolerance(word) {
  return word.length > 7 ? 2 : 1;
}

/** Treat British and American spellings as equal: emphasise/emphasize, analyse/analyze, favour/favor. */
export function fold(s) {
  return s.replace(/iz/g, 'is').replace(/yz/g, 'ys').replace(/our/g, 'or');
}

/**
 * @param {string} input   what the learner typed
 * @param {string} form    the form the sentence needs (e.g. "corroborated")
 * @param {string} lemma   the dictionary form (e.g. "corroborate")
 * @returns {{verdict:'correct'|'close'|'wrong', note?:string}}
 */
export function gradeTyped(input, form, lemma) {
  const x = normalize(input);
  const f = normalize(form);
  const l = normalize(lemma ?? form);
  if (!x) return { verdict: 'wrong', note: 'No answer given.' };
  if (x === f || fold(x) === fold(f)) return { verdict: 'correct' };
  if (x === l || fold(x) === fold(l)) return { verdict: 'correct', note: `Right word. This sentence needs the form “${form}”.` };
  const d = Math.min(levenshtein(x, f), levenshtein(x, l));
  if (d <= tolerance(f)) return { verdict: 'close', note: `Almost — check the spelling: “${form}”.` };
  return { verdict: 'wrong' };
}

/** Rating suggested to the learner after an automatically checked answer. */
export function suggestRating(verdict, { hintUsed = false } = {}) {
  if (verdict === 'wrong') return 1;
  if (verdict === 'close' || hintUsed) return 2;
  return 3;
}

/** Split an example sentence like "New data [corroborated] it." into parts. */
export function parseExample(sentence) {
  const m = /^(.*?)\[(.+?)\](.*)$/.exec(sentence);
  if (!m) return { before: sentence, target: '', after: '', plain: sentence };
  return { before: m[1], target: m[2], after: m[3], plain: m[1] + m[2] + m[3] };
}

/** First-letter hint that keeps the word length visible: "c_________". */
export function hintFor(form) {
  return form
    .split(' ')
    .map((part) => part[0] + part.slice(1).replace(/[a-z]/gi, '_'))
    .join(' ');
}
