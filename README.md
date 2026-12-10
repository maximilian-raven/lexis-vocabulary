# Lexis — advanced English vocabulary

A focused web app for growing your English vocabulary at **B2, C1 and C2** level. It schedules reviews with the FSRS spaced-repetition model, makes you retrieve every word actively, and shows clearly how your vocabulary grows.

**Live app:** https://maximilian-raven.github.io/lexis-vocabulary/

![A new word in a study session](docs/study.png)

## Use it on your iPhone

Lexis is a progressive web app, so it installs straight from Safari — no App Store needed.

1. Open https://maximilian-raven.github.io/lexis-vocabulary/ in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. Start Lexis from its icon. It opens full screen, without browser bars, and works offline.

On the phone, sessions run in a focus mode without the tab bar, and the buttons you need next (Continue, Show answer, the four ratings) stay at the bottom edge within thumb reach. Safari and the installed app keep their progress separately, so install first — or move progress with **Settings → Export backup / Import backup** (on iPhone, Export opens the share sheet, so you can save the file to Files or AirDrop it).

On Android, use Chrome's **Install app** option; on desktop, the install icon in the address bar.

## Features

- **About 400 words** (B2 132, C1 138, C2 135), each with a definition, two example sentences, common collocations and similar words
- **FSRS-5 scheduling**: every word has an estimated memory stability and difficulty and returns just before you would forget it; the target retention is adjustable (80–95 %)
- **Three exercise types that get harder as memory strengthens**: recognition (multiple choice), meaning recall (self-rated) and typed recall in a gap-fill sentence
- **Guess first**: new words appear in context and you infer the meaning before seeing it
- **Successive relearning**: forgotten words come back later in the same session until you get them right
- **Sort words you already know**, with a quick check so that "I know it" is not just a feeling
- **Your own sentences** for each word, saved on the word's page
- **Pronunciation for every word**: British and American IPA, a respelling with the stressed syllable in capitals (e.g. *ək-NOL-ij*), recordings by native speakers (Wikimedia Commons) with slow playback, **record yourself and compare**, a *Hear and spell* dictation exercise, and a guide to reading IPA with pitfalls for German speakers
- **Words in literature and history**: up to three verbatim passages per word from public-domain classics — novels, Shakespeare, poetry, essays, State of the Union addresses — with author, work, year and a line of context, shown beside the card (desktop) or below it (phone)
- **Statistics**: words started and mastered, expected recall right now, true retention against your target, streaks, daily reviews, a 14-day forecast, a study calendar, accuracy per exercise type, progress per level and the words that give you most trouble
- **Add your own words**, browse and search the whole list, pause or reset individual words
- Works offline once loaded (PWA), keyboard-driven, light and dark themes, responsive down to phone size
- **Private by design**: all progress lives in your browser's local storage. Export a JSON backup in Settings to keep it safe or move it to another device.

![Statistics](docs/statistics.png)

## Where the pronunciation and passages come from

Both are built by `scripts/` in GitHub Actions and committed to the repository, so the app works offline and needs no server.

- **IPA** comes from Wiktionary (CC BY-SA 4.0). For six words whose pronunciation depends on the part of speech (e.g. *attribute* as a verb) and six words without a Wiktionary transcription, the IPA is set by hand in `scripts/pronunciation-overrides.json`.
- **Recordings** are native-speaker recordings from Wikimedia Commons; each word page names the speaker and licence (CC BY-SA, CC BY, CC0 or public domain). The pipeline trims silence and normalises loudness with ffmpeg. Words without a recording fall back to the device's English voice.
- **Passages** are copied word for word from public-domain editions at Project Gutenberg (about 140 curated works, listed in `scripts/works.js`). Nothing is paraphrased or invented. A manual sense review (`scripts/passage-overrides.json`) keeps out passages that use an older or different meaning — *exploits* as deeds, *a novel* as a book, *tackle* as fishing gear. Some modern words (*benchmark*, *serendipity*) do not occur in older texts; for those the app says so instead of inventing a quotation.

## The method in brief

| Practice | What Lexis does | Evidence |
| --- | --- | --- |
| Spaced repetition | FSRS schedules each word at the edge of forgetting | Cepeda et al. (2006); Ye, Su & Cao (2022) |
| Retrieval practice | Every review is a question, never passive re-reading | Roediger & Karpicke (2006); Karpicke & Roediger (2008) |
| Receptive → productive knowledge | Exercises move from recognition to typed recall | Laufer & Goldstein (2004); Nation (2013) |
| Pretesting | Guess a new word's meaning from context before learning it | Kornell, Hays & Bjork (2009) |
| Successive relearning | Failed words repeat in-session, then are spaced again | Rawson & Dunlosky (2011) |
| Context and collocations | Example sentences and collocations for every word | Nation (2013) |
| Generation effect | Optional own sentence for each new word | Slamecka & Graf (1978) |
| Calibrated self-assessment | Automatic checking, suggested ratings, verified "known" words | Koriat & Bjork (2005) |
| Desirable difficulties | Interleaved levels and new words, effortful retrieval | Bjork & Bjork (2011) |
| Repeated encounters and habit | Daily limits, streaks, many spaced encounters per word | Webb (2007); Lally et al. (2010) |
| Spoken form and stress | IPA, stress respelling, native recordings, dictation | Nation (2013); Field (2005) |
| Shadowing | Record yourself and compare with the native speaker | Foote & McDonough (2017); Derwing & Munro (2015) |
| Varied contexts | Authentic passages from literature and speeches | Nation (2013); Webb (2007) |

Full references are on the app's **Method** page.

A note on the word list: the B2/C1/C2 labels are an editorial estimate based on frequency and typical use in advanced English. They are not taken from an official CEFR list such as the English Vocabulary Profile.

## How a word's status is defined

| Status | Meaning |
| --- | --- |
| Learning | memory stability under 7 days |
| Familiar | stability 7–21 days |
| Mastered | stability of 21 days or more |
| Already known | confirmed through the sorting check |

Stability is the number of days after which the chance of recalling the word has fallen to 90 %.

## Run it locally

No build step and no dependencies.

```bash
git clone https://github.com/maximilian-raven/lexis-vocabulary.git
cd lexis-vocabulary
npm start          # serves on http://localhost:8000 (uses Python's http.server)
npm test           # unit tests with Node's built-in test runner (Node 18+)
```

The app uses ES modules, so open it through a local server rather than as a `file://` page.

## Project structure

```
index.html            app shell
css/styles.css        all styles (light and dark themes)
js/app.js             views, routing and interaction
js/fsrs.js            FSRS-5 scheduler (pure functions)
js/session.js         session queue, exercise selection, review bookkeeping
js/grading.js         typed-answer checking (typos, word forms, British/American spelling)
js/stats.js           statistics derived from the review log
js/charts.js          dependency-free SVG charts
js/phonetics.js       IPA tokenising, syllabification and respelling
js/pronounce.js       recordings, device-voice fallback, record and compare
js/literature.js      the literature panel
data/pronunciation.json, audio/   generated IPA and recordings
data/passages.json    generated passages from the classics
scripts/              content pipeline (Wiktionary, Commons, Gutenberg) and its overrides
js/store.js           local storage, export and import
data/b2.js, c1.js, c2.js   word lists in a compact one-line-per-word format
tests/                unit tests
sw.js                 offline cache
```

### Adding words to the built-in list

Each line in `data/*.js` is one word:

```
word|pos|definition|example 1~example 2|collocation~collocation|synonym~synonym
```

`pos` is `v`, `n`, `adj` or `adv`. Mark the word inside each example with square brackets, e.g. `New data [corroborated] the hypothesis.` — the bracketed form is the answer in gap-fill exercises. Run `npm test` afterwards; it checks the format.

## Deployment

Every push to `main` runs the tests and deploys to GitHub Pages via `.github/workflows/deploy.yml`.

## Licence

MIT
