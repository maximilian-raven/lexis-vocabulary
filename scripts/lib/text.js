// Text processing for passage extraction. Pure functions, unit-tested.

/** Remove the Project Gutenberg header and licence footer. */
export function stripGutenberg(raw) {
  let t = raw.replace(/\r\n?/g, '\n');
  const start = /\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG[^\n]*\n/i.exec(t);
  if (start) t = t.slice(start.index + start[0].length);
  const end = /\*\*\*\s*END OF (THE|THIS) PROJECT GUTENBERG/i.exec(t);
  if (end) t = t.slice(0, end.index);
  return t;
}

/** Clean typographical markup used in Gutenberg plain-text files. */
export function clean(s) {
  return s
    .replace(/\[(Illustration|Footnote|Sidenote|Transcriber)[^\]]*\]/gi, '')
    .replace(/\{[^}]{0,12}\}/g, '')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/(^|\s)_|_($|\s)/g, '$1$2')
    .replace(/\s*--\s*/g, '—')
    .replace(/\s+([,;:.!?])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function paragraphs(text) {
  return text.split(/\n\s*\n/).map((p) => p.replace(/^\n+|\n+$/g, '')).filter((p) => p.trim());
}

const ABBR = /\b(Mr|Mrs|Ms|Dr|St|Messrs|Mme|Mlle|Prof|Gen|Col|Capt|Lieut|Lt|Rev|Hon|Sr|Jr|Gov|Sen|Rep|No|Vol|vol|ch|pp|viz|etc|cf|i\.e|e\.g|U\.S|Esq)\.$/;

/**
 * Split text into sentences. Line breaks are kept inside sentences (for verse),
 * but never treated as sentence ends.
 * @returns {string[]}
 */
export function sentences(text) {
  const out = [];
  const re = /[.!?]+["'”’)\]]*(?=\s+["“‘(]?[A-Z0-9])/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const chunk = text.slice(last, end);
    if (ABBR.test(chunk.trimEnd().replace(/["'”’)\]]+$/, ''))) continue;
    if (/\b[A-Z]\.$/.test(chunk.trimEnd()) && !/[a-z]{2}\b[A-Z]\.$/.test(chunk)) continue; // initials like "J. S."
    out.push(chunk.trim());
    last = end;
  }
  const tail = text.slice(last).trim();
  if (tail) out.push(tail);
  return out;
}

/** Word forms that count as an occurrence of a headword. */
export function formsOf(word, pos, extra = []) {
  const w = word.toLowerCase();
  const set = new Set([w, ...extra.map((x) => x.toLowerCase())]);
  if (pos === 'verb' || pos === 'noun') {
    if (/(s|x|z|ch|sh)$/.test(w)) set.add(`${w}es`);
    else if (/[^aeiou]y$/.test(w)) set.add(`${w.slice(0, -1)}ies`);
    else set.add(`${w}s`);
  }
  if (pos === 'verb') {
    if (w.endsWith('e')) {
      set.add(`${w}d`);
      set.add(`${w.slice(0, -1)}ing`);
    } else if (/[^aeiou]y$/.test(w)) {
      set.add(`${w.slice(0, -1)}ied`);
      set.add(`${w}ing`);
    } else {
      set.add(`${w}ed`);
      set.add(`${w}ing`);
    }
  }
  return [...set];
}

/** Position of the first occurrence of any form, as whole word: [start, end] or null. */
export function findForm(text, forms) {
  const re = new RegExp(`(?<![A-Za-z'’-])(${forms.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z-])`, 'i');
  const m = re.exec(text);
  return m ? [m.index, m.index + m[0].length] : null;
}

export const wordCount = (s) => (s.match(/[A-Za-z'’-]+/g) || []).length;

/** Shorten a long passage to a window around the match, cutting at punctuation. */
export function trimAround(text, span, maxWords = 48) {
  if (wordCount(text) <= maxWords) return { text, span };
  const isVerse = text.includes('\n');
  if (isVerse) {
    const lines = text.split('\n');
    const starts = [];
    let p = 0;
    for (const l of lines) {
      starts.push(p);
      p += l.length + 1;
    }
    const idx = starts.findLastIndex((st) => st <= span[0]);
    let a = Math.max(0, idx - 1);
    let b = Math.min(lines.length - 1, idx + 2);
    const wc = () => wordCount(lines.slice(a, b + 1).join(' '));
    while (wc() > maxWords && b > idx) b--;
    while (wc() > maxWords && a < idx) a++;
    if (wc() > maxWords + 10) return null;
    const prefix = a > 0 ? '… ' : '';
    const suffix = b < lines.length - 1 ? ' …' : '';
    const off = starts[a];
    return { text: prefix + lines.slice(a, b + 1).join('\n') + suffix, span: [span[0] - off + prefix.length, span[1] - off + prefix.length], trimmed: true };
  }
  // prose: grow clause by clause around the match
  const cuts = [0];
  const re = /[;:,—]\s+/g;
  let m;
  while ((m = re.exec(text))) cuts.push(m.index + m[0].length);
  cuts.push(text.length);
  let i = cuts.findIndex((c, k) => c <= span[0] && cuts[k + 1] > span[0]);
  let j = i + 1;
  const len = () => wordCount(text.slice(cuts[i], cuts[j]));
  while (true) {
    let grew = false;
    if (j < cuts.length - 1 && wordCount(text.slice(cuts[i], cuts[j + 1])) <= maxWords) {
      j++;
      grew = true;
    }
    if (i > 0 && wordCount(text.slice(cuts[i - 1], cuts[j])) <= maxWords) {
      i--;
      grew = true;
    }
    if (!grew) break;
  }
  if (len() > maxWords + 10) return null;
  let start = cuts[i];
  let piece = text.slice(start, cuts[j]).replace(/[;:,—]\s*$/, '').trim();
  const lead = text.slice(start).length - text.slice(start).trimStart().length;
  start += lead;
  const prefix = i > 0 ? '… ' : '';
  const suffix = j < cuts.length - 1 ? ' …' : '';
  return { text: prefix + piece + suffix, span: [span[0] - start + prefix.length, span[1] - start + prefix.length], trimmed: true };
}

/** Quality score of a candidate passage (higher is better), or -Infinity to reject. */
export function scorePassage(text, { weight = 1, exact = false } = {}) {
  const n = wordCount(text);
  if (n < 6 || n > 60) return -Infinity;
  if (/gutenberg|chapter [ivxlc\d]+|footnote|http|www\.|\[|\]|\*/i.test(text)) return -Infinity;
  if ((text.match(/\d/g) || []).length > 6) return -Infinity;
  if ((text.match(/\b[A-Z]{3,}\b/g) || []).length > 2) return -Infinity;
  // English prose has plenty of function words; Latin or French quotations do not
  const fn = (text.match(/\b(the|of|and|to|a|an|in|is|was|that|it|he|she|they|we|i|you|his|her|for|with|as|on|be|at|by|not|but|had|have|this|which|or|from|my|me|him|so|all|were|are|no|their|would|there)\b/gi) || []).length;
  if (n >= 9 && fn / n < 0.18) return -Infinity;
  let s = 10 - Math.abs(n - 22) / 4;
  s += weight * 2.2;
  if (exact) s += 0.8;
  if (/^[a-z…]/.test(text)) s -= 1.5;
  const q = (text.match(/[“”"]/g) || []).length;
  if (q % 2) s -= 1.2;
  if (/[;:]{1}.*[;:].*[;:]/.test(text)) s -= 1;
  if (/\b(thee|thou|thy|hath|doth|ye)\b/i.test(text)) s -= 0.4;
  return s;
}

/** Short stable id for a passage, used in the review and override files. */
export function hashText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
