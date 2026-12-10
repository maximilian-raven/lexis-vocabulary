// Parsing of English Wiktionary wikitext: IPA transcriptions and audio files per accent.
// Pure functions so they can be unit-tested without network access.

const US_STATES =
  'alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming';

/** Map a Wiktionary accent label to 'uk', 'us' or 'other'. */
export function normAccent(label) {
  const l = String(label || '').toLowerCase().trim();
  if (!l) return null;
  if (/\b(us|u\.s\.|usa|ga|genam|general american|american|north american)\b/.test(l) || new RegExp(`\\b(${US_STATES})\\b`).test(l)) return 'us';
  // North American dialect features (æ-raising, cot–caught merger, flapping …) mark a US transcription
  if (/raising|merger|flapping|tapping|rhotic/.test(l) && !/non-rhotic/.test(l)) return 'us';
  if (/\b(uk|rp|received pronunciation|british|britain|england|london|ssb|southern england|northern england|standard southern british|non-rhotic)\b/.test(l)) return 'uk';
  if (/\b(australia|australian|canada|canadian|ireland|irish|scotland|scottish|new zealand|nz|south africa|india|indian|wales|welsh|singapore)\b/.test(l)) return 'other';
  return null; // unknown label: treated as general
}

/** Split a template body "IPA|en|/x/|a=UK" into positional and named params (no nesting). */
export function templateParams(body) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (body.startsWith('{{', i)) depth++;
    if (body.startsWith('}}', i)) depth--;
    if (c === '|' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  const name = parts.shift().trim();
  const pos = [];
  const named = {};
  for (const p of parts) {
    const m = /^\s*([a-z]+\d*)\s*=(.*)$/i.exec(p);
    if (m) named[m[1].toLowerCase()] = m[2].trim();
    else pos.push(p.trim());
  }
  return { name, pos, named };
}

/** All top-level templates on a line: [{name, pos, named}]. */
export function templatesIn(line) {
  const out = [];
  let i = 0;
  while ((i = line.indexOf('{{', i)) !== -1) {
    let depth = 0;
    let j = i;
    for (; j < line.length; j++) {
      if (line.startsWith('{{', j)) {
        depth++;
        j++;
      } else if (line.startsWith('}}', j)) {
        depth--;
        j++;
        if (depth === 0) break;
      }
    }
    out.push(templateParams(line.slice(i + 2, j - 1)));
    i = j + 1;
  }
  return out;
}

/** The ==English== section of a page. */
export function englishSection(wikitext) {
  const m = /^==\s*English\s*==\s*$/m.exec(wikitext);
  if (!m) return '';
  const rest = wikitext.slice(m.index + m[0].length);
  const next = /^==[^=].*==\s*$/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

const POS_WORDS = { verb: 'verb', noun: 'noun', adjective: 'adjective', adverb: 'adverb' };
const POS_RE = /\b(noun|verb|adjective|adverb|adj|adv)s?\b/i;
const POS_FULL = { adj: 'adjective', adv: 'adverb' };
const posName = (m) => POS_FULL[m.toLowerCase()] || m.toLowerCase();

/** Accents in a parameter such as "UK,US" or "RP, GA". */
export function parseAccents(value) {
  return [...new Set(String(value || '').split(/[,;]/).map(normAccent).filter(Boolean))];
}

/**
 * Collect pronunciation lines, each with the parts of speech it applies to.
 * Handles per-line qualifiers ({{q|verb}}) and separate "Etymology N" blocks.
 */
export function pronunciationLines(section) {
  const lines = section.split('\n');
  const blocks = []; // {lines:[], pos:Set}
  let block = { lines: [], pos: new Set() };
  let inPron = false;
  for (const raw of lines) {
    const h = /^(=+)\s*(.*?)\s*\1\s*$/.exec(raw);
    if (h) {
      const title = h[2].toLowerCase();
      if (h[1].length === 3 && /^etymology/.test(title)) {
        if (block.lines.length || block.pos.size) blocks.push(block);
        block = { lines: [], pos: new Set() };
      }
      inPron = /^pronunciation/.test(title);
      const p = title.replace(/\s+\d+$/, '');
      if (POS_WORDS[p]) block.pos.add(p);
      continue;
    }
    if (inPron && /^\*/.test(raw)) block.lines.push(raw);
  }
  blocks.push(block);
  const out = [];
  for (const b of blocks) {
    for (const line of b.lines) {
      const qual = [];
      for (const t of templatesIn(line)) {
        if (['q', 'qual', 'qualifier', 'i', 'qf', 'sense', 's'].includes(t.name)) qual.push(...t.pos);
        if (t.named.q) qual.push(t.named.q);
        if (t.named.qq) qual.push(t.named.qq);
      }
      const plainQual = (line.match(/\(([^)]*)\)/g) || []).join(' ');
      const qm = POS_RE.exec(qual.join(' ') + ' ' + plainQual);
      out.push({ line, pos: qm ? new Set([posName(qm[1])]) : b.pos.size ? new Set(b.pos) : null });
    }
  }
  return out;
}

/** Accents named on a line by {{a|en|UK|US}}, {{lb|en|UK}} or a neighbouring template's a=GA. */
function accentsOfLine(line) {
  const out = [];
  for (const t of templatesIn(line)) {
    if (t.name !== 'IPA' && t.name !== 'audio' && t.named.a) {
      for (const a of parseAccents(t.named.a)) if (!out.includes(a)) out.push(a);
    }
    if (['a', 'accent', 'lb', 'lbl', 'label'].includes(t.name)) {
      for (const l of t.pos.filter((x) => x !== 'en')) {
        const a = normAccent(l);
        if (a && !out.includes(a)) out.push(a);
      }
    }
  }
  return out;
}

const appliesTo = (entry, pos) => !entry.pos || entry.pos.has(pos);

/**
 * Extract IPA and audio for a headword.
 * @returns {{ipa:{uk?:string,us?:string,other?:string}, audio:{uk:object[],us:object[],other:object[]}, posSpecific:boolean}}
 */
export function extractPronunciation(wikitext, word, pos) {
  const section = englishSection(wikitext);
  const entries = pronunciationLines(section);
  const posSpecific = entries.some((e) => e.pos && !e.pos.has(pos)) && entries.some((e) => e.pos && e.pos.has(pos));
  const ipa = {};
  const audio = { uk: [], us: [], other: [] };
  const wordRe = new RegExp(`(^|[^a-z])${word.toLowerCase().replace(/[^a-z]/g, '.')}($|[^a-z])`);

  for (const e of entries) {
    if (!appliesTo(e, pos)) continue;
    const lineAccents = accentsOfLine(e.line);
    for (const t of templatesIn(e.line)) {
      if (t.name === 'IPA' && t.pos[0] === 'en') {
        const trans = t.pos.slice(1).filter((x) => /^[/[]/.test(x));
        const named = parseAccents(t.named.a || t.named.a1);
        const keys = named.length ? named : lineAccents.length ? lineAccents : ['gen'];
        const phonemic = trans.find((x) => x.startsWith('/')) || trans[0];
        if (!phonemic) continue;
        for (const key of keys) if (!ipa[key]) ipa[key] = phonemic;
      }
      if (t.name === 'audio' || t.name === 'audio-IPA') {
        let file;
        let label;
        if (t.pos[0] === 'en') [, file, label] = t.pos;
        else if (t.named.lang === 'en') [file, label] = t.pos;
        if (!file) continue;
        const lower = file.toLowerCase().replace(/_/g, ' ');
        if (!wordRe.test(lower)) continue;
        // a file explicitly about another part of speech is not ours
        const fpos = POS_RE.exec(lower.replace(/[-_()]/g, ' ') + ' ' + (label || ''));
        if (fpos && posName(fpos[1]) !== pos) continue;
        if (posSpecific && !fpos && !e.pos) continue;
        const accent =
          parseAccents(t.named.a)[0] ||
          normAccent(label) ||
          lineAccents[0] ||
          (/^en-(us|ca)-/i.test(file) ? (/^en-us/i.test(file) ? 'us' : 'other') : /^en-(uk|gb)-/i.test(file) ? 'uk' : /^en-au-/i.test(file) ? 'other' : 'other');
        audio[accent].push({ file, label: label || '' });
      }
    }
  }
  for (const k of Object.keys(audio)) audio[k] = audio[k].map((a) => ({ ...a, pos: (POS_RE.exec(a.file.toLowerCase().replace(/[-_()]/g, ' ') + ' ' + a.label) || [])[1] ? posName(POS_RE.exec(a.file.toLowerCase().replace(/[-_()]/g, ' ') + ' ' + a.label)[1]) : null }));
  return { ipa, audio, posSpecific };
}
