# The calla format: specification v0.1 (draft)

## Principles

1. **The base is LilyPond 2.24.** A fragment written in LilyPond syntax means the same here as it does in LilyPond.
2. **We support a subset** (see "Supported LilyPond syntax"). Other LilyPond commands produce an "unsupported" warning and are skipped, but the rest of the file still renders.
3. **There are few extensions:** `\part`, `\like`, `\chordlyrics`, `\form`, and the rule "a new line = a new lyrics line". Export to plain LilyPond turns them into standard constructs.
4. **Appearance is not format.** Chord naming (Gm7 / G-7 / g7), sizes, colours, note names in noteheads and the choice of view are renderer options.
5. A file can use one of two styles:
   - **classic LilyPond** (`\score { << … >> }`), treated as a single unnamed part,
   - **song style**, with `\part` sections.

## Song style: example

```lilypond
\version "2.24.0"

\header {
  title = "Example song"
  poet = "Lyricist"
  composer = "Composer"
  arranger = "Arranger"
  capo = 0
}

global = { \key bes \major \time 4/4 \tempo 4 = 150 }

\part "INTRO" {
  \chords { g4.:m7 f8/a~ f2/a | bes2 bes:maj7/d | es1:sus2 | s1 }
  \melody \relative c' { bes4. c8~ c2 | d4 f a bes | g1 | r1 }
  \lyrics { Ooo }
}

\part "VERSE 1" {
  \chords {
    g4.:m7 f8/a~ f4./a bes8~ | bes2 bes:sus2/d | es1:sus2 | s1 |
    g4.:m7 f8/a~ f4./a bes8~ | bes2 bes:sus2/d | es1:sus2 | s1
  }
  \chordlyrics {
    [Gm7]First line of [F/A]verse [Bb]number one [Bb2/D]here [Eb2]
    [Gm7]Second line of [F/A]verse [Bb]number one [Bb2/D]too [Eb2]
  }
}

\part "VERSE 2" \like "VERSE 1" {
  \chordlyrics {
    [Gm7]First line of [F/A]verse [Bb]number two [Bb2/D]here [Eb2]
    [Gm7]Second line of [F/A]verse [Bb]number two [Bb2/D]too [Eb2]
  }
}

\part "CHORUS" {
  \chordlyrics {
    [Cm7]Chorus [Bb/D]first [Eb]line [Fsus4]and [F]on
  }
}

\form { INTRO "VERSE 1" CHORUS "VERSE 2" CHORUS CHORUS }
```

## File structure

| Element | Meaning | Notes |
|---|---|---|
| `\version "2.24.0"` | LilyPond syntax version | required, as in LilyPond |
| `\language "…"` | note names (`nederlands` by default, `deutsch`, `english`…) | applies to notes and `\chordmode`, **not** to `\chordlyrics` |
| `\header { … }` | metadata | see "Header fields" |
| `name = { … }` | variable | used as `\name`; names are best made of letters only |
| `global = { … }` | a variable with a special meaning: key, time signature and tempo at the start of every part | a convention, not a new keyword |
| `\part "Name" { … }` | a song part **(extension)** | see below |
| `\form { … }` | performance order **(extension)** | without `\form`, parts follow file order |
| `\score { … }` | classic style | a single unnamed part |
| `%`, `%{ %}` | comments | |

### Header fields

All fields are valid LilyPond (LilyPond accepts any field in `\header`).

| Field | Meaning |
|---|---|
| `title`, `subtitle` | title, subtitle |
| `poet` | lyricist |
| `composer` | composer |
| `arranger` | arranger |
| `copyright` | copyright |
| `capo` | capo fret (a number) |
| `tuning` | tuning: `"standard"`, `"drop-d"` or the string pitches, e.g. `"e, a, d g b e'"` |
| others | kept in the model metadata; renderers may show them |

## Extensions

### `\part "Name" { … }`: a song part

The name is any text: `"VERSE 1"`, `"PRE-CHORUS 1"`, `CHORUS`. Quotes are needed for spaces and dashes.
Only these blocks are allowed inside, in any order, each optional:

| Block | Contents | Syntax |
|---|---|---|
| `\chords { … }` | chords with rhythm (for the chart and alignment with the melody) | LilyPond `\chordmode` |
| `\melody { … }` | melody (for notation, tablature, MIDI) | LilyPond music, including `\relative` |
| `\lyrics { … }` | lyrics under the melody; **each further `\lyrics` is another verse** under the same melody | LilyPond `\lyricmode` |
| `\chordlyrics { … }` | lyrics with chords inline in brackets, when there is no melody | see below |

The contents of `global` are inserted at the start of every part. A part can change the key or time signature at its own start (`\melody { \key g \major … }`).

### `\like "Other part"`: inheritance

`\part "VERSE 2" \like "VERSE 1" { … }` copies all blocks from "VERSE 1", and the blocks given in braces replace them. The typical case is the same music with different lyrics.
Blocks are replaced whole, not merged. Giving `\lyrics` replaces all verses of the original.

### `\chordlyrics { … }`: lyrics with chords (ChordPro style)

```
[Gm7]First line of [F/A]ver[Bb]se
```

- `[Chord]` sits **above the character that follows it**. It may fall inside a word.
- A chord at the end of a line (with no text after it) is drawn after the last word.
- A line of chords only, e.g. `[Gm7] [F/A] | [Bb]`, is a chord line (e.g. in an intro). `|` is then a bar line.
- **Chord names are human-readable** and independent of `\language`: `C`, `Am`, `F#m7`, `Bb2/D`, `Ebmaj7`, `Fsus4`, `Gm7b5`, `C/E`.
  Grammar: `root [#|b] [quality] [/bass]`, where root and bass are `A–G`, and the quality is any sequence of: `m`, `maj`, `min`, `dim`, `aug`, `sus`, `add`, `+`, `-`, digits, `b`, `#`, `(`, `)`.
  The parser recognises the root, bass and quality. An unrecognised quality is not an error: it stays as text, with a warning. Transposition still works, because it only changes the root and bass.

### `\form { … }`: performance order

A list of part names, with repeats. Names without spaces can be written without quotes.
Text views and the chart follow `\form`. A part used a second time is shown as a short label by default (e.g. "CHORUS"); renderers have an "expand all" option.

### The line rule

In `\lyrics` and `\chordlyrics`, **a newline in the source means a new line in the text views.** Notation views ignore it.
This is the only place where whitespace matters (in LilyPond a newline means nothing).

## Aligning chords and lyrics

This applies to the "lyrics with chords" view, i.e. which syllable a chord sits above.

1. **The part has `\chordlyrics`:** it decides. The explicit form wins.
2. **The part has `\melody` + `\lyrics` + `\chords`:** alignment by time. The chord sits above the syllable whose note sounds when the chord starts. If there is a rest at that moment, the chord sits before the next syllable.
3. **The part has `\chords` + `\lyrics` but no melody:** an error. Alignment is impossible; use `\chordlyrics`.
4. If both `\chordlyrics` and `\chords` are present and their chord sequences differ in root or bass, the parser reports a warning. The quality is not compared, because the same chord is often written differently (`Bb2` / `bes:sus2`).

The chart takes the chord rhythm from `\chords`. Without `\chords` it shows the `\chordlyrics` chords without rhythm (one per bar, in order).

## Supported LilyPond syntax (v0.1)

| Area | Supported |
|---|---|
| Notes | pitch `c d e f g a b`, `is`/`es` accidentals (and doubles), `'`/`,` octaves, `\relative`, `\transpose` |
| Rhythm | `1 2 4 8 16 32`, dots, duration carry, `r`, `R1`, `s`, `~`, `\tuplet 3/2 { }`, `\partial` |
| Note chords | `<c e g>4` |
| Articulation | `( )` slur, `[ ]` beam, `-.` `->` `--`, `\fermata`, dynamics `\p \f \mf \< \! \>` |
| Bar structure | `\key`, `\time`, `\clef`, `\tempo`, `\bar`, `\repeat volta n { }` + `\alternative`, `\mark`, `\break` (line breaks in the chart view; without one: 4 bars per line; at the end of a part: the whole part on one line; a line longer than `barsPerLine`, 4 by default, is split into even lines) |
| Text above/below | `^"text"`, `_"text"` on a note or chord (e.g. `^"build up"`) |
| Chords | `\chordmode` / `\chords`: root, `/bass`, modifiers `m 7 maj7 m7 dim dim7 aug sus2 sus4 6 9 11 13` |
| Lyrics | `\lyricmode` / `\lyrics`: `--`, `__`, `_`, quotes, `\lyricsto`, `\addlyrics` |
| Tablature | string number on a note: `c\5` (LilyPond syntax); the fret is computed from the tuning |
| Classic style | `\score { << \new ChordNames …  \new Voice = "x" …  \new Lyrics \lyricsto "x" … >> }`, `\layout {}`, `\midi {}` |

**Not supported in v0.1** (a warning, then skipped): Scheme (`#…`, `$…`), `\override`, `\set`, `\with`, complex `\markup`, multiple voices `<< { } \\ { } >>`, multiple staves (e.g. piano), `\grace`, `\include`.

## Diagnostics

Every message has a source position (`from`, `to`), a severity and a message:

| Severity | Examples |
|---|---|
| `error` | unclosed bracket, unknown note, `\like` to a part that does not exist, `\lyrics` without a melody |
| `warning` | unsupported command, bar check failed, different chords in `\chords` and `\chordlyrics`, unrecognised chord quality |

An error in one part does not stop the other parts from rendering.

## Export to plain LilyPond

| Extension | After export |
|---|---|
| `\part "X"` | the parts' music joined in `\form` order, with `\sectionLabel "X"` and `\section` at the boundary |
| `\like` | expanded (contents copied) |
| `\form` | the joining order |
| `\chordlyrics` | cannot be written as notation without a melody: skipped with a warning (chords stay if there is `\chords`) |
| `capo`, `tuning` fields | stay in `\header`; `tuning` also becomes `stringTunings` for `TabStaff` |

## Examples

- `examples/itsy-bitsy-spider.calla`: classic style, melody, chords and lyrics (a traditional nursery rhyme).
- `examples/guitar-scale.calla`: a melody with string numbers, i.e. tablature.
- `examples/song-structure.calla`: song style with parts, `\like`, `\chordlyrics` and `\form`. Structure and chords are modelled on a real lead sheet, but **the lyrics are placeholders**, because the original is copyrighted.

## Decisions (2026-12-10)

1. **File extension: `.calla`**, matching the library name `calla` (decided 2026-12-11; was `.song`). Export to LilyPond produces `.ly`.
2. **The German/Polish chord convention** (`H`, lowercase for minor): not supported, for simplicity. Chords use only the standard convention (`B`, `Bb`, `Am`).
3. **A chord with "2" (e.g. `Eb2`) means sus2.** In `\chords` it is written `es:sus2` (valid LilyPond). In `\chordlyrics` it stays as written. Renderers have an option to show sus2 as "2".
4. **Repeats in `\form`:** for now only by writing them out, e.g. `CHORUS CHORUS`. No `CHORUS*2` shorthand.
5. **Multiple voices and staves** (e.g. piano accompaniment): outside v0.1.
