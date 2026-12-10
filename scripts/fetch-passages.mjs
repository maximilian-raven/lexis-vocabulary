// Builds data/passages.json: for every word, up to three verbatim passages from public-domain
// classics (Project Gutenberg). Runs in GitHub Actions. Nothing is paraphrased or invented:
// each passage is a sentence (or a few lines of verse) copied from the source text.
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { WORDS } from '../data/index.js';
import { parseExample } from '../js/grading.js';
import { WORKS } from './works.js';
import { stripGutenberg, clean, paragraphs, sentences, formsOf, findForm, trimAround, scorePassage, hashText, wordCount } from './lib/text.js';

const UA = 'LexisVocabularyBot/1.0 (https://github.com/maximilian-raven/lexis-vocabulary; educational, non-commercial)';
const CACHE = '.cache/gutenberg';
const OUT = 'data/passages.json';
const REVIEW = 'scripts/review/passages.txt';
const OVERRIDES = 'scripts/passage-overrides.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download(url, file) {
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } });
      if (res.ok) {
        await writeFile(file, Buffer.from(await res.arrayBuffer()));
        return true;
      }
      if (res.status === 404) return false;
    } catch {}
    await sleep(3000 * (i + 1));
  }
  return false;
}

function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

async function catalog() {
  const file = `${CACHE}/pg_catalog.csv`;
  const fresh = existsSync(file) && Date.now() - (await stat(file)).mtimeMs < 30 * 86400000;
  if (!fresh && !(await download('https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv', file))) throw new Error('Could not download the Gutenberg catalogue');
  return parseCSV(await readFile(file, 'utf8')).filter((r) => r.Type === 'Text' && /\ben\b/.test(r.Language));
}

function resolveWorks(rows) {
  const resolved = [];
  for (const w of WORKS) {
    const a = new RegExp(w.a, 'i');
    const t = new RegExp(w.t, 'i');
    const hits = rows
      .filter((r) => a.test(r.Authors) && t.test(r.Title.replace(/\s+/g, ' ')))
      .sort((x, y) => Number(x['Text#']) - Number(y['Text#']));
    if (!hits.length) {
      const byAuthor = rows.filter((r) => a.test(r.Authors)).slice(0, 8).map((r) => `#${r['Text#']} ${r.Title.replace(/\s+/g, ' ').slice(0, 70)}`);
      console.log(`  not found: ${w.author}, ${w.title} — author has: ${byAuthor.join(' | ') || 'nothing'}`);
      continue;
    }
    const vols = hits.slice(0, w.multi || 1);
    resolved.push({
      ...w,
      ids: vols.map((h) => Number(h['Text#'])),
      alts: w.multi ? [] : hits.slice(1, 6).map((h) => Number(h['Text#'])),
      found: vols.map((h) => h.Title.replace(/\s+/g, ' ').slice(0, 80)),
    });
  }
  return resolved;
}

const MONTH = '(January|February|March|April|May|June|July|August|September|October|November|December)';
const DATE_RE = new RegExp(`\\b${MONTH}\\s+\\d{1,2},?\\s+(1[789]\\d\\d|20[0-2]\\d)\\b`);
const SPEAKER_LINE = /^([A-Z][A-Z'’ .-]*[A-Z])\.\s*$/;
const SPEAKER_INLINE = /^([A-Z][A-Z'’ -]*[A-Z])(?:\.|\s+(?=\[))\s+/;
const titleCase = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

const START_RE = /^[ \t]*(CHAPTER|Chapter|BOOK|Book|PART|Part|ACT|Act|LETTER|Letter|LECTURE|Lecture|CANTO|Canto|STAVE|Stave)\.?[ \t]+(I|1|ONE|One|THE FIRST|FIRST)\b/m;
const END_RE = /^[ \t]*(THE END|FINIS|APPENDIX|Appendix|NOTES|Notes|INDEX|Index|FOOTNOTES|Footnotes)\.?[ \t]*$/m;

/**
 * The author's own text only: skip editors' prefaces and introductions before the first
 * chapter / act / letter / lecture, and notes, appendices and indexes after the end.
 */
export function authorText(body, work) {
  let t = body;
  const start = work.startAt ? new RegExp(work.startAt, 'm').exec(t) : START_RE.exec(t);
  if (start && start.index < t.length * 0.4) t = t.slice(start.index);
  const endRe = work.endAt ? new RegExp(work.endAt, 'm') : END_RE;
  const tail = t.slice(Math.floor(t.length * 0.6));
  const end = endRe.exec(work.endAt ? t : tail);
  if (end) t = t.slice(0, (work.endAt ? 0 : Math.floor(t.length * 0.6)) + end.index);
  return t;
}

/** Yield {text, speaker, year} sentences of a work. */
function* units(raw, work) {
  const body = authorText(stripGutenberg(raw), work);
  let year = null;
  for (const para of paragraphs(body)) {
    // trailing line numbers in annotated poetry editions ("convey 655")
    // (poetry only; editors number every fifth or tenth line)
    const stripNo = (l) => (work.kind === 'poetry' ? l.replace(/(\S)\s+(\d{1,4})$/, (m, c, n) => (Number(n) % 5 === 0 ? c : m)) : l);
    let lines = para.split('\n').map((l) => stripNo(l.trim())).filter(Boolean);
    if (!lines.length) continue;
    // editors' notes in annotated editions (numbered notes, "Note:", editors' names)
    if (work.footnotes && (/^\d/.test(lines[0]) || /Note:|Milman|Guizot|Wenck|\bM\. /.test(para))) continue;
    if (work.dated && wordCount(para) < 16) {
      const d = DATE_RE.exec(para);
      if (d) year = d[2];
      continue;
    }
    let speaker = null;
    if (work.kind === 'drama') {
      if (SPEAKER_LINE.test(lines[0]) && lines[0].length < 32) {
        speaker = titleCase(lines[0].replace(/\.$/, ''));
        lines = lines.slice(1);
      } else {
        const m = SPEAKER_INLINE.exec(lines[0]);
        if (m && m[1].length >= 3 && m[1].length < 30) {
          speaker = titleCase(m[1]);
          lines[0] = lines[0].slice(m[0].length);
        }
      }
      lines = lines.filter((l) => !/^\[|^(Enter|Exit|Exeunt|Re-enter)\b/.test(l));
      if (!lines.length) continue;
    }
    const avg = lines.reduce((a, l) => a + l.length, 0) / lines.length;
    // verse: short lines that (almost) all begin with a capital letter
    const capShare = lines.filter((l) => /^["“‘'(]?[A-Z]/.test(l)).length / lines.length;
    const verse = (work.kind === 'poetry' || work.kind === 'drama') && lines.length > 1 && avg < 62 && capShare > 0.75;
    if (work.kind === 'poetry' && !verse) continue; // prefaces and notes in poetry editions are prose
    if (work.kind === 'drama' && !speaker) continue; // only lines spoken by a character
    const text = clean(verse ? lines.join('\n') : lines.join(' '));
    if (!text) continue;
    for (const s of sentences(text)) {
      const t = s.replace(/[ \t]*\n[ \t]*/g, verse ? '\n' : ' ').replace(/^\d{1,3}\s+(?=[A-Z])/, '');
      yield { text: t, speaker, year };
    }
  }
}

async function main() {
  await mkdir(CACHE, { recursive: true });
  await mkdir('scripts/review', { recursive: true });
  const overrides = existsSync(OVERRIDES) ? JSON.parse(await readFile(OVERRIDES, 'utf8')) : {};

  const rows = await catalog();
  const works = resolveWorks(rows);
  console.log(`Works resolved: ${works.length} of ${WORKS.length}`);
  for (const w of works) console.log(`  ${w.key}: #${w.ids.join(', #')} ${w.found.join(' | ')}`);

  // word forms → word ids
  const index = new Map();
  const formsById = {};
  const lemmaById = Object.fromEntries(WORDS.map((w) => [w.id, w.word.toLowerCase()]));
  for (const w of WORDS) {
    const targets = w.examples.map((e) => parseExample(e).target).filter((t) => t && !t.includes(' '));
    const forms = formsOf(w.word, w.pos, targets);
    formsById[w.id] = forms;
    for (const f of forms) {
      if (!index.has(f)) index.set(f, new Set());
      index.get(f).add(w.id);
    }
  }

  const requireRe = {};
  for (const [id, o] of Object.entries(overrides)) if (o.require) requireRe[id] = new RegExp(o.require, 'i');
  const cands = Object.fromEntries(WORDS.map((w) => [w.id, []]));
  const perWork = {};
  const fetchText = async (id) => {
    const file = `${CACHE}/${id}.txt`;
    if (!existsSync(file)) {
      const ok = await download(`https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`, file);
      await sleep(1200);
      if (!ok) return null;
    }
    return readFile(file, 'utf8');
  };
  // Early-modern spelling (haue, vs, vpon) is authentic but hard for learners: prefer a modernised edition.
  const oldSpelling = (t) => {
    const n = (t.match(/\b(haue|vs|vpon|loue|selfe|onely|beene|owne|giue|euer|neuer|ouer|thir|somtimes|vertue|mee|hee|shee|wee|eeven|farr|ayre|goe)\b/g) || []).length;
    return n / Math.max(1, t.length / 1000) > 0.6;
  };
  for (const work of works) {
    for (let k = 0; k < work.ids.length; k++) {
      let id = work.ids[k];
      const vol = (work.volumes || []).find((v) => new RegExp(v.t, 'i').test(work.found[k] || ''));
      let raw = await fetchText(id);
      if (raw && oldSpelling(raw)) {
        for (const alt of work.alts) {
          const t = await fetchText(alt);
          if (t && !oldSpelling(t) && t.length > raw.length * 0.5) {
            console.log(`  ${work.key}: #${id} uses early-modern spelling, using #${alt} instead`);
            id = alt;
            raw = t;
            break;
          }
        }
        work.ids[k] = id;
      }
      if (!raw) {
        console.log(`  download failed: #${id}`);
        continue;
      }
      for (const u of units(raw, work)) {
        const tokens = new Set(u.text.toLowerCase().match(/[a-z]+(?:['’][a-z]+)?/g) || []);
        for (const tok of tokens) {
          const ids = index.get(tok);
          if (!ids) continue;
          for (const wid of ids) {
            const key = `${wid}|${work.key}`;
            if ((perWork[key] = (perWork[key] || 0) + 1) > 400) continue; // enough from one book
            if (requireRe[wid] && !requireRe[wid].test(u.text)) continue;
            if (work.footnotes && /\d|\(|Note:/.test(u.text)) continue;
            const span = findForm(u.text, formsById[wid]);
            if (!span) continue;
            // a capitalised match in mid-sentence is a name (Mr Hamper, Foster), not our word
            if (span[0] > 0 && /[A-Z]/.test(u.text[span[0]]) && !/[.!?“"‘'(—…:]\s*$/.test(u.text.slice(0, span[0]))) continue;
            const cut = trimAround(u.text, span);
            if (!cut) continue;
            const lemma = lemmaById[wid];
            const score = scorePassage(cut.text, { weight: work.w, exact: cut.text.slice(cut.span[0], cut.span[1]).toLowerCase() === lemma });
            if (!Number.isFinite(score)) continue;
            const c = { t: cut.text, a: cut.span, w: work.key, kind: work.kind, author: work.author, score: Math.round(score * 100) / 100, h: hashText(cut.text) };
            if (u.speaker) c.s = u.speaker;
            if (u.year) c.y = u.year;
            if (vol) {
              c.vt = vol.title;
              c.y = vol.year;
            }
            const list = cands[wid];
            if (!list.some((x) => x.h === c.h)) list.push(c);
            if (list.length > 160) prune(list);
          }
        }
      }
    }
  }

  // selection — works already used often are gently penalised so the passages stay varied
  const used = new Set();
  const usage = {};
  const out = {};
  const review = [];
  const group = (k) => (k === 'essay' || k === 'speech' ? 'prose' : 'lit');
  for (const w of WORDS) {
    const o = overrides[w.id] || {};
    let list = cands[w.id];
    prune(list);
    if (o.require) list = list.filter((c) => new RegExp(o.require, 'i').test(c.t));
    if (o.exclude) list = list.filter((c) => !o.exclude.includes(c.h));
    if (o.excludeWorks) list = list.filter((c) => !o.excludeWorks.includes(c.w));
    if (o.none) list = [];
    for (const c of list) c.eff = c.score - 0.08 * (usage[c.w] || 0);
    list.sort((a, b) => b.eff - a.eff);
    const picks = [];
    if (list[0]) picks.push(list[0]);
    const pickNext = (pref) => {
      const avail = list.filter((c) => !picks.includes(c) && !picks.some((p) => p.author === c.author));
      const best = avail.find(pref);
      const fallback = avail[0];
      const choice = best && (!fallback || best.eff >= fallback.eff - 4) ? best : fallback;
      if (choice) picks.push(choice);
    };
    if (picks.length) pickNext((c) => group(c.kind) !== group(picks[0].kind));
    if (picks.length === 2) pickNext((c) => !picks.some((p) => p.kind === c.kind));
    if (picks.length) {
      out[w.id] = picks.map(({ t, a, w: wk, s, y, vt }) => ({ t, a, w: wk, ...(s ? { s } : {}), ...(y ? { y } : {}), ...(vt ? { vt } : {}) }));
      picks.forEach((p) => {
        used.add(p.w);
        usage[p.w] = (usage[p.w] || 0) + 1;
      });
    }
    review.push(`== ${w.word} (${w.pos}, ${w.level}) — ${w.definition}`);
    for (const c of list.slice(0, 8)) review.push(`${picks.includes(c) ? '*' : ' '} [${c.h}] ${c.score.toFixed(1)} ${c.w}${c.s ? ` (${c.s})` : ''}: ${c.t.replace(/\n/g, ' / ')}`);
    if (!list.length) review.push('  (no passage found)');
    review.push('');
  }

  const workMeta = {};
  for (const w of works) if (used.has(w.key)) workMeta[w.key] = { title: w.title, author: w.author, year: w.year, kind: w.kind, note: w.note, gutenberg: w.ids[0] };
  const covered = WORDS.filter((w) => out[w.id]).length;
  const result = {
    _meta: {
      generated: new Date().toISOString().slice(0, 10),
      coverage: { words: WORDS.length, withPassages: covered, passages: Object.values(out).reduce((a, l) => a + l.length, 0), works: Object.keys(workMeta).length },
      source: 'Project Gutenberg (public-domain texts); passages are verbatim.',
      works: workMeta,
    },
    ...out,
  };
  console.log('Coverage', result._meta.coverage);
  console.log('Without passage:', WORDS.filter((w) => !out[w.id]).map((w) => w.word).join(', ') || 'none');
  await writeFile(OUT, JSON.stringify(result).replace(/\],"/g, '],\n"'));
  await writeFile(REVIEW, review.join('\n'));
}

/** Keep the best candidates, at most four per work, so later choices stay diverse. */
function prune(list) {
  list.sort((a, b) => b.score - a.score);
  const per = {};
  const keep = [];
  for (const c of list) {
    per[c.w] = (per[c.w] || 0) + 1;
    if (per[c.w] <= 4 && keep.length < 60) keep.push(c);
  }
  list.length = 0;
  list.push(...keep);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
