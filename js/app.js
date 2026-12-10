import { WORDS, LEVELS, slug, POS } from '../data/index.js';
import * as store from './store.js';
import {
  buildQueue, Session, chooseMode, choiceOptions, recordMeet, recordReview, recordKnownCheck,
  setCardState, newCandidates, dayKey, introducedOn, ACTIVE,
} from './session.js';
import { previewIntervals, formatInterval, currentR, newCard, DAY } from './fsrs.js';
import { gradeTyped, suggestRating, parseExample, hintFor } from './grading.js';
import * as S from './stats.js';
import { columns, lines, heatmap } from './charts.js';
import { initPronunciation, playWord, speakText, sayBtn, pronLine, pronPanel, toggleRecording, hasRecording } from './pronounce.js';
import { initLiterature, literatureHTML } from './literature.js';

/* ------------------------------------------------------------------ state */
let state = store.load();
let byId = new Map();
const allWords = () => [...WORDS, ...state.custom];
const reindex = () => (byId = new Map(allWords().map((w) => [w.id, w])));
reindex();

const $main = document.getElementById('main');
let keyHandler = null;
let session = null;
let afterRender = null;

function persist() {
  if (!store.save(state)) toast('Progress could not be saved: browser storage is full. Export a backup in Settings.');
  updateSidebar();
}

/* ---------------------------------------------------------------- helpers */
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const fmtDate = (t, opts = { day: 'numeric', month: 'short' }) => new Date(t).toLocaleDateString('en-GB', opts);
const dayLabel = (key) => fmtDate(new Date(`${key}T12:00:00`).getTime());

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ------------------------------------------------------- app & platform */
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
let installPrompt = null; // Chrome/Android install event
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
});
const SHARE_ICON = `<svg class="ni" viewBox="0 0 24 24" aria-label="Share"><path d="M12 15V3.5M8 7l4-4 4 4"/><path d="M8 10.5H6v10h12v-10h-2"/></svg>`;
function hintDismissed() {
  try {
    return localStorage.getItem('lexis.installHint') === 'dismissed';
  } catch {
    return false;
  }
}

function exampleHTML(sentence) {
  const p = parseExample(sentence);
  return p.target ? `${esc(p.before)}<mark>${esc(p.target)}</mark>${esc(p.after)}` : esc(p.plain);
}

const speak = (text, opts) => speakText(text, opts);
const LISTEN_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>`;

function applyTheme() {
  const t = state.settings.theme;
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

function updateSidebar() {
  const st = S.streak(state.log);
  document.getElementById('sidebar-streak').textContent = st.current
    ? `${plural(st.current, 'day')} in a row${st.doneToday ? '' : ' — study today to keep it'}`
    : 'Study today to start a streak';
}

function levelTag(level) {
  return `<span class="lv ${esc(level)}">${esc(level)}</span>`;
}

function entryHTML(w, { compact = false, pron = true } = {}) {
  const ex = compact ? w.examples.slice(0, 1) : w.examples;
  return `<div class="entry">
    <p class="definition">${esc(w.definition)}</p>
    ${pron ? `<h4>Pronunciation</h4>${pronPanel(w)}` : ''}
    ${ex.length ? `<h4>In context</h4><ul>${ex.map((e) => `<li>${exampleHTML(e)}</li>`).join('')}</ul>` : ''}
    ${w.collocations.length ? `<h4>Common collocations</h4><ul class="chips">${w.collocations.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    ${!compact && w.synonyms.length ? `<h4>Similar words</h4><p class="muted" style="margin:0">${w.synonyms.map(esc).join(', ')}</p>` : ''}
  </div>`;
}

/** Literature beside the card on wide screens; inline (returned) on narrow ones. */
function literature(w) {
  const html = literatureHTML(w);
  const aside = document.getElementById('lit-aside');
  if (aside) aside.innerHTML = html;
  return `<div class="lit-inline">${html}</div>`;
}

function stackHTML(counts, total) {
  const parts = ['known', 'mastered', 'familiar', 'learning', 'unseen'];
  return `<div class="stack" role="img" aria-label="${parts.map((p) => `${S.STATUS_LABEL[p]} ${counts[p] || 0}`).join(', ')}">
    ${parts.map((p) => (counts[p] ? `<span class="${p}" style="flex:${counts[p]}" data-tip="${S.STATUS_LABEL[p]}: ${counts[p]} of ${total}"></span>` : '')).join('')}
  </div>`;
}

const LEGEND = `<ul class="legend">
  <li><i style="background:var(--st-known)"></i>Already known</li>
  <li><i style="background:var(--st-mastered)"></i>Mastered (memory ≥ 21 days)</li>
  <li><i style="background:var(--st-familiar)"></i>Familiar (7–21 days)</li>
  <li><i style="background:var(--st-learning)"></i>Learning (&lt; 7 days)</li>
  <li><i style="background:var(--st-unseen);outline:1px solid var(--rule-strong)"></i>Not started</li>
</ul>`;

/* ----------------------------------------------------------------- router */
const routes = {
  '': viewToday,
  study: viewStudy,
  sort: viewSort,
  words: viewWords,
  word: viewWord,
  add: viewAdd,
  stats: viewStats,
  method: viewMethod,
  sounds: viewSounds,
  settings: viewSettings,
};

function route() {
  const [name = '', arg] = location.hash.replace(/^#\/?/, '').split('/');
  const view = routes[name] || viewToday;
  keyHandler = null;
  afterRender = null;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const active = a.dataset.nav === (name === '' || name === 'study' || name === 'sort' ? 'today' : name === 'word' || name === 'add' ? 'words' : name === 'sounds' ? 'method' : name);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.body.classList.toggle('focus', name === 'study' || name === 'sort');
  view(arg ? decodeURIComponent(arg) : undefined);
  if (afterRender) afterRender();
  window.scrollTo(0, 0);
}

function render(html) {
  $main.innerHTML = html;
}

/* ------------------------------------------------------------------ Today */
function viewToday() {
  const now = Date.now();
  const words = allWords();
  const queue = buildQueue(state, words, now);
  const reviews = queue.filter((q) => q.type === 'test').length;
  const fresh = queue.filter((q) => q.type === 'meet').length;
  const minutes = Math.max(1, Math.round((reviews * 12 + fresh * 45) / 60));
  const today = S.todaySummary(state.log, now);
  const st = S.streak(state.log, now);
  const breakdown = S.levelBreakdown(words.filter((w) => w.level !== 'Custom'), state.cards);
  const unseenLeft = newCandidates(state, words).length;
  const next = Object.values(state.cards)
    .filter((c) => ACTIVE.has(c.state))
    .sort((a, b) => a.due - b.due)[0];
  const dateStr = new Date(now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  const empty = !queue.length;
  const showInstall = isIOS && !isStandalone() && !hintDismissed();
  render(`<section class="page">
    ${
      showInstall
        ? `<aside class="install-hint">
            <p><strong>Use Lexis as an app on your iPhone.</strong> Tap ${SHARE_ICON} <em>Share</em> in Safari, then <em>Add to Home Screen</em>. It opens full screen and works offline.</p>
            <p class="small muted">Safari and the installed app keep progress separately, so install before you start — or move your progress with Export and Import in Settings.</p>
            <button class="btn quiet" data-act="dismiss-install">Not now</button>
          </aside>`
        : ''
    }
    <div class="today-head"><h1>${esc(dateStr)}</h1></div>
    <p class="lede">${
      empty
        ? today.reviews || today.meets
          ? 'Today’s work is done. Your memory consolidates between sessions, so this is a good place to stop.'
          : 'Nothing is due right now.'
        : `You have ${plural(reviews, 'review')} and ${plural(fresh, 'new word')} waiting — about ${minutes} min.`
    }</p>

    <div class="plan">
      ${
        empty
          ? `<p style="margin:0 0 18px">${next ? `Next review: ${esc(fmtDate(next.due, { weekday: 'long', day: 'numeric', month: 'short' }))}.` : 'Start with some new words.'}
             ${unseenLeft ? '' : ' You have started every word in your selected levels.'}</p>
             <div class="actions">${unseenLeft ? `<button class="btn primary big" data-act="extra">Learn 5 more words <kbd>Enter</kbd></button>` : ''}
             <a class="btn" href="#/stats">See statistics</a></div>`
          : `<div class="plan-counts">
               <div class="count"><span class="n">${reviews}</span><span class="l">reviews due</span></div>
               <div class="count"><span class="n">${fresh}</span><span class="l">new words</span></div>
               <div class="count"><span class="n">${minutes}</span><span class="l">minutes, roughly</span></div>
             </div>
             <div class="actions"><button class="btn primary big" data-act="start">Start session <kbd>Enter</kbd></button></div>`
      }
      <div class="today-meta">
        <span>Streak <strong>${plural(st.current, 'day')}</strong></span>
        <span>Today <strong>${today.reviews}</strong> reviews, <strong>${today.meets}</strong> new</span>
        <span>Accuracy today <strong>${today.reviews ? S.pct(today.correct / today.reviews) : '—'}</strong></span>
        <span>Time <strong>${S.formatDuration(today.ms)}</strong></span>
      </div>
    </div>
    <p class="small muted">Already know many words at this level? <a href="#/sort">Sort out the ones you know</a> so you only study what is new to you.</p>

    <h2>Your progress</h2>
    <div class="levels-mini">
      ${LEVELS.filter((l) => breakdown[l])
        .map((l) => {
          const b = breakdown[l];
          const done = b.mastered + b.known;
          return `<div class="level-row">${levelTag(l)}${stackHTML(b, b.total)}<span class="num">${done} / ${b.total} mastered</span></div>`;
        })
        .join('')}
    </div>
    ${LEGEND}
  </section>`);

  $main.querySelector('[data-act="dismiss-install"]')?.addEventListener('click', () => {
    try {
      localStorage.setItem('lexis.installHint', 'dismissed');
    } catch {}
    $main.querySelector('.install-hint')?.remove();
  });
  const start = (extra = 0) => startSession(extra);
  $main.querySelector('[data-act="start"]')?.addEventListener('click', () => start());
  $main.querySelector('[data-act="extra"]')?.addEventListener('click', () => start(5));
  keyHandler = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!empty) start();
      else if (unseenLeft) start(5);
    }
  };
}

function startSession(extraNew = 0) {
  const s = extraNew
    ? { ...state, settings: { ...state.settings, newPerDay: introducedOn(state, dayKey(Date.now())) + extraNew } }
    : state;
  const queue = buildQueue(s, allWords(), Date.now());
  if (!queue.length) return toast('Nothing to study right now.');
  session = new Session(queue);
  location.hash = '#/study';
}

/* ------------------------------------------------------------------ Study */
let itemStart = 0;

function viewStudy() {
  if (!session) {
    location.hash = '#/';
    return;
  }
  if (session.done) return renderSummary();
  const item = session.current;
  const w = byId.get(item.id);
  if (!w) {
    session.advance();
    return viewStudy();
  }
  itemStart = performance.now();
  const pct = Math.round((session.pos / session.total) * 100);
  const top = `<div class="study-top">
      <a class="btn quiet" href="#/" data-act="end">End session</a>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${session.total}" aria-valuenow="${session.pos}"><span style="width:${pct}%"></span></div>
      <span class="progress-label">${session.pos + 1} / ${session.total}</span>
    </div>`;
  if (item.type === 'meet') return renderMeet(top, w);
  const card = state.cards[w.id];
  const mode = item.mode || chooseMode(card, state.settings.exerciseMix, Math.random, w);
  item.mode = mode;
  if (mode === 'choice') return renderChoice(top, w, item);
  if (mode === 'listen') return renderCloze(top, w, item, true);
  if (mode === 'cloze') return renderCloze(top, w, item);
  return renderRecall(top, w, item);
}

function elapsedMs() {
  return Math.round(performance.now() - itemStart);
}

function nextItem() {
  session.advance();
  persist();
  route();
}

function ratingRow(w, suggested = null) {
  const card = state.cards[w.id] || newCard(w.id);
  const ivl = previewIntervals(card, Date.now(), { retention: state.settings.retention });
  const names = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };
  return `<div class="rate" role="group" aria-label="How well did you remember?">
    ${[1, 2, 3, 4]
      .map(
        (g) => `<button type="button" data-g="${g}" class="${g === suggested ? 'suggested' : ''}">
          ${names[g]}<small>${g === 1 ? 'soon' : formatInterval(ivl[g])}</small></button>`,
      )
      .join('')}
  </div>
  <p class="keys-hint">Keys 1–4 rate${suggested ? ', Enter accepts the highlighted rating' : ''}. The interval is when the word comes back.</p>`;
}

function bindRating(w, mode, suggested) {
  let committed = false;
  const commit = (g) => {
    if (committed) return;
    committed = true;
    const ms = elapsedMs();
    recordReview(state, w.id, g, mode, Date.now(), ms);
    session.results.push({ id: w.id, g, mode });
    if (g === 1) session.requeueFailed(w.id, mode);
    if (state.settings.autoSpeak && g === 1) playWord(w);
    nextItem();
  };
  $main.querySelectorAll('.rate button').forEach((b) => b.addEventListener('click', () => commit(Number(b.dataset.g))));
  return (e) => {
    if (['1', '2', '3', '4'].includes(e.key) && !isTyping(e)) {
      e.preventDefault();
      commit(Number(e.key));
    } else if (e.key === 'Enter' && suggested) {
      e.preventDefault();
      commit(suggested);
    }
  };
}

function isTyping(e) {
  return e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
}

function optionsHTML(opts) {
  return `<ol class="options">${opts
    .map((o, i) => `<li><button type="button" class="option" data-i="${i}"><span class="k">${i + 1}</span><span>${esc(o.text)}</span></button></li>`)
    .join('')}</ol>`;
}

function markOptions(opts, picked) {
  if (document.activeElement?.classList.contains('option')) document.activeElement.blur();
  $main.querySelectorAll('.option').forEach((b, i) => {
    b.disabled = true;
    if (opts[i].correct) b.classList.add('correct');
    else if (i === picked) b.classList.add('wrong');
  });
}

function bindOptions(onPick) {
  let done = false;
  const pick = (i) => {
    if (done) return;
    done = true;
    onPick(i);
  };
  $main.querySelectorAll('.option').forEach((b) => b.addEventListener('click', () => pick(Number(b.dataset.i))));
  return (e) => {
    const n = Number(e.key);
    if (!done && n >= 1 && n <= 4 && !isTyping(e)) {
      e.preventDefault();
      pick(n - 1);
      return true;
    }
    return false;
  };
}

/* New word: infer the meaning from context first, then study the entry. */
function renderMeet(top, w) {
  const ex = w.examples[0];
  const opts = choiceOptions(w, allWords());
  render(`<section class="page study">${top}
    <div class="study-grid"><article class="card">
      <div class="card-meta"><span>New word</span>${levelTag(w.level)}</div>
      <div class="headword-row"><h1 class="headword">${esc(w.word)}</h1>${sayBtn(w)}</div>
      <div class="pos">${esc(w.pos)}</div>${pronLine(w)}
      ${ex ? `<p class="sentence">${exampleHTML(ex)}</p>` : ''}
      <p class="prompt">${ex ? 'From the context, what does it most likely mean? Guess if you are unsure.' : 'What do you think it means? Guess if you are unsure.'}</p>
      ${optionsHTML(opts)}
      <div id="after"></div>
    </article><aside class="lit-aside" id="lit-aside" aria-label="In literature and history"><p class="lit-wait">Passages from literature and history appear here after you answer.</p></aside></div></section>`);
  if (state.settings.autoSpeak) playWord(w);
  const optKeys = bindOptions((i) => {
    markOptions(opts, i);
    const right = opts[i].correct;
    document.getElementById('after').innerHTML = `
      <p class="verdict ${right ? 'good' : 'close'}">${right ? 'Well inferred.' : 'Not quite — guessing first still helps you remember the answer.'}</p>
      ${entryHTML(w)}
      ${literature(w)}
      ${
        state.settings.askForSentence
          ? `<div class="field own-sentence"><label for="own">Use it in a sentence of your own <span class="hint">(optional — producing the word yourself deepens memory)</span></label>
             <textarea id="own" rows="2" placeholder="Write about your own life, work or opinions… (Shift+Enter for a new line)"></textarea></div>`
          : ''
      }
      <div class="actions reveal-row"><button class="btn primary" data-act="continue">Continue <kbd>Enter</kbd></button></div>
      <p class="keys-hint">You will be asked about this word again in a few minutes.</p>`;
    let continued = false;
    const cont = () => {
      if (continued) return;
      continued = true;
      const own = document.getElementById('own')?.value.trim();
      if (own) (state.sentences[w.id] ||= []).push(own);
      recordMeet(state, w.id, Date.now(), elapsedMs());
      session.met.push(w.id);
      session.insertLater({ type: 'test', id: w.id }, 4);
      nextItem();
    };
    $main.querySelector('[data-act="continue"]').addEventListener('click', cont);
    $main.querySelector('[data-act="continue"]').focus({ preventScroll: true });
    keyHandler = (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        cont();
      }
    };
  });
  keyHandler = (e) => optKeys(e);
}

/* Recognition: pick the right definition. */
function renderChoice(top, w, item) {
  const opts = choiceOptions(w, allWords());
  render(`<section class="page study">${top}
    <div class="study-grid"><article class="card">
      <div class="card-meta"><span>${item.retry ? 'Once more' : 'Recognise the meaning'}</span>${levelTag(w.level)}</div>
      <div class="headword-row"><h1 class="headword">${esc(w.word)}</h1>${sayBtn(w)}</div>
      <div class="pos">${esc(w.pos)}</div>${pronLine(w)}
      ${optionsHTML(opts)}
      <div id="after"></div>
    </article><aside class="lit-aside" id="lit-aside" aria-label="In literature and history"><p class="lit-wait">Passages from literature and history appear here after you answer.</p></aside></div></section>`);
  const optKeys = bindOptions((i) => {
    markOptions(opts, i);
    const right = opts[i].correct;
    const suggested = right ? 3 : 1;
    document.getElementById('after').innerHTML = `
      <p class="verdict ${right ? 'good' : 'bad'}">${right ? 'Correct.' : 'Not this time.'}</p>
      ${entryHTML(w, { compact: true })}
      ${literature(w)}
      ${ratingRow(w, suggested)}`;
    keyHandler = bindRating(w, 'choice', suggested);
  });
  keyHandler = (e) => optKeys(e);
}

/* Meaning recall: retrieve the meaning, then reveal and rate honestly. */
function renderRecall(top, w, item) {
  render(`<section class="page study">${top}
    <div class="study-grid"><article class="card">
      <div class="card-meta"><span>${item.retry ? 'Once more' : 'Recall the meaning'}</span>${levelTag(w.level)}</div>
      <div class="headword-row"><h1 class="headword">${esc(w.word)}</h1>${sayBtn(w)}</div>
      <div class="pos">${esc(w.pos)}</div>${pronLine(w)}
      <p class="prompt" style="margin-top:20px">Say or think of the meaning — and an example — before you reveal it.</p>
      <div class="actions reveal-row" id="reveal"><button class="btn primary" data-act="reveal">Show answer <kbd>Space</kbd></button></div>
      <div id="after"></div>
    </article><aside class="lit-aside" id="lit-aside" aria-label="In literature and history"><p class="lit-wait">Passages from literature and history appear here after you answer.</p></aside></div></section>`);
  if (state.settings.autoSpeak) playWord(w);
  const reveal = () => {
    document.getElementById('reveal').remove();
    document.getElementById('after').innerHTML = `${entryHTML(w)}${literature(w)}${ratingRow(w)}`;
    keyHandler = bindRating(w, 'recall', null);
  };
  $main.querySelector('[data-act="reveal"]').addEventListener('click', reveal);
  keyHandler = (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      reveal();
    }
  };
}

/* Productive recall: type the word that fits definition and sentence. */
/* Typed recall: from definition + gapped sentence, or (listen) from the spoken word alone. */
function renderCloze(top, w, item, listen = false) {
  const withGap = w.examples.filter((e) => parseExample(e).target);
  const ex = withGap.length ? withGap[Math.floor(Math.random() * withGap.length)] : null;
  const p = ex && !listen ? parseExample(ex) : { target: w.word };
  const form = p.target;
  const mode = listen ? 'listen' : 'cloze';
  render(`<section class="page study">${top}
    <div class="study-grid"><article class="card">
      <div class="card-meta"><span>${item.retry ? 'Once more' : listen ? 'Hear and spell' : 'Produce the word'}</span>${levelTag(w.level)}</div>
      ${
        listen
          ? `<p class="prompt">Listen, then type the word you hear</p>
             <div class="listen-row"><button class="listen-big" type="button" data-say="${esc(w.id)}" aria-label="Play the word">${LISTEN_ICON}<span>Play</span></button>
             <button class="btn quiet" type="button" data-say="${esc(w.id)}" data-slow="1">Slowly</button></div>`
          : `<p class="prompt">Type the missing word</p>
             <p class="definition" style="margin-top:0"><span class="pos">${esc(w.pos)}</span> — ${esc(w.definition)}</p>
             ${ex ? `<p class="sentence">${esc(p.before)}<span class="gap" aria-label="missing word"></span>${esc(p.after)}</p>` : ''}`
      }
      <form class="answer-box" autocomplete="off">
        <label class="visually-hidden" for="answer">Your answer</label>
        <input id="answer" type="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Type the word…" />
        <button class="btn primary" type="submit">Check</button>
        <button class="btn quiet" type="button" data-act="hint">First letter</button>
      </form>
      <div id="after"></div>
    </article><aside class="lit-aside" id="lit-aside" aria-label="In literature and history"><p class="lit-wait">Passages from literature and history appear here after you answer.</p></aside></div></section>`);
  const input = document.getElementById('answer');
  let hintUsed = false;
  let checked = false;
  afterRender = () => input.focus({ preventScroll: true });
  if (listen) playWord(w);
  $main.querySelector('[data-act="hint"]').addEventListener('click', () => {
    hintUsed = true;
    input.placeholder = hintFor(form);
    input.focus();
  });
  $main.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (checked) return;
    checked = true;
    const res = gradeTyped(input.value, form, w.word);
    const suggested = suggestRating(res.verdict, { hintUsed });
    input.classList.add(res.verdict);
    input.readOnly = true;
    $main.querySelectorAll('.answer-box button').forEach((b) => (b.disabled = true));
    const label = { correct: 'Correct.', close: 'Nearly.', wrong: input.value.trim() ? 'Not quite.' : 'Here it is.' }[res.verdict];
    const cls = { correct: 'good', close: 'close', wrong: 'bad' }[res.verdict];
    document.getElementById('after').innerHTML = `
      <p class="verdict ${cls}">${label} <span class="note">${res.note ? esc(res.note) : ''}</span></p>
      <div class="headword-row" style="margin-top:14px"><h2 class="headword" style="font-size:40px;margin:0">${esc(w.word)}</h2>${sayBtn(w)}</div>
      ${pronLine(w)}
      ${ex ? `<p class="sentence">${exampleHTML(ex)}</p>` : ''}
      ${entryHTML(w, { compact: true })}
      ${literature(w)}
      ${ratingRow(w, suggested)}`;
    if (state.settings.autoSpeak) playWord(w);
    input.blur();
    if (window.innerWidth <= 600) document.getElementById('after').scrollIntoView({ block: 'start', behavior: 'smooth' });
    keyHandler = bindRating(w, mode, suggested);
  });
  keyHandler = null; // the form handles Enter
}

function renderSummary() {
  const res = session.results;
  const first = new Map();
  for (const r of res) if (!first.has(r.id)) first.set(r.id, r.g);
  const n = first.size;
  const ok = [...first.values()].filter((g) => g > 1).length;
  const ms = Date.now() - session.startedAt;
  const missed = [...new Set(res.filter((r) => r.g === 1).map((r) => r.id))].map((id) => byId.get(id)).filter(Boolean);
  const st = S.streak(state.log);
  render(`<section class="page">
    <h1>Session complete</h1>
    <p class="lede">${st.current > 1 ? `That makes ${plural(st.current, 'day')} in a row.` : 'Well done — come back tomorrow to keep the momentum.'}</p>
    <div class="summary-figs">
      <div><b>${n}</b><span>words practised</span></div>
      <div><b>${session.met.length}</b><span>new words</span></div>
      <div><b>${n ? S.pct(ok / n) : '—'}</b><span>right first time</span></div>
      <div><b>${S.formatDuration(ms)}</b><span>time</span></div>
    </div>
    ${
      missed.length
        ? `<h2>Worth another look</h2><p class="muted">These words tripped you up. Each one is scheduled to return soon.</p>
           <ul class="word-list">${missed
             .map((w) => `<li><a href="#/word/${encodeURIComponent(w.id)}"><span class="w">${esc(w.word)}</span><span class="d">${esc(w.definition)}</span><span class="s">${levelTag(w.level)}</span></a></li>`)
             .join('')}</ul>`
        : ''
    }
    <div class="actions" style="margin-top:32px"><a class="btn primary" href="#/">Back to Today</a><a class="btn" href="#/stats">See statistics</a></div>
  </section>`);
  session = null;
}

/* ------------------------------------------------------------- Sort words */
let sortQueue = null;

function viewSort() {
  if (!sortQueue || !sortQueue.items.length || sortQueue.pos >= sortQueue.items.length) {
    const items = newCandidates(state, allWords())
      .filter((w) => !state.cards[w.id]?.priority)
      .slice(0, 20)
      .map((w) => w.id);
    sortQueue = { items, pos: 0, known: 0, queued: 0, started: false };
  }
  const q = sortQueue;
  if (!q.started) {
    render(`<section class="page">
      <h1>Sort new words</h1>
      <p class="lede">Go through a batch of ${q.items.length} words you have not studied yet. Mark the ones you already know so your sessions focus on what is genuinely new.</p>
      <div class="prose"><p>Claiming to know a word is cheap, and people tend to overestimate what they know. So every “I know it” is followed by a quick meaning check. Words you get wrong move to the front of your learning queue.</p></div>
      ${q.items.length ? `<div class="actions" style="margin-top:24px"><button class="btn primary big" data-act="go">Start sorting <kbd>Enter</kbd></button><a class="btn" href="#/">Back</a></div>` : `<p class="empty">There are no unsorted words left in your selected levels.</p>`}
    </section>`);
    const go = () => {
      q.started = true;
      route();
    };
    $main.querySelector('[data-act="go"]')?.addEventListener('click', go);
    keyHandler = (e) => e.key === 'Enter' && q.items.length && (e.preventDefault(), go());
    return;
  }
  if (q.pos >= q.items.length) {
    render(`<section class="page"><h1>Batch sorted</h1>
      <div class="summary-figs"><div><b>${q.known}</b><span>confirmed as known</span></div><div><b>${q.queued}</b><span>added to your learning queue</span></div></div>
      <div class="actions" style="margin-top:28px"><button class="btn primary" data-act="more">Sort another batch</button><a class="btn" href="#/">Back to Today</a></div></section>`);
    $main.querySelector('[data-act="more"]').addEventListener('click', () => {
      sortQueue = null;
      route();
      sortQueue.started = true;
      route();
    });
    return;
  }
  const w = byId.get(q.items[q.pos]);
  itemStart = performance.now();
  const advance = () => {
    q.pos += 1;
    persist();
    route();
  };
  render(`<section class="page">
    <div class="study-top"><a class="btn quiet" href="#/">Stop</a><div class="progress"><span style="width:${Math.round((q.pos / q.items.length) * 100)}%"></span></div><span class="progress-label">${q.pos + 1} / ${q.items.length}</span></div>
    <article class="card">
      <div class="card-meta"><span>Do you know this word?</span>${levelTag(w.level)}</div>
      <div class="headword-row"><h1 class="headword">${esc(w.word)}</h1>${sayBtn(w)}</div>
      <div class="pos">${esc(w.pos)}</div>${pronLine(w)}
      <div id="sort-body">
        <p class="prompt" style="margin-top:22px">Could you explain it and use it correctly?</p>
        <div class="actions reveal-row">
          <button class="btn primary" data-act="know">I know it <kbd>1</kbd></button>
          <button class="btn" data-act="learn">Teach me <kbd>2</kbd></button>
        </div>
      </div>
    </article></section>`);
  const learn = () => {
    const c = state.cards[w.id] || newCard(w.id);
    state.cards[w.id] = { ...c, priority: true };
    q.queued += 1;
    advance();
  };
  const know = () => {
    const opts = choiceOptions(w, allWords());
    document.getElementById('sort-body').innerHTML = `<p class="prompt" style="margin-top:22px">Quick check: which meaning is right?</p>${optionsHTML(opts)}<div id="after"></div>`;
    const optKeys = bindOptions((i) => {
      markOptions(opts, i);
      const ok = opts[i].correct;
      recordKnownCheck(state, w.id, ok, Date.now(), elapsedMs());
      if (ok) q.known += 1;
      else q.queued += 1;
      document.getElementById('after').innerHTML = `<p class="verdict ${ok ? 'good' : 'bad'}">${ok ? 'Confirmed — this word will not appear in your sessions.' : 'Not quite, so it goes to the front of your learning queue.'}</p>
        <div class="actions reveal-row"><button class="btn primary" data-act="next">Next <kbd>Enter</kbd></button></div>`;
      $main.querySelector('[data-act="next"]').addEventListener('click', advance);
      keyHandler = (e) => e.key === 'Enter' && (e.preventDefault(), advance());
    });
    keyHandler = (e) => optKeys(e);
  };
  $main.querySelector('[data-act="know"]').addEventListener('click', know);
  $main.querySelector('[data-act="learn"]').addEventListener('click', learn);
  keyHandler = (e) => {
    if (e.key === '1') (e.preventDefault(), know());
    else if (e.key === '2') (e.preventDefault(), learn());
  };
}

/* ------------------------------------------------------------------ Words */
const wordFilter = { q: '', level: 'all', status: 'all' };

function viewWords() {
  const levels = [...LEVELS, ...(state.custom.length ? ['Custom'] : [])];
  render(`<section class="page wide">
    <h1>Words</h1>
    <p class="lede">${plural(allWords().length, 'word')} across ${levels.join(', ')}. Open any word for its full entry and your memory history.</p>
    <div class="toolbar">
      <label class="visually-hidden" for="q">Search</label>
      <input id="q" type="search" placeholder="Search words or definitions" value="${esc(wordFilter.q)}" />
      <label class="visually-hidden" for="flevel">Level</label>
      <select id="flevel"><option value="all">All levels</option>${levels.map((l) => `<option ${wordFilter.level === l ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="visually-hidden" for="fstatus">Status</label>
      <select id="fstatus"><option value="all">Any status</option>${['unseen', 'learning', 'familiar', 'mastered', 'known', 'suspended']
        .map((s) => `<option value="${s}" ${wordFilter.status === s ? 'selected' : ''}>${S.STATUS_LABEL[s]}</option>`)
        .join('')}</select>
      <a class="btn" href="#/add">Add a word</a>
    </div>
    <p class="small muted" id="count"></p>
    <ul class="word-list" id="list"></ul>
  </section>`);
  const draw = () => {
    const q = wordFilter.q.toLowerCase().trim();
    const list = allWords().filter((w) => {
      if (wordFilter.level !== 'all' && w.level !== wordFilter.level) return false;
      if (wordFilter.status !== 'all' && S.statusOf(state.cards[w.id]) !== wordFilter.status) return false;
      return !q || w.word.toLowerCase().includes(q) || w.definition.toLowerCase().includes(q);
    });
    list.sort((a, b) => a.word.localeCompare(b.word));
    document.getElementById('count').textContent = `Showing ${plural(list.length, 'word')}`;
    document.getElementById('list').innerHTML = list.length
      ? list
          .map((w) => {
            const st = S.statusOf(state.cards[w.id]);
            return `<li><a href="#/word/${encodeURIComponent(w.id)}"><span class="w">${esc(w.word)}</span><span class="d">${esc(w.definition)}</span>
            <span class="s"><span class="dot-status ${st}" title="${S.STATUS_LABEL[st]}"></span>${S.STATUS_LABEL[st]}${levelTag(w.level)}</span></a></li>`;
          })
          .join('')
      : `<li class="empty">No words match. Try a different search or filter.</li>`;
  };
  draw();
  document.getElementById('q').addEventListener('input', (e) => ((wordFilter.q = e.target.value), draw()));
  document.getElementById('flevel').addEventListener('change', (e) => ((wordFilter.level = e.target.value), draw()));
  document.getElementById('fstatus').addEventListener('change', (e) => ((wordFilter.status = e.target.value), draw()));
}

function viewWord(id) {
  const w = byId.get(id);
  if (!w) {
    render(`<section class="page"><h1>Word not found</h1><p><a href="#/words">Back to all words</a></p></section>`);
    return;
  }
  const c = state.cards[id];
  const now = Date.now();
  const st = S.statusOf(c);
  const hist = state.log.filter((e) => e.id === id && e.k === 'rev').reverse();
  const sentences = state.sentences[id] || [];
  const names = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };
  const modes = { choice: 'Recognition', recall: 'Meaning recall', cloze: 'Typed recall', listen: 'Hear and spell' };
  const active = c && ACTIVE.has(c.state);
  render(`<section class="page wide word-page"><div class="word-grid"><div class="word-main">
    <p class="small"><a href="#/words">All words</a></p>
    <div class="card-meta" style="justify-content:flex-start;gap:16px">${levelTag(w.level)}<span><span class="dot-status ${st}"></span> ${S.STATUS_LABEL[st]}</span></div>
    <div class="headword-row"><h1 class="headword">${esc(w.word)}</h1>${sayBtn(w)}</div>
    <div class="pos">${esc(w.pos)}</div>${pronLine(w)}
    ${entryHTML(w)}

    <h2>Your sentences</h2>
    ${sentences.length ? `<ul class="sentences">${sentences.map((s, i) => `<li><span class="prose">${esc(s)}</span><button class="btn quiet small" data-del="${i}">Remove</button></li>`).join('')}</ul>` : '<p class="muted">Writing your own sentence links the word to things you care about, which makes it easier to recall.</p>'}
    <form class="answer-box" id="add-sentence"><label class="visually-hidden" for="ns">New sentence</label><input id="ns" type="text" placeholder="Use “${esc(w.word)}” in a sentence…" /><button class="btn" type="submit">Save</button></form>

    <h2>Memory</h2>
    ${
      c && c.state !== 'new'
        ? `<dl class="facts">
            ${c.state === 'known' ? `<div><dt>Status</dt><dd>Known</dd></div><div><dt>Confirmed</dt><dd>${fmtDate(c.knownAt)}</dd></div>` : ''}
            ${active ? `<div><dt>Chance you recall it now</dt><dd>${S.pct(currentR(c, now))}</dd></div>
            <div><dt>Memory stability</dt><dd>${c.stability < 1 ? '< 1 day' : plural(Math.round(c.stability), 'day')}</dd></div>
            <div><dt>Next review</dt><dd>${c.due <= now ? 'Due now' : fmtDate(c.due)}</dd></div>
            <div><dt>Difficulty</dt><dd>${c.difficulty.toFixed(1)} / 10</dd></div>
            <div><dt>Reviews</dt><dd>${c.reps}</dd></div>
            <div><dt>Lapses</dt><dd>${c.lapses}</dd></div>` : ''}
          </dl>`
        : '<p class="muted">You have not studied this word yet.</p>'
    }
    ${
      hist.length
        ? `<h3>Review history</h3><table class="history"><thead><tr><th>Date</th><th>Exercise</th><th>Rating</th><th>Interval before</th></tr></thead><tbody>
          ${hist.slice(0, 30).map((e) => `<tr><td>${fmtDate(e.t, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>${modes[e.m] || e.m}</td><td>${names[e.g]}</td><td>${e.e == null ? 'first' : e.e < 1 ? 'same day' : plural(Math.round(e.e), 'day')}</td></tr>`).join('')}
          </tbody></table>`
        : ''
    }
    <div class="actions" style="margin-top:28px">
      ${c?.state !== 'known' ? `<button class="btn" data-act="known">Mark as known</button>` : ''}
      ${c?.state === 'suspended' ? `<button class="btn" data-act="restore">Resume studying</button>` : c && c.state !== 'new' && c.state !== 'known' ? `<button class="btn" data-act="suspend">Pause this word</button>` : ''}
      ${c ? `<button class="btn danger" data-act="reset">Reset progress</button>` : ''}
      ${w.custom ? `<button class="btn danger" data-act="delete">Delete word</button>` : ''}
    </div>
  </div><aside class="lit-aside word-lit" aria-label="In literature and history">${literatureHTML(w)}</aside></div></section>`);
  const act = (name, fn) => $main.querySelector(`[data-act="${name}"]`)?.addEventListener('click', fn);
  act('known', () => (setCardState(state, id, 'known'), persist(), toast('Marked as known.'), route()));
  act('suspend', () => (setCardState(state, id, 'suspended'), persist(), toast('Paused — it will not appear in sessions.'), route()));
  act('restore', () => (setCardState(state, id, 'restore'), persist(), route()));
  act('reset', () => {
    if (!confirm(`Reset all progress for “${w.word}”?`)) return;
    setCardState(state, id, 'reset');
    persist();
    route();
  });
  act('delete', () => {
    if (!confirm(`Delete “${w.word}” from your word list?`)) return;
    state.custom = state.custom.filter((x) => x.id !== id);
    delete state.cards[id];
    reindex();
    persist();
    location.hash = '#/words';
  });
  $main.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', () => {
      sentences.splice(Number(b.dataset.del), 1);
      state.sentences[id] = sentences;
      persist();
      route();
    }),
  );
  document.getElementById('add-sentence').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = document.getElementById('ns').value.trim();
    if (!v) return;
    (state.sentences[id] ||= []).push(v);
    persist();
    route();
  });
}

function viewAdd() {
  render(`<section class="page">
    <p class="small"><a href="#/words">All words</a></p>
    <h1>Add a word</h1>
    <p class="lede">Met a useful word in the wild? Add it here and it joins your sessions like any other.</p>
    <form id="addform" style="max-width:560px">
      <div class="field"><label for="f-word">Word or phrase</label><input id="f-word" type="text" required /></div>
      <div class="field"><label for="f-pos">Part of speech</label><select id="f-pos">${Object.values(POS).map((p) => `<option>${p}</option>`).join('')}<option>phrase</option></select></div>
      <div class="field"><label for="f-def">Definition <span class="hint">in English</span></label><textarea id="f-def" required></textarea></div>
      <div class="field"><label for="f-ex">Example sentences <span class="hint">one per line; put the word in [brackets] if its form changes, e.g. “She [mitigated] the risk.”</span></label><textarea id="f-ex"></textarea></div>
      <div class="field"><label for="f-col">Collocations <span class="hint">comma-separated</span></label><input id="f-col" type="text" /></div>
      <div class="field"><label for="f-syn">Similar words <span class="hint">comma-separated</span></label><input id="f-syn" type="text" /></div>
      <div class="actions"><button class="btn primary" type="submit">Add word</button><a class="btn" href="#/words">Cancel</a></div>
    </form></section>`);
  document.getElementById('addform').addEventListener('submit', (e) => {
    e.preventDefault();
    const word = document.getElementById('f-word').value.trim();
    const id = `u-${slug(word)}`;
    if (!slug(word)) return toast('Enter a word first.');
    if (byId.has(id) || byId.has(slug(word))) return toast('That word is already in your list.');
    const split = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);
    const examples = document
      .getElementById('f-ex')
      .value.split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        if (/\[.+\]/.test(s)) return s;
        const re = new RegExp(`\\b(${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\w*)`, 'i');
        return re.test(s) ? s.replace(re, '[$1]') : s;
      });
    state.custom.push({
      id,
      word,
      pos: document.getElementById('f-pos').value,
      level: 'Custom',
      definition: document.getElementById('f-def').value.trim(),
      examples,
      collocations: split(document.getElementById('f-col').value),
      synonyms: split(document.getElementById('f-syn').value),
      custom: true,
    });
    reindex();
    persist();
    toast(`Added “${word}”.`);
    location.hash = `#/word/${encodeURIComponent(id)}`;
  });
}

/* ------------------------------------------------------------- Statistics */
function viewStats() {
  const now = Date.now();
  const words = allWords();
  const totals = S.statusTotals(words, state.cards);
  const started = totals.learning + totals.familiar + totals.mastered + totals.suspended;
  const st = S.streak(state.log, now);
  const ret = S.trueRetention(state.log, now, 30);
  const tot = S.totals(state.log);
  const expected = S.expectedRecall(state.cards, now);
  const breakdown = S.levelBreakdown(words, state.cards);
  const acc = S.accuracyByMode(state.log, now, 30);
  const hard = S.hardestWords(state.cards);
  const modeNames = { choice: 'Recognition (choose the meaning)', recall: 'Meaning recall (self-rated)', cloze: 'Typed recall (gap-fill)', listen: 'Hear and spell (dictation)' };

  if (!state.log.length) {
    render(`<section class="page wide"><h1>Statistics</h1>
      <p class="empty">Your statistics appear here after your first session: retention, streaks, a forecast of upcoming reviews and progress per level. <a href="#/">Start today’s session</a>.</p></section>`);
    return;
  }

  render(`<section class="page wide">
    <h1>Statistics</h1>
    <p class="lede">How much you know, how well it sticks, and what is coming up.</p>
    <div class="figs">
      <div class="fig"><b>${started + totals.known}</b><span>words started or known</span><small>of ${words.length}</small></div>
      <div class="fig"><b>${totals.mastered + totals.known}</b><span>mastered or known</span><small>${totals.known} confirmed known</small></div>
      <div class="fig"><b>${Math.round(expected)}</b><span>words you would recall right now</span><small>sum of recall chances</small></div>
      <div class="fig"><b>${S.pct(ret.rate)}</b><span>retention, last 30 days</span><small>${ret.n ? `target ${S.pct(state.settings.retention)}, ${ret.n} reviews` : 'needs reviews after ≥ 1 day'}</small></div>
      <div class="fig"><b>${st.current}</b><span>day streak</span><small>best ${plural(st.best, 'day')}</small></div>
      <div class="fig"><b>${S.formatDuration(tot.ms)}</b><span>total study time</span><small>${plural(tot.reviews, 'review')}</small></div>
    </div>

    <div class="panel"><h2>Progress by level</h2><p class="sub">Memory stability is how long a word stays at 90 % recall without review.</p>
      <div class="levels-mini">
        ${Object.keys(breakdown)
          .map((l) => {
            const b = breakdown[l];
            return `<div class="level-row">${levelTag(l)}${stackHTML(b, b.total)}<span class="num">${S.pct((b.mastered + b.known) / b.total)} mastered</span></div>`;
          })
          .join('')}
      </div>${LEGEND}
    </div>

    <div class="panel"><h2>Vocabulary growth</h2><p class="sub">Words started and words mastered or confirmed as known, last 60 days.</p>
      <div class="chart-box" data-chart="growth"></div></div>

    <div class="panel"><h2>Daily reviews</h2><p class="sub">Last 30 days. Hover a column for details.</p>
      <ul class="legend" style="margin:0 0 10px"><li><i style="background:var(--st-familiar)"></i>Remembered</li><li><i style="background:var(--bad)"></i>Forgotten (Again)</li></ul>
      <div class="chart-box" data-chart="daily"></div>
      <details class="table-view"><summary>Show as table</summary><div data-table="daily"></div></details></div>

    <div class="panel"><h2>Upcoming reviews</h2><p class="sub">Words due on each of the next 14 days. Today includes anything overdue.</p>
      <div class="chart-box" data-chart="forecast"></div>
      <details class="table-view"><summary>Show as table</summary><div data-table="forecast"></div></details></div>

    <div class="panel"><h2>Study calendar</h2><p class="sub">Reviews and new words per day.</p>
      <div class="chart-box" data-chart="heat"></div></div>

    <div class="panel"><h2>Accuracy by exercise</h2><p class="sub">Share of answers not rated “Again”, last 30 days. Productive recall is harder — and builds stronger knowledge.</p>
      ${
        Object.keys(acc).length
          ? `<table class="bars-table">${Object.entries(acc)
              .map(([m, a]) => `<tr><td>${modeNames[m] || m}</td><td style="width:40%"><div class="bar"><span style="width:${(a.ok / a.n) * 100}%"></span></div></td><td class="n">${S.pct(a.ok / a.n)} <span class="muted">(${a.n})</span></td></tr>`)
              .join('')}</table>`
          : '<p class="muted">No reviews in the last 30 days.</p>'
      }</div>

    <div class="panel"><h2>Words that need attention</h2><p class="sub">Most often forgotten, or rated as hardest.</p>
      ${
        hard.length
          ? `<ul class="word-list">${hard
              .map((c) => {
                const w = byId.get(c.id);
                return w ? `<li><a href="#/word/${encodeURIComponent(w.id)}"><span class="w">${esc(w.word)}</span><span class="d">${esc(w.definition)}</span><span class="s">${plural(c.lapses, 'lapse')}</span></a></li>` : '';
              })
              .join('')}</ul>`
          : '<p class="muted">None yet — no word has given you real trouble.</p>'
      }</div>
  </section>`);

  afterRender = () => drawStatsCharts(now);
}

function drawStatsCharts(now) {
  const box = (name) => $main.querySelector(`[data-chart="${name}"]`);
  const width = (el) => Math.max(280, el.clientWidth);

  const daily = S.dailySeries(state.log, now, 30);
  const d = box('daily');
  if (d)
    d.innerHTML = columns({
      rows: daily,
      series: [
        { key: 'correct', name: 'Remembered', cls: 's-correct' },
        { key: 'again', name: 'Forgotten', cls: 's-again' },
      ],
      width: width(d),
      label: (r) => dayLabel(r.day),
      tip: (r) => `${dayLabel(r.day)}\n${r.correct} remembered, ${r.again} forgotten\n${r.meets} new words, ${S.formatDuration(r.ms)}`,
      title: 'Daily reviews, last 30 days',
    });
  const dt = $main.querySelector('[data-table="daily"]');
  if (dt)
    dt.innerHTML = `<table><tr><th>Day</th><th>Remembered</th><th>Forgotten</th><th>New</th></tr>${daily
      .filter((r) => r.reviews || r.meets)
      .map((r) => `<tr><td>${dayLabel(r.day)}</td><td>${r.correct}</td><td>${r.again}</td><td>${r.meets}</td></tr>`)
      .join('')}</table>`;

  const fc = S.forecast(state.cards, now, 14);
  const f = box('forecast');
  if (f)
    f.innerHTML = columns({
      rows: fc,
      series: [{ key: 'count', name: 'Due', cls: 's-due' }],
      width: width(f),
      height: 170,
      label: (r, i) => (dayKey(now) === r.day ? 'Today' : new Date(`${r.day}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' })),
      tip: (r) => `${dayLabel(r.day)}: ${plural(r.count, 'review')}`,
      title: 'Reviews due over the next 14 days',
    });
  const ft = $main.querySelector('[data-table="forecast"]');
  if (ft) ft.innerHTML = `<table><tr><th>Day</th><th>Due</th></tr>${fc.map((r) => `<tr><td>${dayLabel(r.day)}</td><td>${r.count}</td></tr>`).join('')}</table>`;

  const g = box('growth');
  if (g)
    g.innerHTML = lines({
      rows: S.growth(state.log, now, 60),
      series: [
        { key: 'started', name: 'started', cls: 's-started' },
        { key: 'mastered', name: 'mastered', cls: 's-mastered' },
      ],
      width: width(g),
      label: (r) => dayLabel(r.day),
      tip: (r) => `${dayLabel(r.day)}\n${r.started} started\n${r.mastered} mastered or known`,
      title: 'Words started and mastered over 60 days',
    });

  const h = box('heat');
  if (h) {
    const keys = S.lastDays(now, 371);
    h.innerHTML = heatmap({
      counts: S.activityByDay(state.log),
      keys,
      width: width(h),
      title: 'Study activity calendar',
      tip: (k, n) => `${dayLabel(k)}: ${n ? plural(n, 'item') : 'no study'}`,
    });
  }
}

/* ----------------------------------------------------------------- Sounds */
const VOWEL_KEY = [
  ['iː', 'iː / i', 'see, fleece', 'ee'],
  ['ɪ', 'ɪ', 'sit, kit', 'i'],
  ['e', 'e / ɛ', 'bed, dress', 'e'],
  ['æ', 'æ', 'cat, trap', 'a'],
  ['ɑː', 'ɑː / ɑ', 'father, palm', 'ah'],
  ['ɒ', 'ɒ / ɑ', 'hot, lot', 'o'],
  ['ɔː', 'ɔː / ɔ', 'law, thought', 'aw'],
  ['ʊ', 'ʊ', 'put, foot', 'uu'],
  ['uː', 'uː / u', 'blue, goose', 'oo'],
  ['ʌ', 'ʌ', 'cup, strut', 'u'],
  ['ɜː', 'ɜː / ɝ', 'bird, nurse', 'ur'],
  ['ə', 'ə', 'the “a” in about', 'ə'],
  ['eɪ', 'eɪ', 'day, face', 'ay'],
  ['aɪ', 'aɪ', 'my, price', 'ī / eye'],
  ['ɔɪ', 'ɔɪ', 'boy, choice', 'oy'],
  ['əʊ', 'əʊ / oʊ', 'go, goat', 'oh'],
  ['aʊ', 'aʊ', 'now, mouth', 'ow'],
  ['ɪə', 'ɪə / ɪɹ', 'here, near', 'eer'],
  ['eə', 'eə / ɛɹ', 'there, square', 'air'],
  ['ʊə', 'ʊə / ʊɹ', 'tour, cure', 'oor'],
];
const CONS_KEY = [
  ['θ', 'think, thin', 'th'],
  ['ð', 'this, mother', 'dh'],
  ['ʃ', 'she, nation', 'sh'],
  ['ʒ', 'measure, vision', 'zh'],
  ['tʃ', 'church', 'ch'],
  ['dʒ', 'judge, gem', 'j'],
  ['ŋ', 'sing, think', 'ng'],
  ['j', 'yes, use', 'y'],
  ['w', 'wet, quick', 'w'],
  ['ɹ', 'red, very', 'r'],
];

function viewSounds() {
  const row = (cells, ex) => `<tr>${cells}<td><button class="btn quiet small" type="button" data-speak="${esc(ex.split(',')[0].replace(/^the “a” in /, ''))}">Listen</button></td></tr>`;
  render(`<section class="page prose sounds">
    <p class="small"><a href="#/method">Method</a></p>
    <h1>How to read the pronunciation</h1>
    <p class="lede">Each word shows its British and American pronunciation in the International Phonetic Alphabet (IPA), a recording by a native speaker where one exists, and a simple respelling such as <b>ək-NOL-ij</b>.</p>

    <h2>Stress first</h2>
    <p>In IPA, <span class="ipa">ˈ</span> stands before the syllable with the main stress and <span class="ipa">ˌ</span> before a weaker secondary stress; a dot separates syllables. In the respelling, the stressed syllable is in capitals. Getting the stress right matters more for being understood than perfect vowels: listeners use stress to recognise words, and misplaced stress can make a familiar word unrecognisable (Field, 2005).</p>
    <p>Stress often moves with the suffix: <i>PHO-tə-graf</i>, <i>fə-TOG-rə-fee</i>, <i>foh-tə-GRAF-ik</i>. Learn each word with its stress.</p>

    <h2>Vowels</h2>
    <p class="small muted">Where British and American English differ, the table shows both (British / American).</p>
    <table class="history ipa-table"><thead><tr><th>IPA</th><th>As in</th><th>Respelling</th><th></th></tr></thead><tbody>
      ${VOWEL_KEY.map(([, sym, ex, resp]) => row(`<td class="ipa">${sym}</td><td>${ex}</td><td><b>${resp}</b></td>`, ex)).join('')}
    </tbody></table>

    <h2>Consonants that need attention</h2>
    <p class="small muted">The others (p, b, t, d, k, g, f, v, s, z, h, m, n, l) sound as you would expect.</p>
    <table class="history ipa-table"><thead><tr><th>IPA</th><th>As in</th><th>Respelling</th><th></th></tr></thead><tbody>
      ${CONS_KEY.map(([sym, ex, resp]) => row(`<td class="ipa">${sym}</td><td>${ex}</td><td><b>${resp}</b></td>`, ex)).join('')}
    </tbody></table>

    <h2>Common pitfalls for German speakers</h2>
    <ul>
      <li><b>th</b> — put the tongue lightly between the teeth: <i>think</i> /θ/ is not <i>sink</i>, <i>this</i> /ð/ is not <i>dis</i>.</li>
      <li><b>w and v</b> — /w/ uses rounded lips only, /v/ the teeth on the lower lip: <i>wine</i> versus <i>vine</i>.</li>
      <li><b>Voiced endings stay voiced</b> — German devoices final consonants, English does not: <i>bad</i> ≠ <i>bat</i>, <i>prize</i> ≠ <i>price</i>. Lengthen the vowel before a voiced ending.</li>
      <li><b>/æ/ and /e/</b> — <i>bad</i> and <i>bed</i> are different words; open the jaw wider for /æ/.</li>
      <li><b>Weak syllables</b> — unstressed syllables usually shrink to /ə/: <i>comfortable</i> is <i>KUMF-tə-bəl</i>. Pronouncing every vowel fully sounds foreign.</li>
      <li><b>st and sp</b> — at the start of a word they are /st/ and /sp/, never “scht” or “schp”: <i>stringent</i>, <i>spurious</i>.</li>
      <li><b>r</b> — the English r is not rolled or produced in the throat; in British English it is silent unless a vowel follows (<i>far</i>, but <i>far away</i>).</li>
    </ul>

    <h2>Practise with your own voice</h2>
    <p>On every word page and after each answer you can record yourself and play your version straight after the native one. Listening and repeating immediately — shadowing — is an established way to improve fluency and intelligibility (Foote &amp; McDonough, 2017; Derwing &amp; Munro, 2015).</p>

    <h2>About the recordings</h2>
    <p>Recordings are made by native speakers who contributed them to Wikimedia Commons, and each word page names the speaker and licence. Lexis trims the silence and evens out the loudness, so every word plays clearly. Where no recording exists yet, your device’s English voice is used instead. On an iPhone, a better voice makes a real difference: go to Settings → Accessibility → Spoken Content → Voices → English and download an “Enhanced” or “Premium” voice.</p>
  </section>`);
}

/* ----------------------------------------------------------------- Method */
function viewMethod() {
  render(`<section class="page prose">
    <h1>How Lexis works</h1>
    <p class="lede">Every part of a session is built on findings from memory research and second-language vocabulary studies. Here is what happens and why.</p>

    <h2>Spaced repetition</h2>
    <p>Reviews spread out over time produce far better long-term retention than the same amount of study crammed together — one of the most robust results in learning research (Cepeda et al., 2006). Lexis schedules every word with <strong>FSRS</strong>, a modern open-source memory model (Ye, Su &amp; Cao, 2022). For each word it estimates <em>stability</em> (how many days the memory lasts at 90 % recall) and <em>difficulty</em>, and brings the word back just before you are likely to forget it. You can change the target retention in Settings.</p>

    <h2>Active recall instead of re-reading</h2>
    <p>Retrieving a word from memory strengthens it much more than looking at it again — the testing effect (Roediger &amp; Karpicke, 2006). In a classic vocabulary study, repeated retrieval roughly tripled long-term recall compared with repeated study (Karpicke &amp; Roediger, 2008). That is why every review is a question, never a passive card flip.</p>

    <h2>From recognising to producing</h2>
    <p>Knowing a word receptively is not the same as being able to use it. Productive recall — producing the form from its meaning — is the hardest and most useful kind of knowledge (Laufer &amp; Goldstein, 2004; Nation, 2013). Lexis moves each word through three exercises as its memory grows stronger:</p>
    <ul>
      <li><strong>Recognition</strong> — choose the right meaning. Used while a word is new.</li>
      <li><strong>Meaning recall</strong> — remember the meaning, then reveal and rate yourself honestly.</li>
      <li><strong>Typed recall</strong> — read a definition and a sentence with a gap, then type the word. Used once a word is established.</li>
    </ul>

    <h2>Guessing before learning</h2>
    <p>New words first appear in a sentence, and you guess their meaning before seeing it. An unsuccessful attempt to answer still improves later learning (Kornell, Hays &amp; Bjork, 2009), and inferring meaning from context is a core vocabulary skill (Nation, 2013).</p>

    <h2>Successive relearning</h2>
    <p>If you forget a word, it returns a few items later in the same session until you get it right, and is then spaced out again. Combining retrieval to a criterion with spaced relearning gives durable retention at low cost (Rawson &amp; Dunlosky, 2011).</p>

    <h2>Words in context, with their partners</h2>
    <p>Knowing a word includes its form, meaning and use — especially the words it typically combines with (Nation, 2013). Every entry has example sentences and common collocations, and typed recall always happens inside a sentence.</p>

    <h2>Your own sentences</h2>
    <p>Generating material yourself is remembered better than reading it (the generation effect; Slamecka &amp; Graf, 1978). After meeting a new word you can write a sentence about your own life; these are saved on the word’s page.</p>

    <h2>Honest self-assessment</h2>
    <p>Learners tend to overestimate how well they know something, especially right after studying it (Koriat &amp; Bjork, 2005). Typed answers are checked automatically, ratings are suggested from your actual answer, and “I know this word” is always followed by a quick check.</p>

    <h2>Desirable difficulty, in small daily doses</h2>
    <p>Practice that feels harder in the moment — spacing, testing, mixing levels — often leads to better long-term learning (Bjork &amp; Bjork, 2011). Lexis interleaves new words with reviews and mixes levels by default. A modest daily limit on new words keeps reviews manageable, and a short daily session is easier to turn into a habit (Lally et al., 2010). Encountering a word repeatedly over time matters: in one study, ten encounters produced clearly stronger knowledge than fewer (Webb, 2007).</p>

    <h2>Pronunciation</h2>
    <p>Knowing a word includes knowing its spoken form (Nation, 2013). Every word shows British and American IPA, a respelling with the stressed syllable in capitals, and — for most words — recordings by native speakers. You can slow a recording down, and record yourself to compare. A “Hear and spell” exercise asks you to write a word from its sound alone. <a href="#/sounds">How to read the pronunciation</a>.</p>

    <h2>Words in literature and history</h2>
    <p>Meeting a word in many different contexts deepens knowledge of its meaning and use (Nation, 2013; Webb, 2007). After each answer, Lexis shows up to three passages in which the word appears in classic novels, plays, poems, essays or political speeches — copied word for word from public-domain editions, with author, work, year and a line of context. Some modern words do not occur in older texts; for those no passage is shown rather than an invented one.</p>

    <h2>A note on the word list</h2>
    <p>Lexis ships with about 400 words grouped as B2, C1 and C2. The level labels are an editorial estimate based on frequency and typical use in advanced English; they are not taken from an official CEFR list. You can add your own words at any time.</p>

    <h2>References</h2>
    <ol class="refs">
      <li>Bjork, E. L., &amp; Bjork, R. A. (2011). Making things hard on yourself, but in a good way: Creating desirable difficulties to enhance learning. In M. A. Gernsbacher et al. (Eds.), <em>Psychology and the Real World</em> (pp. 56–64). Worth.</li>
      <li>Derwing, T. M., &amp; Munro, M. J. (2015). <em>Pronunciation Fundamentals: Evidence-based Perspectives for L2 Teaching and Research</em>. John Benjamins.</li>
      <li>Cepeda, N. J., Pashler, H., Vul, E., Wixted, J. T., &amp; Rohrer, D. (2006). Distributed practice in verbal recall tasks: A review and quantitative synthesis. <em>Psychological Bulletin, 132</em>(3), 354–380.</li>
      <li>Field, J. (2005). Intelligibility and the listener: The role of lexical stress. <em>TESOL Quarterly, 39</em>(3), 399–423.</li>
      <li>Foote, J. A., &amp; McDonough, K. (2017). Using shadowing with mobile technology to improve L2 pronunciation. <em>Journal of Second Language Pronunciation, 3</em>(1), 34–56.</li>
      <li>Karpicke, J. D., &amp; Roediger, H. L. (2008). The critical importance of retrieval for learning. <em>Science, 319</em>(5865), 966–968.</li>
      <li>Koriat, A., &amp; Bjork, R. A. (2005). Illusions of competence in monitoring one’s knowledge during study. <em>Journal of Experimental Psychology: Learning, Memory, and Cognition, 31</em>(2), 187–194.</li>
      <li>Kornell, N., Hays, M. J., &amp; Bjork, R. A. (2009). Unsuccessful retrieval attempts enhance subsequent learning. <em>Journal of Experimental Psychology: Learning, Memory, and Cognition, 35</em>(4), 989–998.</li>
      <li>Lally, P., van Jaarsveld, C. H. M., Potts, H. W. W., &amp; Wardle, J. (2010). How are habits formed: Modelling habit formation in the real world. <em>European Journal of Social Psychology, 40</em>(6), 998–1009.</li>
      <li>Laufer, B., &amp; Goldstein, Z. (2004). Testing vocabulary knowledge: Size, strength, and computer adaptiveness. <em>Language Learning, 54</em>(3), 399–436.</li>
      <li>Nation, I. S. P. (2013). <em>Learning Vocabulary in Another Language</em> (2nd ed.). Cambridge University Press.</li>
      <li>Rawson, K. A., &amp; Dunlosky, J. (2011). Optimizing schedules of retrieval practice for durable and efficient learning: How much is enough? <em>Journal of Experimental Psychology: General, 140</em>(3), 283–302.</li>
      <li>Roediger, H. L., &amp; Karpicke, J. D. (2006). Test-enhanced learning: Taking memory tests improves long-term retention. <em>Psychological Science, 17</em>(3), 249–255.</li>
      <li>Slamecka, N. J., &amp; Graf, P. (1978). The generation effect: Delineation of a phenomenon. <em>Journal of Experimental Psychology: Human Learning and Memory, 4</em>(6), 592–604.</li>
      <li>Webb, S. (2007). The effects of repetition on vocabulary knowledge. <em>Applied Linguistics, 28</em>(1), 46–65.</li>
      <li>Ye, J., Su, J., &amp; Cao, Y. (2022). A stochastic shortest path algorithm for optimizing spaced repetition scheduling. <em>Proceedings of the 28th ACM SIGKDD Conference</em>, 4381–4390.</li>
    </ol>
  </section>`);
}

/* --------------------------------------------------------------- Settings */
function viewSettings() {
  const s = state.settings;
  const seg = (name, opts, value) =>
    `<div class="segmented" data-seg="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === value}">${l}</button>`).join('')}</div>`;
  render(`<section class="page">
    <h1>Settings</h1>
    <p class="lede">Your progress is stored only in this browser. Export a backup now and then, or to move to another device.</p>

    <div class="settings-group">
      <h2>Daily workload</h2>
      <div class="field"><label for="s-new">New words per day</label>
        <div class="range-row"><input id="s-new" type="range" min="0" max="40" step="1" value="${s.newPerDay}" /><output id="o-new">${s.newPerDay}</output></div>
        <span class="hint">Each new word adds roughly 6–10 reviews over the following month. 10 a day is a sustainable start.</span></div>
      <div class="field"><label for="s-ret">Target retention</label>
        <div class="range-row"><input id="s-ret" type="range" min="0.8" max="0.95" step="0.01" value="${s.retention}" /><output id="o-ret">${Math.round(s.retention * 100)}%</output></div>
        <span class="hint">The chance of remembering a word when it comes back. Higher means shorter intervals and more reviews; 90% balances effort and recall.</span></div>
      <div class="field"><label for="s-max">Maximum reviews per session</label><input id="s-max" type="number" min="10" max="1000" value="${s.maxReviews}" style="max-width:140px" /></div>
    </div>

    <div class="settings-group">
      <h2>What to learn</h2>
      ${LEVELS.map((l) => `<label class="check"><input type="checkbox" data-level="${l}" ${s.levels[l] !== false ? 'checked' : ''}/> ${levelTag(l)}</label>`).join('')}
      <p class="hint small muted">Switching a level off stops new words from it. Words you have already started keep coming back for review.</p>
      <div class="field"><label>Order of new words</label>${seg('levelOrder', [['mixed', 'Mix levels'], ['ascending', 'B2 first, then C1, then C2']], s.levelOrder)}</div>
      <div class="field"><label>Exercises</label>${seg('exerciseMix', [['adaptive', 'Adaptive (recommended)'], ['flashcards', 'Meaning recall only'], ['typing', 'Typed recall only']], s.exerciseMix)}
        <span class="hint">Adaptive moves each word from recognition to typed recall as your memory of it strengthens.</span></div>
      <label class="check"><input type="checkbox" id="s-sent" ${s.askForSentence ? 'checked' : ''}/> Offer to write my own sentence for new words</label>
    </div>

    <div class="settings-group">
      <h2>Sound and appearance</h2>
      <div class="field"><label>Accent</label>${seg('accent', [['uk', 'British first'], ['us', 'American first']], s.accent || 'uk')}
        <span class="hint">Which native recording, IPA and respelling are shown first. Both remain available on every word.</span></div>
      <label class="check"><input type="checkbox" id="s-speak" ${s.autoSpeak ? 'checked' : ''}/> Pronounce words automatically</label>
      <div class="field"><label for="s-voice">Device voice <span class="hint">(used for sentences, passages, and words without a recording)</span></label><select id="s-voice"><option value="">Automatic (best voice for your accent)</option></select>
        <span class="hint">On iPhone, download a better voice under Settings → Accessibility → Spoken Content → Voices → English (choose “Enhanced” or “Premium”).</span></div>
      <div class="field"><label>Theme</label>${seg('theme', [['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']], s.theme)}</div>
    </div>

    <div class="settings-group">
      <h2>Install as an app</h2>
      ${
        isStandalone()
          ? '<p>Lexis is running as an installed app on this device.</p>'
          : isIOS
            ? `<ol class="steps"><li>Open this page in <strong>Safari</strong>.</li><li>Tap ${SHARE_ICON} <strong>Share</strong>.</li><li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li></ol>
               <p class="small muted">The app keeps its own progress, separate from Safari. To bring progress across, export a backup here and import it in the app.</p>`
            : `<p>Install Lexis to open it from your home screen or dock, full screen and offline.</p>
               ${installPrompt ? '<button class="btn" data-act="install">Install Lexis</button>' : '<p class="small muted">On iPhone: Safari, Share, Add to Home Screen. On Android or desktop Chrome: the install icon in the address bar or the browser menu.</p>'}`
      }
    </div>

    <div class="settings-group">
      <h2>Your data</h2>
      <div class="actions">
        <button class="btn" data-act="export">Export backup</button>
        <label class="btn" for="s-import">Import backup</label><input id="s-import" type="file" accept="application/json,.json" hidden />
        <button class="btn danger" data-act="reset">Reset all progress</button>
      </div>
      <p class="small muted" id="persist-note"></p>
      <p class="small muted">${plural(state.log.length, 'logged event')}, ${plural(Object.keys(state.cards).length, 'word')} with progress, ${plural(state.custom.length, 'custom word')}.</p>
    </div>
  </section>`);

  persisted.then((ok) => {
    const el = document.getElementById('persist-note');
    if (el) el.textContent = ok ? 'This browser has agreed to keep Lexis’s data permanently.' : 'Browsers can clear website data that is rarely used. Regular study and an occasional backup keep your progress safe.';
  });
  const save = () => (persist(), toast('Settings saved.'));
  const bindRange = (id, out, key, fmt, parse) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => (document.getElementById(out).textContent = fmt(el.value)));
    el.addEventListener('change', () => ((s[key] = parse(el.value)), save()));
  };
  bindRange('s-new', 'o-new', 'newPerDay', (v) => v, Number);
  bindRange('s-ret', 'o-ret', 'retention', (v) => `${Math.round(v * 100)}%`, Number);
  document.getElementById('s-max').addEventListener('change', (e) => ((s.maxReviews = Math.max(10, Number(e.target.value) || 200)), save()));
  $main.querySelectorAll('[data-level]').forEach((el) => el.addEventListener('change', () => ((s.levels[el.dataset.level] = el.checked), save())));
  $main.querySelectorAll('[data-seg]').forEach((g) =>
    g.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => {
        s[g.dataset.seg] = b.dataset.v;
        g.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        if (g.dataset.seg === 'theme') applyTheme();
        save();
      }),
    ),
  );
  document.getElementById('s-sent').addEventListener('change', (e) => ((s.askForSentence = e.target.checked), save()));
  document.getElementById('s-speak').addEventListener('change', (e) => ((s.autoSpeak = e.target.checked), save()));
  const voiceSel = document.getElementById('s-voice');
  const fillVoices = () => {
    if (!('speechSynthesis' in window)) return;
    const voices = speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('en'));
    voiceSel.innerHTML = `<option value="">Automatic (British English if available)</option>${voices
      .map((v) => `<option value="${esc(v.name)}" ${v.name === s.voice ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`)
      .join('')}`;
  };
  fillVoices();
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = fillVoices;
  voiceSel.addEventListener('change', () => {
    s.voice = voiceSel.value;
    save();
    speak('Serendipity', { accent: s.accent });
  });

  $main.querySelector('[data-act="install"]')?.addEventListener('click', async () => {
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => null);
    installPrompt = null;
    route();
  });
  $main.querySelector('[data-act="export"]').addEventListener('click', async () => {
    const name = `lexis-backup-${dayKey(Date.now())}.json`;
    const blob = new Blob([store.exportJSON(state)], { type: 'application/json' });
    // On iPhone the share sheet lets you save the backup to Files or send it to another device.
    const file = typeof File === 'function' ? new File([blob], name, { type: 'application/json' }) : null;
    if (file && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Lexis backup' });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  document.getElementById('s-import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const next = store.importJSON(await file.text());
      if (!confirm('Replace your current progress with this backup?')) return;
      state = next;
      reindex();
      applyTheme();
      persist();
      toast('Backup imported.');
      route();
    } catch (err) {
      toast(err.message || 'Could not read that file.');
    }
  });
  $main.querySelector('[data-act="reset"]').addEventListener('click', () => {
    if (!confirm('Delete all progress, custom words and settings? This cannot be undone. Consider exporting a backup first.')) return;
    store.clear();
    state = store.emptyState();
    reindex();
    applyTheme();
    persist();
    toast('All progress reset.');
    route();
  });
}

/* ------------------------------------------------------------------- boot */
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.altKey || (e.ctrlKey && e.key !== 'Enter')) return;
  if (e.target instanceof HTMLSelectElement) return;
  // a focused button activates itself natively; don't fire the view's shortcut as well
  if (((e.target instanceof HTMLButtonElement && !e.target.disabled) || e.target instanceof HTMLAnchorElement) && (e.key === 'Enter' || e.key === ' ')) return;
  keyHandler?.(e);
});

document.addEventListener('click', (e) => {
  const sp = e.target.closest('[data-speak]');
  if (sp) speak(sp.dataset.speak);
  const say = e.target.closest('[data-say]');
  if (say) {
    const w = byId.get(say.dataset.say);
    if (w) {
      if (say.dataset.device) speak(w.word, { accent: say.dataset.accent || state.settings.accent, slow: Boolean(say.dataset.slow) });
      else playWord(w, { accent: say.dataset.accent || null, slow: Boolean(say.dataset.slow) });
    }
  }
  const recBtn = e.target.closest('[data-record]');
  if (recBtn) {
    const w = byId.get(recBtn.dataset.record);
    if (w) toggleRecording(recBtn, w);
  }
  if (e.target.closest('[data-act="end"]') && session) {
    if (session.results.length) toast('Session ended. Your answers so far are saved.');
    session = null;
  }
});

const tip = document.getElementById('tooltip');
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) return (tip.hidden = true);
  tip.textContent = t.dataset.tip;
  tip.hidden = false;
});
document.addEventListener('mousemove', (e) => {
  if (tip.hidden) return;
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  const y = e.clientY - tip.offsetHeight - 12 < 0 ? e.clientY + 18 : e.clientY - tip.offsetHeight - 12;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
});

let resizeT;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    if (location.hash.startsWith('#/stats') && state.log.length) drawStatsCharts(Date.now());
  }, 150);
});

window.addEventListener('hashchange', route);
window.addEventListener('storage', (e) => {
  if (e.key === 'lexis.v1') {
    state = store.load();
    reindex();
    if (!session) route();
  }
});

// Ask the browser not to clear Lexis's data under storage pressure.
const persisted = navigator.storage?.persist ? navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => false) : Promise.resolve(false);

async function loadJSON(url) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

applyTheme();
updateSidebar();
Promise.all([loadJSON('data/pronunciation.json'), loadJSON('data/passages.json')]).then(([pron, pass]) => {
  initPronunciation(pron, () => state.settings, toast);
  initLiterature(pass);
  for (const w of WORDS) w.hasAudio = hasRecording(w.id);
  route();
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// exposed for debugging and automated checks
window.lexis = { get state() { return state; }, WORDS };
