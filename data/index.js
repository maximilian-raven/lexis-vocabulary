import b2 from './b2.js';
import c1 from './c1.js';
import c2 from './c2.js';

export const POS = { v: 'verb', n: 'noun', adj: 'adjective', adv: 'adverb' };
export const LEVELS = ['B2', 'C1', 'C2'];

export function slug(word) {
  return word.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const list = (s) => (s ? s.split('~').map((x) => x.trim()).filter(Boolean) : []);

export function parse(text, level) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line, i) => {
      const [word, pos, definition, examples, collocations, synonyms] = line.split('|');
      return {
        id: slug(word),
        word,
        pos: POS[pos] || pos,
        level,
        definition,
        examples: list(examples),
        collocations: list(collocations),
        synonyms: list(synonyms),
        order: i,
      };
    });
}

export const WORDS = [...parse(b2, 'B2'), ...parse(c1, 'C1'), ...parse(c2, 'C2')];
