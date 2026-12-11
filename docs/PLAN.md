# Implementation plan: a song library

## Goal

A TypeScript library that reads songs written in a **superset of LilyPond syntax** and shows them in six views:

1. notation with chords,
2. tablature (e.g. guitar): since 2026-12-11 part of view 1, shown or hidden,
3. notation with lyrics (optionally with note names in noteheads): since 2026-12-11 part of view 1, with chord names and lyrics each shown or hidden,
4. lyrics only, with sections,
5. lyrics with chords,
6. chords (lead sheet: rhythm, `%`, bar numbers): since 2026-12-11 replaced by the chart view (the `slashes`/`simile` options remain).

The library should be interactive and customisable. A GUI editor that changes the source text comes later.

## Decisions

- **Format:** LilyPond syntax for notes, chords and lyrics, plus extensions:
  - `\part "VERSE 1" { … }`: a song part (`\section` is already taken in LilyPond 2.24),
  - `\chordlyrics { [Gm7]First [F/A]line … }`: chords woven into the lyrics (ChordPro style), for songs without a written melody,
  - `\form { INTRO "VERSE 1" CHORUS … }`: performance order.
- **Language:** plain TypeScript, no framework; all code runs client-side and offline.
- **Platforms:** web and Tauri (desktop and mobile, WebView).
- **App framework: React** (decision 2026-12-11). The core stays framework-free; React support is a thin optional layer (`calla/react`).
- **We do not write our own engraving engine.** Views 4 and 5 we render ourselves. Views 1, 2, 3 and 6 are drawn by Verovio (chosen after the spike, `docs/spike-results.md`).
- **Playback:** our own simple Web Audio synth, played straight from the model (melody + chords). No soundfont and no dependencies; real instrument sounds only when needed.
- **No local LilyPond install.** If it is needed for PDF printing, it goes into Docker or a Tauri sidecar (desktop only).
- **The text is the source of truth.** The GUI editor only produces text changes, so undo/redo and code ↔ notation sync come for free.

## Format example

```lilypond
\version "2.24.0"
\header { title = "Example song"  arranger = "Arranger"  tempo = 150 }
global = { \key bes \major \time 4/4 }

\part "INTRO" {
  \chords { g4.:m7 f8/a~ f2/a | bes2 bes:maj7/d | … }
  \melody \relative c' { bes4. c8~ c2 | d4 f a bes | … }
  \lyrics { Ooo }
}

\part "VERSE 1" {
  \chordlyrics { [Gm7]First [F/A]line [Bb]of the [Bb2/D]verse [Eb2] goes on here }
}

\form { INTRO "VERSE 1" "PRE-CHORUS 1" CHORUS INTERLUDE }
```

## Architecture

```
text ─▶ parser ─▶ MODEL (parts, bars, melody, chords, lyrics, source positions)
                      ├─▶ text/       views 4 and 5 (our own, HTML + CSS variables)
                      ├─▶ notation/   views 1, 2, 3 and 6 (adapter to the engraving engine, loaded lazily)
                      ├─▶ codemirror/ highlighting, lint, click note ↔ code
                      └─▶ export/     .ly for real LilyPond (optional)
```

- One package with entry points `core`, `text`, `notation` and `codemirror`.
- The engraving engine is a `peerDependency`. Fonts, soundfont and WASM are bundled locally, no CDN.
- The API is pure functions (`parse`, `renderChordLyrics`) plus classes with `mount`/`destroy` and events (`NotationView`):

```ts
const { song, diagnostics } = parse(source);
el.innerHTML = renderChordLyrics(song, { transpose: 2 });
const view = new NotationView(el, { mode: "tab" });
view.setSong(song);
view.on("select", (node) => node.src); // { from, to } in the source text
view.destroy();
```

- Development playground: Vite + plain TS.

## Stages

| # | Stage | Result | Done when… |
|---|---|---|---|
| 0 | **Engraving engine spike**: Vite + plain TS, alphaTab vs Verovio, 3 hand-written examples | a comparison table and a decision | we know which engine gives tablature, note names in noteheads, slashes with `%`, sections, click → id, styling, size and Safari/WebKit support |
| 1 | **Format spec** `docs/format.md` (can run in parallel with 0) | the list of supported syntax and extensions, example songs as files | every element of the examples can be written |
| 2 | **Parser + model** (`core`) | `parse(text) → { song, diagnostics }`, every node has `{ from, to }` | tests on the example songs pass, errors have positions |
| 3 | **Text views** (`text`) | views 4 and 5, transposition, options, CSS variables | they look like the reference images |
| 4 | **Notation adapter** (`notation`) | views 1, 2, 3 and 6 through the chosen engine, playback | a click on a note returns the model node |
| 5 | **Text editor** (`codemirror`) | highlighting, lint from diagnostics, click on a note selects the code and vice versa | in the playground, code and preview update live |
| 6 | **GUI editing** | changing pitch, rhythm, chords and lyrics with mouse, keyboard and touch, as text changes | editing under `\relative` does not move the following notes (test) |
| 7a | **React adapter** (`calla/react`, `calla/react/editor`), decision 2026-12-11: React 18 and 19 | hooks `useSong`, `usePlayback`; components `<ChordLyrics>`, `<Lyrics>`, `<Notation>`, `<CallaEditor>`; `editText()` in core; no all-in-one workspace component (that is the app's job) | text components render with `renderToString` (test); notation, editing and editor work in a React playground page |
| 7b | **Later** | apps (web, Tauri; in the separate calla-apps repo); `.ly` → PDF export postponed (decision 2026-12-11); tablature: two voices at once (melody + bass, as in MuseScore), smarter automatic string choice (prefer open strings) | |

Tests: `node --test` on the `.calla` files in `examples/`, no test framework.

## Platform requirements (web + Tauri)

- No dependency on Node.js or a server in the library code.
- The engraving engine is loaded lazily (alphaTab about 1–2 MB, Verovio several MB of WASM). Text views work without it.
- `core` and `text` also work without a DOM (SSR, tests).
- Touch interactions (tap, long press), not just the keyboard.
- iOS: audio starts only after a user gesture.

## Risks

- **The engraving engine may not cover everything** (note names in noteheads, chord charts with `%`). Plan B: view 6 as our own bar grid in HTML/SVG.
- **Aligning chords to lyrics** when there is both a melody and `\chordlyrics`. The precedence rule has to be set in the spec (stage 1).
- **`\relative` in GUI editing:** changing one note's octave moves the following ones, so an edit must recompute the next note's `'`/`,`.
- **Bundle size on mobile:** lazy loading of the engraving engine.
