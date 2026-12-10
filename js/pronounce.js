// Pronunciation: native-speaker recordings, IPA, respelling, device-voice fallback,
// and record-and-compare (shadowing) with the microphone.
import { respell } from './phonetics.js';

let PRON = {};
let settings = () => ({ accent: 'uk', voice: '' });
let notify = (msg) => console.warn(msg);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function initPronunciation(data, getSettings, toast) {
  PRON = data || {};
  settings = getSettings;
  notify = toast;
}

export const pronOf = (id) => PRON[id] || null;
export const hasRecording = (id) => Boolean(PRON[id]?.audio && Object.keys(PRON[id].audio).length);
const ACCENT_NAME = { uk: 'British', us: 'American', other: 'Native' };
const order = () => (settings().accent === 'us' ? ['us', 'uk', 'other'] : ['uk', 'us', 'other']);

/** Preferred IPA (with its accent) for a word. */
export function mainIPA(id) {
  const ipa = PRON[id]?.ipa || {};
  const pref = settings().accent === 'us' ? 'us' : 'uk';
  for (const a of [pref, 'gen', pref === 'us' ? 'uk' : 'us', 'other']) if (ipa[a]) return { accent: a === 'gen' ? pref : a, ipa: ipa[a] };
  return null;
}

/* ---------------------------------------------------------- playback */
let current = null;

function playSrc(src, slow) {
  if (current) current.pause();
  const a = new Audio(src);
  a.preservesPitch = true;
  a.webkitPreservesPitch = true;
  a.playbackRate = slow ? 0.7 : 1;
  current = a;
  return a.play().then(() => a);
}

function pickVoice(accent) {
  if (!('speechSynthesis' in window)) return null;
  const voices = speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('en'));
  const want = accent === 'us' ? /en[-_]US/i : /en[-_]GB/i;
  const good = (v) => /premium|enhanced|neural|natural|siri/i.test(v.name);
  return (
    voices.find((v) => v.name === settings().voice) ||
    voices.find((v) => want.test(v.lang) && good(v)) ||
    voices.find((v) => want.test(v.lang)) ||
    voices.find(good) ||
    voices[0] ||
    null
  );
}

/** Read text aloud with the device's English voice. */
export function speakText(text, { slow = false, accent = settings().accent } = {}) {
  if (!('speechSynthesis' in window)) {
    notify('Speech is not available in this browser.');
    return;
  }
  if (current) current.pause();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice(accent);
  if (v) {
    u.voice = v;
    u.lang = v.lang;
  } else u.lang = accent === 'us' ? 'en-US' : 'en-GB';
  u.rate = slow ? 0.6 : 0.95;
  speechSynthesis.speak(u);
}

/** Play the native recording (preferred accent first), or fall back to the device voice. */
export function playWord(w, { accent = null, slow = false } = {}) {
  const audio = PRON[w.id]?.audio || {};
  const list = accent ? [accent, ...order()] : order();
  const rec = list.map((a) => audio[a]).find(Boolean);
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  if (rec) return playSrc(rec.src, slow).catch(() => speakText(w.word, { slow, accent: accent || settings().accent }));
  speakText(w.word, { slow, accent: accent || settings().accent });
  return Promise.resolve(null);
}

/* ---------------------------------------------------------- markup */
const SPEAKER = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>`;
const MIC = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>`;

/** Round play button next to a headword. */
export function sayBtn(w) {
  return `<button class="speak" type="button" data-say="${esc(w.id)}" aria-label="Pronounce ${esc(w.word)}" title="Pronounce">${SPEAKER}</button>`;
}

/** One line under the headword: IPA of the preferred accent and the respelling. */
export function pronLine(w) {
  const m = mainIPA(w.id);
  if (!m) return '';
  return `<p class="pron-line"><span class="ipa">${esc(m.ipa)}</span><span class="say-it">${esc(respell(m.ipa, { rhotic: m.accent !== 'uk' }))}</span></p>`;
}

/** Full pronunciation panel: both accents, slow playback, respelling, recording credits, shadowing. */
export function pronPanel(w) {
  const p = PRON[w.id];
  const ipa = p?.ipa || {};
  const audio = p?.audio || {};
  const accents = ['uk', 'us'].filter((a) => ipa[a] || audio[a] || (ipa.gen && !audio.other));
  if (settings().accent === 'us') accents.reverse();
  if (!accents.length && (ipa.other || audio.other)) accents.push('other');
  const main = mainIPA(w.id);
  const rows = accents
    .map(
      (a) => `<div class="pron-row">
        <button class="pron-play" type="button" data-say="${esc(w.id)}" data-accent="${a}" ${audio[a] ? '' : 'data-device="1"'}>${SPEAKER}<span>${ACCENT_NAME[a]}</span></button>
        <span class="ipa">${esc(ipa[a] || ipa.gen || '')}</span>
        ${audio[a] ? '' : '<span class="muted small">device voice</span>'}
      </div>`,
    )
    .join('');
  const credits = Object.entries(audio)
    .map(([a, r]) => `<a href="${esc(r.page)}" target="_blank" rel="noopener">${ACCENT_NAME[a]} recording: ${esc(r.speaker)}, ${esc(r.license)}</a>`)
    .join('; ');
  const canRecord = typeof window !== 'undefined' && 'MediaRecorder' in window && navigator.mediaDevices?.getUserMedia;
  return `<div class="pron" data-pron="${esc(w.id)}">
    ${rows || `<div class="pron-row"><button class="pron-play" type="button" data-say="${esc(w.id)}" data-device="1">${SPEAKER}<span>Listen</span></button><span class="muted small">device voice — no native recording available yet</span></div>`}
    ${main ? `<p class="pron-respell">Say it: <b>${esc(respell(main.ipa, { rhotic: main.accent !== 'uk' }))}</b> <span class="muted small">— capitals mark the stressed syllable. <a href="#/sounds">How to read IPA</a></span></p>` : ''}
    <div class="pron-tools">
      <button class="btn quiet small" type="button" data-say="${esc(w.id)}" data-slow="1">Play slowly</button>
      ${canRecord ? `<button class="btn quiet small" type="button" data-record="${esc(w.id)}">${MIC} Record yourself</button>` : ''}
      <span class="rec-result" aria-live="polite"></span>
    </div>
    <p class="credit">${credits ? `${credits}. Via Wikimedia Commons. ` : ''}${main ? (p.ipaSource === 'lexis' ? 'IPA added by Lexis.' : 'IPA from Wiktionary.') : ''}</p>
  </div>`;
}

/* ---------------------------------------------------------- record and compare */
let rec = null;

export async function toggleRecording(btn, w) {
  const box = btn.closest('.pron')?.querySelector('.rec-result');
  if (rec?.mr?.state === 'recording') {
    rec.mr.stop();
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    notify('Lexis needs microphone access to record you. You can allow it in your browser or iPhone settings.');
    return;
  }
  const chunks = [];
  const mr = new MediaRecorder(stream);
  rec = { mr, stream };
  mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  mr.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    clearTimeout(rec?.timer);
    btn.classList.remove('recording');
    btn.lastChild.textContent = ' Record again';
    const url = URL.createObjectURL(new Blob(chunks, { type: mr.mimeType || 'audio/mp4' }));
    if (box) {
      box.innerHTML = `<button class="btn quiet small" type="button" data-play-own>Play yours</button><button class="btn quiet small" type="button" data-compare>Native, then yours</button>`;
      const own = () => {
        if (current) current.pause();
        current = new Audio(url);
        return current.play();
      };
      box.querySelector('[data-play-own]').onclick = own;
      box.querySelector('[data-compare]').onclick = () =>
        playWord(w).then((a) => (a ? (a.onended = () => own()) : setTimeout(own, 1400)));
    }
  };
  mr.start();
  btn.classList.add('recording');
  btn.lastChild.textContent = ' Stop';
  if (box) box.textContent = 'Recording… say the word, then tap Stop.';
  rec.timer = setTimeout(() => mr.state === 'recording' && mr.stop(), 5000);
}
