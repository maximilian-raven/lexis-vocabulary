// IPA helpers: tokenising, syllabifying and a learner-friendly respelling such as "ək-NOL-ij".
// The respelling follows the spirit of Wikipedia's pronunciation respelling key.

const VOWELS = [
  'eɪ', 'aɪ', 'ɔɪ', 'aʊ', 'əʊ', 'oʊ', 'ɪə', 'eə', 'ɛə', 'ʊə', 'ɪɚ', 'ɛɚ', 'ʊɚ', 'ɪɹ', 'ɛɹ', 'ʊɹ',
  'iː', 'uː', 'ɑː', 'ɔː', 'ɜː', 'ɛː', 'i', 'ɪ', 'e', 'ɛ', 'æ', 'a', 'ɑ', 'ɒ', 'ɔ', 'ʌ', 'ʊ', 'u', 'ə', 'ɜ', 'ɝ', 'ɚ', 'o', 'ɐ', 'ᵻ', 'ɵ',
];
const CONSONANTS = ['tʃ', 'dʒ', 'p', 'b', 't', 'd', 'k', 'ɡ', 'g', 'f', 'v', 'θ', 'ð', 's', 'z', 'ʃ', 'ʒ', 'h', 'm', 'n', 'ŋ', 'l', 'ɫ', 'ɹ', 'r', 'ɾ', 'w', 'j', 'ʍ', 'x', 'ʔ'];
const SYMBOLS = [...VOWELS, ...CONSONANTS].sort((a, b) => b.length - a.length);
const VOWEL_SET = new Set(VOWELS);

const RESPELL = {
  iː: 'ee', i: 'ee', ɪ: 'i', ᵻ: 'i', e: 'e', ɛ: 'e', ɛː: 'air', æ: 'a', a: 'a', ɑː: 'ah', ɑ: 'ah', ɒ: 'o', ɔː: 'aw', ɔ: 'aw',
  ʌ: 'u', ɐ: 'u', ʊ: 'uu', uː: 'oo', u: 'oo', ɵ: 'oo', ə: 'ə', ɜː: 'ur', ɜ: 'ur', ɝ: 'ur', ɚ: 'ər',
  eɪ: 'ay', aɪ: 'ī', ɔɪ: 'oy', aʊ: 'ow', əʊ: 'oh', oʊ: 'oh', o: 'oh',
  ɪə: 'eer', ɪɚ: 'eer', ɪɹ: 'eer', eə: 'air', ɛə: 'air', ɛɚ: 'air', ɛɹ: 'air', ʊə: 'oor', ʊɚ: 'oor', ʊɹ: 'oor',
  tʃ: 'ch', dʒ: 'j', p: 'p', b: 'b', t: 't', d: 'd', k: 'k', ɡ: 'g', g: 'g', f: 'f', v: 'v', θ: 'th', ð: 'dh',
  s: 's', z: 'z', ʃ: 'sh', ʒ: 'zh', h: 'h', m: 'm', n: 'n', ŋ: 'ng', l: 'l', ɫ: 'l', ɹ: 'r', r: 'r', ɾ: 't',
  w: 'w', j: 'y', ʍ: 'wh', x: 'kh', ʔ: '',
};

// Consonant clusters that can begin an English syllable (maximal onset principle).
const ONSETS = new Set(
  'p b t d k ɡ g f v θ ð s z ʃ ʒ h m n l ɹ r w j tʃ dʒ pl pɹ bl bɹ tɹ dɹ kl kɹ ɡl ɡɹ fl fɹ θɹ ʃɹ sp st sk sm sn sl sw spl spɹ stɹ skɹ skw tw dw kw ɡw θw pj bj tj dj kj ɡj fj vj mj nj hj lj sj zj skj spj stj'.split(' '),
);
const CHECKED = new Set(['ɪ', 'e', 'ɛ', 'æ', 'ɒ', 'ʌ', 'ʊ', 'a']);

/** Normalise a transcription: strip slashes, tie bars and most diacritics. */
export function normalizeIPA(ipa, { rhotic = true } = {}) {
  let s = String(ipa || '').trim().replace(/^[/[]|[/\]]$/g, '');
  s = s.split(/[,;]|\s~\s/)[0];
  s = s.replace(/\(([^)]*)\)/g, (_, inner) => (rhotic || !/^[ɹr]$/.test(inner) ? inner : ''));
  s = s.replace(/[͡‿]/g, '').replace(/[ʰʷ̃ˑ̥̬̪̯̚]/g, '').replace(/ɝː/g, 'ɝ').replace(/ɚː/g, 'ɚ');
  s = s.replace(/r/g, 'ɹ').replace(/ɐ/g, 'ʌ').replace(/'/g, 'ˈ').replace(/\s+/g, '');
  return s;
}

/** Split normalised IPA into tokens: phonemes, stress marks and syllable dots. */
export function tokenize(ipa) {
  const out = [];
  let i = 0;
  while (i < ipa.length) {
    const ch = ipa[i];
    if (ch === 'ˈ' || ch === 'ˌ' || ch === '.') {
      out.push(ch);
      i++;
      continue;
    }
    if (ch === '̩' || ch === '̍') {
      // syllabic mark on the previous consonant: treat as schwa + consonant
      const prev = out.pop();
      out.push('ə', prev);
      i++;
      continue;
    }
    const sym = SYMBOLS.find((s) => ipa.startsWith(s, i));
    if (sym) {
      out.push(sym);
      i += sym.length;
    } else if (ch === 'ː' && out.length) {
      const prev = out.pop();
      out.push(VOWEL_SET.has(prev + 'ː') ? prev + 'ː' : prev);
      i++;
    } else i++; // unknown symbol: skip
  }
  return out;
}

/** Group tokens into syllables: [{phones:[], stress:0|1|2}]. */
export function syllabify(tokens) {
  // 1. chunks separated by explicit boundaries (stress marks or dots)
  const chunks = [];
  let cur = { phones: [], stress: 0 };
  for (const t of tokens) {
    if (t === '.' || t === 'ˈ' || t === 'ˌ') {
      if (cur.phones.length) chunks.push(cur);
      cur = { phones: [], stress: t === 'ˈ' ? 1 : t === 'ˌ' ? 2 : 0 };
    } else cur.phones.push(t);
  }
  if (cur.phones.length) chunks.push(cur);

  // 2. split chunks that still hold several vowels (maximal onset)
  const syl = [];
  for (const c of chunks) {
    const nuclei = c.phones.map((p, i) => (VOWEL_SET.has(p) ? i : -1)).filter((i) => i >= 0);
    if (nuclei.length <= 1) {
      syl.push(c);
      continue;
    }
    let start = 0;
    for (let k = 0; k < nuclei.length - 1; k++) {
      const cluster = c.phones.slice(nuclei[k] + 1, nuclei[k + 1]);
      let split = cluster.length;
      for (let n = cluster.length; n >= 0; n--) {
        if (n === 0 || ONSETS.has(cluster.slice(cluster.length - n).join(''))) {
          split = cluster.length - n;
          break;
        }
      }
      const end = nuclei[k] + 1 + split;
      syl.push({ phones: c.phones.slice(start, end), stress: k === 0 ? c.stress : 0 });
      start = end;
    }
    syl.push({ phones: c.phones.slice(start), stress: 0 });
  }
  // a syllable without a vowel (stray consonant) joins its neighbour
  for (let i = syl.length - 1; i >= 0; i--) {
    if (!syl[i].phones.some((p) => VOWEL_SET.has(p)) && syl.length > 1) {
      const target = i > 0 ? i - 1 : 1;
      if (target < i) syl[target].phones.push(...syl[i].phones);
      else syl[target].phones.unshift(...syl[i].phones);
      syl.splice(i, 1);
    }
  }
  // 3. a stressed short ("checked") vowel cannot end a syllable: borrow one consonant
  //    from a following unstressed syllable (FEM-ər-əl, not FE-mər-əl)
  for (let i = 0; i < syl.length - 1; i++) {
    const last = syl[i].phones.at(-1);
    const next = syl[i + 1].phones;
    if (CHECKED.has(last) && syl[i].stress > 0 && syl[i + 1].stress === 0 && next.length > 1 && !VOWEL_SET.has(next[0])) {
      syl[i].phones.push(next.shift());
    }
  }
  return syl;
}

/** Learner-friendly respelling, primary stress in capitals: "ək-NOL-ij". */
export function respell(ipa, opts = {}) {
  const norm = normalizeIPA(ipa, opts);
  if (!norm) return '';
  const syl = syllabify(tokenize(norm));
  return syl
    .map((s) => {
      let out = s.phones.map((p) => RESPELL[p] ?? '').join('');
      // /aɪ/ is "ī" (as in dictionaries); at the start of a syllable "eye" reads better
      if (s.phones[0] === 'aɪ') out = 'eye' + out.slice(1);
      return s.stress === 1 ? out.toUpperCase().replace(/Ī/g, 'Ī') : out;
    })
    .join('-');
}

/** Number of syllables and the index of the stressed one (for a small stress diagram). */
export function stressPattern(ipa) {
  const syl = syllabify(tokenize(normalizeIPA(ipa)));
  return syl.map((s) => s.stress);
}
