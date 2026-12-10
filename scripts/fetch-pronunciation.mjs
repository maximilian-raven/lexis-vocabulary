// Builds data/pronunciation.json and audio/{uk,us}/<id>.mp3 from Wiktionary and Wikimedia Commons.
// Runs in GitHub Actions (needs network and ffmpeg). Incremental: existing entries are kept
// unless FORCE=1. Every recording keeps its speaker and licence for attribution.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WORDS } from '../data/index.js';
import { extractPronunciation } from './lib/wiktionary.js';

const run = promisify(execFile);
const UA = 'LexisVocabularyBot/1.0 (https://github.com/maximilian-raven/lexis-vocabulary; educational, non-commercial)';
const OUT = 'data/pronunciation.json';
let FORCE = process.env.FORCE === '1';
const PARSER_VERSION = 3; // bump to re-fetch everything after parser changes
const OVERRIDES = existsSync('scripts/pronunciation-overrides.json') ? JSON.parse(await readFile('scripts/pronunciation-overrides.json', 'utf8')) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET JSON politely: backs off on 429/5xx (honouring Retry-After); returns null if it keeps failing. */
async function getJSON(url, tries = 8) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (res.status === 429 || res.status >= 500) {
        const wait = Number(res.headers.get('retry-after')) * 1000 || Math.min(60000, 2000 * 2 ** i);
        console.warn(`  HTTP ${res.status}, waiting ${Math.round(wait / 1000)} s`);
        await sleep(wait);
        continue;
      }
      if (!res.ok) return null;
      return await res.json();
    } catch (err) {
      await sleep(Math.min(60000, 2000 * 2 ** i));
    }
  }
  console.warn(`  giving up on ${url.slice(0, 120)}`);
  return null;
}

async function getBuffer(url) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (res.status !== 429 && res.status < 500) throw new Error(`HTTP ${res.status} for ${url}`);
    await sleep(2000 * (i + 1));
  }
  throw new Error(`Failed ${url}`);
}

const stripHtml = (s) =>
  String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

async function commonsInfo(files) {
  const out = {};
  for (let i = 0; i < files.length; i += 40) {
    const batch = files.slice(i, i + 40);
    const titles = batch.map((f) => `File:${f}`).join('|');
    const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url|extmetadata|size|mime&titles=${encodeURIComponent(titles)}`;
    const data = await getJSON(url);
    const norm = Object.fromEntries((data?.query?.normalized || []).map((n) => [n.to, n.from]));
    for (const p of data?.query?.pages || []) {
      const ii = p.imageinfo?.[0];
      if (!ii) continue;
      const from = (norm[p.title] || p.title).replace(/^File:/, '');
      const md = ii.extmetadata || {};
      out[from] = {
        url: ii.url,
        page: ii.descriptionurl,
        speaker: stripHtml(md.Artist?.value) || 'Unknown speaker',
        license: stripHtml(md.LicenseShortName?.value) || 'see source',
        licenseUrl: md.LicenseUrl?.value || '',
      };
    }
    await sleep(300);
  }
  return out;
}

async function duration(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return Number(stdout.trim());
}

/** Trim silence, normalise loudness, mono MP3 — consistent, clear playback on every device. */
async function convert(input, output) {
  const filter = [
    'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.06',
    'areverse',
    'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.12',
    'areverse',
    'highpass=f=70',
    'loudnorm=I=-16:TP=-1.5:LRA=11',
  ].join(',');
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', input, '-af', filter, '-ac', '1', '-ar', '44100', '-codec:a', 'libmp3lame', '-b:a', '80k', output]);
}

async function main() {
  const existing = existsSync(OUT) ? JSON.parse(await readFile(OUT, 'utf8')) : {};
  if (existing._meta?.parserVersion !== PARSER_VERSION) FORCE = true;
  const result = FORCE ? {} : { ...existing };
  delete result._meta;
  const todo = WORDS.filter((w) => FORCE || !result[w.id]);
  console.log(`Pronunciation: ${todo.length} of ${WORDS.length} words to fetch`);
  const tmp = join(tmpdir(), 'lexis-audio');
  await mkdir(tmp, { recursive: true });
  await mkdir('audio/uk', { recursive: true });
  await mkdir('audio/us', { recursive: true });
  await mkdir('audio/other', { recursive: true });

  // 1. Wiktionary wikitext → IPA + candidate recordings
  const parsed = {};
  const debug = (process.env.DEBUG_WORDS || 'attribute,advocate,zeitgeist,yield,sanguine').split(',');
  for (const w of todo) {
    const o = OVERRIDES[w.id] || {};
    const page = o.lookup || w.word;
    const url = `https://en.wiktionary.org/w/api.php?action=parse&format=json&formatversion=2&prop=wikitext&redirects=1&page=${encodeURIComponent(page)}`;
    const data = await getJSON(url);
    if (!data) continue; // keep any earlier entry for this word
    const text = data?.parse?.wikitext || '';
    const p = extractPronunciation(text, page, w.pos);
    if (o.ipa) {
      p.ipa = { ...o.ipa };
      p.ipaSource = 'lexis';
    }
    if (o.audioPos) for (const a of Object.keys(p.audio)) p.audio[a] = p.audio[a].filter((f) => f.pos === o.audioPos);
    parsed[w.id] = p;
    if (debug.includes(w.id)) {
      const lines = text.split('\n').filter((l) => /IPA\||audio\||^=+.*=+$/.test(l)).slice(0, 30);
      console.log(`--- ${w.id}\n${lines.join('\n')}\n=> ${JSON.stringify(p.ipa)} ${JSON.stringify(p.audio)}`);
    }
    await sleep(400);
  }

  // 2. Commons metadata for every candidate file
  const files = [...new Set(Object.values(parsed).flatMap((p) => [...p.audio.uk, ...p.audio.us, ...p.audio.other].map((a) => a.file)))];
  const info = await commonsInfo(files);

  // 3. Download, convert and check each accent's best recording
  for (const w of todo) {
    const p = parsed[w.id];
    if (!p) continue;
    const entry = { ipa: p.ipa, audio: {}, source: `https://en.wiktionary.org/wiki/${encodeURIComponent(w.word)}` };
    for (const accent of ['uk', 'us', 'other']) {
      // other native accents (e.g. Australian, Canadian) only when neither UK nor US exists
      if (accent === 'other' && (entry.audio.uk || entry.audio.us)) break;
      for (const c of p.audio[accent]) {
        const meta = info[c.file];
        if (!meta?.url) continue;
        const raw = join(tmp, `${w.id}-${accent}-raw`);
        const out = `audio/${accent}/${w.id}.mp3`;
        try {
          await writeFile(raw, await getBuffer(meta.url));
          await convert(raw, out);
          const d = await duration(out);
          if (!(d >= 0.25 && d <= 3.5)) {
            await rm(out, { force: true });
            continue; // probably a sentence or a broken file
          }
          entry.audio[accent] = { src: out, file: c.file, speaker: meta.speaker, license: meta.license, licenseUrl: meta.licenseUrl, page: meta.page, seconds: Math.round(d * 100) / 100 };
          break;
        } catch (err) {
          console.warn(`  ${w.word} ${accent}: ${err.message}`);
        } finally {
          await rm(raw, { force: true });
        }
        await sleep(200);
      }
    }
    if (p.posSpecific) entry.posSpecific = true;
    if (p.ipaSource) entry.ipaSource = p.ipaSource;
    result[w.id] = entry;
  }

  const ids = WORDS.map((w) => w.id);
  const stats = {
    words: ids.length,
    ipaUK: ids.filter((id) => result[id]?.ipa?.uk).length,
    ipaUS: ids.filter((id) => result[id]?.ipa?.us).length,
    ipaGeneralOnly: ids.filter((id) => !result[id]?.ipa?.uk && !result[id]?.ipa?.us && result[id]?.ipa?.gen).length,
    ipaAny: ids.filter((id) => Object.keys(result[id]?.ipa || {}).length).length,
    audioUK: ids.filter((id) => result[id]?.audio?.uk).length,
    audioUS: ids.filter((id) => result[id]?.audio?.us).length,
    audioAny: ids.filter((id) => Object.keys(result[id]?.audio || {}).length).length,
  };
  console.log('Coverage', stats);
  console.log('No IPA:', ids.filter((id) => !Object.keys(result[id]?.ipa || {}).length).join(', ') || 'none');
  console.log('No recording:', ids.filter((id) => !Object.keys(result[id]?.audio || {}).length).join(', ') || 'none');
  const ordered = { _meta: { generated: new Date().toISOString().slice(0, 10), parserVersion: PARSER_VERSION, coverage: stats, sources: ['Wiktionary (CC BY-SA 4.0)', 'Wikimedia Commons recordings (licences per file)'] } };
  for (const id of ids) if (result[id]) ordered[id] = result[id];
  await writeFile(OUT, JSON.stringify(ordered, null, 0).replace(/},"/g, '},\n"'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
