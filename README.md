<div align="center">

# 𝄐 Fermata · פרמטה

**A free piano practice app that listens to you and waits until you play the right notes.**

Real sheet music, both hands, chords. Runs in the browser on a tablet, phone or computer.

**[▶ Open Fermata](https://oribraverman.github.io/fermata/)**

<img src="docs/practice.png" alt="Practising the Moonlight Sonata: the current notes are highlighted in the score and on the keyboard, with finger numbers" width="860">

</div>

<div dir="rtl">

### בעברית

פרמטה היא אפליקציית תרגול פסנתר חינמית שעובדת בדפדפן, גם בטאבלט. היא מציגה תווים אמיתיים לשתי הידיים, מקשיבה לפסנתר שלך דרך המיקרופון או כבל MIDI, ומחכה עד שתנגן את הצליל או האקורד הנכון. על המקלדת שבמסך מסומנים הקלידים הבאים, כל אחד עם מספר האצבע המומלצת. בספרייה 197 יצירות ושירים, מבארוק ועד רגטיים, ומשירי עם מכל העולם ועד שופן, ליסט ורחמנינוב, ואפשר גם לייבא קבצים משלך. היא זוכרת באילו תיבות אתה נתקע, ופותחת עליהן לולאה שמאיצה לבד ככל שאתה משתפר. יש בה גם תרגול סולמות וארפג'ו עם האצבוע הסטנדרטי, אימון קריאת תווים במפתח פה ובמפתח סול, ושיעורי תאוריה של המוזיקה בעברית ובאנגלית.

</div>

## What it does

- **Wait mode, with chords.** The score stops at every note or chord until you play all of it, then moves on.
- **Listens to an acoustic piano** through the device microphone, or reads a digital piano over **MIDI** (Chrome, Edge, Android). You can also tap the on-screen keys.
- **Real notation** for both staves (rendered with [Verovio](https://www.verovio.org)). The current notes are highlighted, and the page turns by itself.
- **Fingering everywhere.** It shows the editor's fingering when the score has it, and works out a fingering when it doesn't.
- **Tempo mode (בקצב):** after a one-bar count-in, the score moves on by itself at the speed you choose (−/+ in 5% steps), with a metronome and the other hand playing along. The coming notes fall onto their keys above the keyboard, each as long as it's held, in its hand's colour and with its finger, so you always see what's next. You hear whether each note was on time, early or late. Notes turn green or red in the score, and you get an on-time score at the end. Works with loops, for one passage at a time.
- **Practice tools:** hands separately (the other hand plays along), loop any range of bars, listen to a passage at any speed on a sampled concert grand, and tap any note in the score to start there.
- **Hard bars:** it remembers the bars where you hit wrong keys, got stuck or missed notes, marks them in the score, and offers to loop them in one tap. Play a bar cleanly a few times and it drops off the list.
- **Speed ladder:** the Loop button opens a strip with the bars, your hard bars, and *Practice with speed-up*. The loop then goes round by itself: 5% faster after a clean round (90% on time), slower after a rough one, with each step on a ladder up to full speed.
- **Practice log:** minutes today and this week, days in a row, and the fastest speed at which you played each piece in time. Kept only in your browser.
- **Scales and arpeggios:** major, natural, harmonic and melodic minor, and chromatic scales, and major and minor arpeggios, in every key on the circle of fifths. Practise one hand or both, over one or two octaves, with the standard fingering for each key, in the same wait mode as the pieces.
- **Note-reading drill:** a note appears on the staff (bass, treble or both) and you play it. There are no hints on the keyboard, and the right key lights up only after two wrong tries. It tracks your average time per note, and it's the fastest way to get fluent in the bass clef.
- **Music theory lessons** in English and Hebrew, 14 of them, from the bass clef to seventh chords, cadences, left-hand patterns, polyrhythm, pedalling and how to practise. Each comes with notation examples you can listen to and a short self-check.
- **197 pieces built in**, from easy to virtuoso, by level and by style: Baroque, Classical, Romantic, Impressionist and modern, ragtime, early blues and tango, études (Czerny, Burgmüller, Duvernoy, Chopin), holiday songs, and folk songs from Ireland, Japan, China, Korea, France, Russia and the Jewish tradition.
- **A cover for every piece**, drawn from its own opening like a music-box disc: time goes around, pitch goes outwards, each hand has its colour, and the background comes from the key. The part you have already practised lights up, and the practice screen takes the piece's colour.
- **Bring your own scores:** MusicXML (`.musicxml`, `.mxl`, e.g. exported from MuseScore), Humdrum (`.krn`), MEI or ABC. Imported files stay in your browser.
- Remembers where you stopped in each piece. Each piece has its own link, e.g. [`#chopin-prelude-4`](https://oribraverman.github.io/fermata/#chopin-prelude-4).

<table><tr>
<td><img src="docs/library.png" alt="The library: every piece has a cover drawn from its own notes, on a shelf for each style" width="540"></td>
<td><img src="docs/loop.png" alt="A loop on a phone: the bars, your hard bars, and the speed-up button" width="200"></td>
</tr></table>

## Getting started

1. Open **[oribraverman.github.io/fermata](https://oribraverman.github.io/fermata/)** on the device next to your piano. On a tablet, *Add to Home Screen* makes it feel like an app.
2. Pick a piece and press **האזנה** (Listen). Allow microphone access.
3. Play the highlighted keys. Blue is the right hand and green is the left, and the number on each key is the finger to use.

If notes aren't picked up, raise **רגישות** (sensitivity) in settings ⚙. If it reacts to noise, lower it. A digital piano connected by USB/MIDI is detected automatically and is always exact.

## How the listening works

Recognising several notes at once from a microphone is hard in general. Fermata makes it tractable by using what it already knows: **the notes you are supposed to play next**.

Every 25 ms it takes an 8192-point FFT of the microphone signal and computes a *salience* for each of the 88 keys: a weighted sum of the spectrum at that key's first 16 harmonics, allowing for piano-string inharmonicity. Partials too close together to tell neighbouring keys apart are down-weighted.

A key counts as **struck** when either:
- it becomes a spectral peak, louder than both semitone neighbours and well above the noise floor; or
- it was already sounding and jumps again together with a broadband attack (a repeated note).

For the keys the score expects, the check is score-informed. A key's neighbours are judged only on partials that the other notes of the chord can't explain, so D3 + F4 sounding together don't mask A3 through the "missing fundamental" B♭. A wait-mode judge accepts the step once every expected key has been struck within 400 ms. Notes played slightly ahead are kept for the next step, so fast passages don't get stuck.

The detector was tuned against real Salamander grand-piano recordings, rendered with room reverb and noise (`test/harness.html`). Triads in both hands, repeated notes and chords, a melody over a held bass, and a noisy, reverberant room are all recognised, and wrong chords are rejected.

It keeps up with scales and Alberti basses at 6 notes a second from C2 up, and it doesn't take a repeated bass note for the octave above it.

**Known limits:** very fast octave tremolos, and broken chords faster than about 6 notes a second over notes that still ring, can need a note played again. A chord with a semitone clash over a ringing low bass can be accepted with one wrong note. A MIDI connection has none of these problems.

## Under the hood

Plain HTML/JS modules with no build step. Verovio and the piano samples load from CDNs.

| File | |
|---|---|
| `index.html` | the app shell and styles |
| `js/app.js` | library, practice screen, wait-mode flow, playback, settings |
| `js/engine.js` | FFT, harmonic salience, onset detector, wait-mode judge |
| `js/score.js` | score → practice steps via Verovio's timemap and MEI (pitches, ties, grace notes, 8va lines, fingering, bars) |
| `js/fingering.js` | automatic fingering: dynamic programming over a Parncutt-style hand-span cost model |
| `js/audio.js` | sampled grand piano, microphone capture, Web MIDI |
| `js/cover.js` | the covers: reads the opening notes and the key, and draws the disc |
| `js/progress.js` | hard bars and the practice log |
| `js/scales.js` | scales and arpeggios (spelling, key signatures, standard fingerings) and reading drills, generated as MusicXML |
| `js/lessons.js` | the theory lessons: Hebrew and English text, ABC notation examples, self-check questions |
| `library/` | the 197 pieces plus `catalog.json` (titles in Hebrew and English, level, style, source, licence) and `covers.json` (made by `tools/covers.mjs`) |

### Run locally

Any static server works. The microphone needs `localhost` or https.

Scores you can't publish (modern songs under copyright) can go in `local/`, which git ignores. Run `node tools/local-catalog.mjs` after adding files, and they appear in the library, tagged מקומי, only on that computer.

```bash
npx serve .
```

### Tests

```bash
node test/fingering.test.mjs
node test/progress.test.mjs
node test/cover.test.mjs
```

```bash
npm i --prefix /tmp/vrv verovio@6.3.0
VEROVIO_DIR=/tmp/vrv node test/score.test.mjs
VEROVIO_DIR=/tmp/vrv node test/library.test.mjs
VEROVIO_DIR=/tmp/vrv node test/scales.test.mjs
VEROVIO_DIR=/tmp/vrv node test/lessons.test.mjs
```

After adding a piece to the catalog, run `VEROVIO_DIR=/tmp/vrv node tools/covers.mjs` to give it a cover; `cover.test.mjs` fails until you do.

`scales.test.mjs` checks spelling (E♯ in F♯ major, B♯ in C♯ minor), the sounding pitches through Verovio, and the standard fingerings, and loads all 183 scale and arpeggio exercises plus the reading drills.

`lessons.test.mjs` checks that the two languages match, that every notation example has the intended pitches and full bars, and that quiz answers and links are valid.

`library.test.mjs` loads every piece (`library.test.mjs 0/4` … `3/4` runs it in four parallel parts) and checks the fast pitch extraction against Verovio's own MIDI output (42,181 notes, 0 mismatches). The automatic fingering is checked against standard fingerings for scales, five-finger positions, triads and octaves. Open `test/harness.html` through a local server to run the microphone detector on rendered piano audio.

## Credits and licences

The code is [MIT licensed](LICENSE). The scores and samples below keep their own licences.

- **Scores:** 178 pieces are CC0 or public domain, from the [PDMX](https://zenodo.org/records/15571083) dataset of MuseScore public-domain scores (only scores without a licence conflict). For nine of them, the traditional or public-domain melody comes from there and the simple left hand was written for Fermata. 12 are CC BY-NC-SA 4.0, from the [ASAP](https://github.com/fosfrancesco/asap-dataset) dataset. 7 Humdrum files are CC BY-NC-SA 4.0 from [Craig Sapp](https://github.com/craigsapp)'s repositories. The exact source and licence of every piece are in `library/catalog.json` and shown in the app.
- **Piano sound:** Salamander Grand Piano by Alexander Holm, CC BY 3.0, served by [Tone.js](https://tonejs.github.io/).
- **Notation engraving:** [Verovio](https://www.verovio.org) (LGPL-3.0).
- **Font:** Rubik (SIL OFL), via Google Fonts.
