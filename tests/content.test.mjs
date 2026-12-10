import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPronunciation, normAccent, templatesIn, englishSection } from '../scripts/lib/wiktionary.js';
import { stripGutenberg, clean, sentences, formsOf, findForm, trimAround, scorePassage, wordCount } from '../scripts/lib/text.js';

const PAGE = `==English==
===Etymology===
From Latin.

===Pronunciation===
* {{a|UK}} {{IPA|en|/əkˈnɒl.ɪd͡ʒ/}}
* {{IPA|en|/əkˈnɑ.lɪd͡ʒ/|a=GA}}
* {{audio|en|LL-Q1860 (eng)-Vealhurl-acknowledge.wav|a=Southern England}}
* {{audio|en|En-us-acknowledge.ogg|Audio (US)}}
* {{audio|en|En-us-acknowledged.ogg|Audio (US)}}

===Verb===
{{en-verb}}

==French==
===Pronunciation===
* {{IPA|fr|/a/}}
`;

const HETERONYM = `==English==
===Pronunciation===
* {{q|noun}} {{IPA|en|/ˈæt.ɹɪ.bjuːt/}}
* {{q|verb}} {{a|RP}} {{IPA|en|/əˈtɹɪb.juːt/}}
* {{q|verb}} {{a|GA}} {{IPA|en|/əˈtɹɪb.jut/}}
* {{audio|en|En-us-attribute-noun.ogg|a=US}}
* {{audio|en|En-us-attribute-verb.ogg|a=US}}

===Noun===
===Verb===
`;

const ETYM = `==English==
===Etymology 1===
====Pronunciation====
* {{IPA|en|/dɪˈlɪb.ə.ɹət/|a=UK}}
====Adjective====
===Etymology 2===
====Pronunciation====
* {{IPA|en|/dɪˈlɪb.ə.ɹeɪt/|a=UK}}
* {{audio|en|En-uk-deliberate (verb).ogg|a=UK}}
====Verb====
`;

test('accent labels map to UK, US or other', () => {
  assert.equal(normAccent('UK'), 'uk');
  assert.equal(normAccent('Received Pronunciation'), 'uk');
  assert.equal(normAccent('Southern England'), 'uk');
  assert.equal(normAccent('GA'), 'us');
  assert.equal(normAccent('General American English'), 'us');
  assert.equal(normAccent('California'), 'us');
  assert.equal(normAccent('Australia'), 'other');
  assert.equal(normAccent('non-æ-raising'), 'us');
  assert.equal(normAccent('cot–caught merger'), 'us');
  assert.equal(normAccent('something unknown'), null);
  assert.equal(normAccent(''), null);
});

test('template parsing handles positional and named parameters', () => {
  const [t] = templatesIn('* {{IPA|en|/a/|/b/|a=UK}}');
  assert.equal(t.name, 'IPA');
  assert.deepEqual(t.pos, ['en', '/a/', '/b/']);
  assert.equal(t.named.a, 'UK');
  assert.ok(!englishSection(PAGE).includes('fr|'));
});

test('IPA and recordings are taken per accent from the English section', () => {
  const r = extractPronunciation(PAGE, 'acknowledge', 'verb');
  assert.equal(r.ipa.uk, '/əkˈnɒl.ɪd͡ʒ/');
  assert.equal(r.ipa.us, '/əkˈnɑ.lɪd͡ʒ/');
  assert.equal(r.audio.uk[0].file, 'LL-Q1860 (eng)-Vealhurl-acknowledge.wav');
  assert.deepEqual(r.audio.us.map((a) => a.file), ['En-us-acknowledge.ogg'], 'inflected form must be ignored');
});

test('newer accent syntax {{a|en|UK}} and a=UK,US lists are understood', () => {
  const page = `==English==
===Pronunciation===
* {{a|en|UK}} {{IPA|en|/ˈzaɪt.ɡaɪst/}}
* {{IPA|en|/ˈsæŋ.ɡwɪn/|a=UK,US}}
* {{IPA|en|/ˈplain/}}
* {{enPR|plān|a=GA}}, {{IPA|en|/ˈpleɪn/}}
* {{audio|en|en-us-word-adj.ogg|a=US}}
`;
  const r = extractPronunciation(page, 'word', 'adjective');
  assert.equal(r.ipa.uk, '/ˈzaɪt.ɡaɪst/');
  assert.equal(r.ipa.us, '/ˈsæŋ.ɡwɪn/');
  assert.equal(r.ipa.gen, '/ˈplain/');
  assert.notEqual(r.ipa.us, '/ˈpleɪn/', 'first US transcription wins');
  assert.equal(r.audio.us[0].pos, 'adjective');
  assert.equal(extractPronunciation(page, 'word', 'verb').audio.us.length, 0, 'an adjective recording is not used for a verb');
});

test('heteronyms use the pronunciation of the right part of speech', () => {
  const v = extractPronunciation(HETERONYM, 'attribute', 'verb');
  assert.equal(v.ipa.uk, '/əˈtɹɪb.juːt/');
  assert.equal(v.ipa.us, '/əˈtɹɪb.jut/');
  assert.deepEqual(v.audio.us.map((a) => a.file), ['En-us-attribute-verb.ogg']);
  const d = extractPronunciation(ETYM, 'deliberate', 'adjective');
  assert.equal(d.ipa.uk, '/dɪˈlɪb.ə.ɹət/');
  assert.equal(d.audio.uk.length, 0, 'the verb recording must not be used for the adjective');
});

test('Gutenberg header and footer are removed; markup is cleaned', () => {
  const raw = 'Header\n*** START OF THE PROJECT GUTENBERG EBOOK X ***\nBody text.\n*** END OF THE PROJECT GUTENBERG EBOOK X ***\nLicence';
  assert.equal(stripGutenberg(raw).trim(), 'Body text.');
  assert.equal(clean('It was _very_ odd--quite odd [Illustration: a cat] indeed .'), 'It was very odd—quite odd indeed.');
});

test('sentence splitting respects abbreviations and keeps verse lines', () => {
  const s = sentences('Mr. Darcy bowed. Elizabeth smiled at him! Was it Dr. Watson? Yes.');
  assert.deepEqual(s, ['Mr. Darcy bowed.', 'Elizabeth smiled at him!', 'Was it Dr. Watson?', 'Yes.']);
  const v = sentences('To be, or not to be, that is the question:\nWhether ’tis nobler in the mind to suffer.\nAy, there’s the rub.');
  assert.equal(v.length, 2);
  assert.ok(v[0].includes('\n'));
});

test('word forms and whole-word matching', () => {
  assert.deepEqual(formsOf('comply', 'verb').sort(), ['complied', 'complies', 'comply', 'complying']);
  assert.deepEqual(formsOf('mitigate', 'verb').sort(), ['mitigate', 'mitigated', 'mitigates', 'mitigating']);
  assert.deepEqual(formsOf('vague', 'adjective'), ['vague']);
  assert.ok(formsOf('hypothesis', 'noun', ['hypotheses']).includes('hypotheses'));
  assert.deepEqual(findForm('He was complacent.', ['complacent']), [7, 17]);
  assert.equal(findForm('His self-complacency grew.', ['complacent']), null);
  assert.equal(findForm('vaguely', ['vague']), null);
});

test('long passages are trimmed around the word at clause boundaries', () => {
  const long = 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife, and this was said very often, in many houses, by many people, for many years, in many towns and villages of the county, without anyone ever doubting it.';
  const span = findForm(long, ['acknowledged']);
  const r = trimAround(long, span, 24);
  assert.ok(wordCount(r.text) <= 30);
  assert.equal(r.text.slice(r.span[0], r.span[1]), 'acknowledged');
  const verse = 'Line one is here\nLine two is here\nThe word mitigate is here\nLine four is here\nLine five is here\nLine six is here';
  const vr = trimAround(verse, findForm(verse, ['mitigate']), 14);
  assert.equal(vr.text.slice(vr.span[0], vr.span[1]), 'mitigate');
  assert.ok(vr.text.startsWith('… '));
});

test('scoring prefers readable sentences and rejects junk', () => {
  assert.ok(scorePassage('She acknowledged that the plan had failed and that a new one was needed.') > 0);
  assert.equal(scorePassage('Short one.'), -Infinity);
  assert.equal(scorePassage('This eBook is for the use of anyone anywhere, see Project Gutenberg for details of the licence.'), -Infinity);
});

/* ---------------- respelling ---------------- */
import { respell, normalizeIPA, tokenize } from '../js/phonetics.js';

test('IPA is respelled with the stressed syllable in capitals', () => {
  assert.equal(respell('/əkˈnɒl.ɪd͡ʒ/'), 'ək-NOL-ij');
  assert.equal(respell('/ˌʌn.ɪˈkwɪv.ə.kəl/'), 'un-i-KWIV-ə-kəl');
  assert.equal(respell('/ˈsæŋ.ɡwɪn/'), 'SANG-gwin');
  assert.equal(respell('/juːˈbɪk.wɪ.təs/'), 'yoo-BIK-wi-təs');
  assert.equal(respell('/ɪˈfɛm(ə)ɹəl/'), 'i-FEM-ə-rəl');
  assert.equal(respell('/kəˈɹɒb.ə.ɹeɪt/'), 'kə-ROB-ə-rayt');
  assert.equal(respell('/ˈaɪ.kən/'), 'EYE-kən');
  assert.equal(respell('/ˈvɪvɪd/'), 'VIV-id', 'a stressed short vowel keeps the following consonant');
});

test('IPA normalisation handles tie bars, length marks and optional r', () => {
  assert.equal(normalizeIPA('/ˈfɑː(ɹ)/', { rhotic: false }), 'ˈfɑː');
  assert.equal(normalizeIPA('/ˈfɑː(ɹ)/'), 'ˈfɑːɹ');
  assert.deepEqual(tokenize('d͡ʒ'.replace('͡', '')), ['dʒ']);
  assert.equal(respell(''), '');
});

import { authorText } from '../scripts/fetch-passages.mjs';

test('editors\' prefaces and back matter are cut from the author\'s text', () => {
  const body = 'PREFACE\n\nThis Swiftian quality appears in the present novel.\n\nChapter I.\n\nIt is a truth universally acknowledged.\n\n' + 'More text here. '.repeat(40) + '\n\nTHE END\n\nNOTES\n\nAn editor wrote this.';
  const t = authorText(body, {});
  assert.ok(!t.includes('Swiftian'));
  assert.ok(t.includes('universally acknowledged'));
  assert.ok(!t.includes('editor wrote'));
  const w = authorText('WALDEN text.\n\nON THE DUTY OF CIVIL DISOBEDIENCE\n\nOther essay.', { endAt: '^\\s*ON THE DUTY OF CIVIL DISOBEDIENCE' });
  assert.ok(!w.includes('Other essay'));
});
