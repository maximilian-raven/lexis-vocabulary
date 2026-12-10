// Persistence in localStorage. Everything stays on the learner's device.

const KEY = 'lexis.v1';

export const DEFAULT_SETTINGS = Object.freeze({
  newPerDay: 10,
  maxReviews: 200,
  retention: 0.9,
  levels: { B2: true, C1: true, C2: true },
  levelOrder: 'mixed', // mixed | ascending
  exerciseMix: 'adaptive', // adaptive | flashcards | typing
  autoSpeak: false,
  accent: 'uk', // uk | us — which native recording and IPA come first
  voice: '',
  theme: 'system', // system | light | dark
  askForSentence: true,
});

export function emptyState() {
  return {
    version: 1,
    createdAt: Date.now(),
    cards: {}, // id -> card
    log: [], // {t, id, k:'rev'|'meet'|'check', g, m, ms, e, s, r}
    sentences: {}, // id -> [string]
    custom: [], // learner-added words
    settings: structuredClone(DEFAULT_SETTINGS),
  };
}

function migrate(raw) {
  const base = emptyState();
  const s = { ...base, ...raw };
  s.settings = { ...base.settings, ...(raw.settings || {}) };
  s.settings.levels = { ...base.settings.levels, ...((raw.settings || {}).levels || {}) };
  s.cards ||= {};
  s.log ||= [];
  s.sentences ||= {};
  s.custom ||= [];
  return s;
}

export function load(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(KEY);
    return raw ? migrate(JSON.parse(raw)) : emptyState();
  } catch (err) {
    console.warn('Could not read saved progress', err);
    return emptyState();
  }
}

/** Returns true on success, false if the browser refused to store the data. */
export function save(state, storage = globalThis.localStorage) {
  try {
    storage?.setItem(KEY, JSON.stringify(state));
    return true;
  } catch (err) {
    console.error('Could not save progress', err);
    return false;
  }
}

export function exportJSON(state) {
  return JSON.stringify({ app: 'lexis', exportedAt: new Date().toISOString(), ...state }, null, 1);
}

export function importJSON(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || !data.cards || !Array.isArray(data.log)) {
    throw new Error('This file is not a Lexis backup.');
  }
  delete data.app;
  delete data.exportedAt;
  return migrate(data);
}

export function clear(storage = globalThis.localStorage) {
  storage?.removeItem(KEY);
}
