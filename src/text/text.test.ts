import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "../core/index.ts";
import type { ChordLyricLine } from "../core/index.ts";
import { chordName, partLines, renderChordLyrics, renderLyrics } from "./index.ts";

const example = (name: string) => parse(readFileSync(new URL(`../../examples/${name}`, import.meta.url), "utf8")).song;
/** Lines as ChordPro-style text: a readable way to compare alignment. */
const pro = (lines: ChordLyricLine[]) =>
  lines.map((l) => l.segments.map((s) => (s.chord ? `[${chordName(s.chord)}]` : "") + s.text).join("").trimEnd());
const song = (body: string) => parse(`\\version "2.24.0"\n${body}`).song;

test("alignment by time: Itsy Bitsy Spider", () => {
  const [verse] = partLines(example("itsy-bitsy-spider.calla").parts[0]);
  assert.deepEqual(pro(verse), [
    "The [C]itsy bitsy [C]spider went [G7]up the water [C]spout.",
    "Down [C]came the rain [G7]and washed the [G7]spider out.",
    "[C]Out [C]came the sun [G7]and dried up [C]all the rain,",
    "[C]and the [C]itsy bitsy [C]spider went [G7]up the spout a[C]gain.",
  ]);
});

test("alignment: rest, tie, melisma, chords after the lyrics", () => {
  const p = song(String.raw`\part "A" {
    \chords { c2 g2 | a1:m | f2 g2 | c1 }
    \melody \relative c' { c2 r2 | e2~ e2 | f2( g2) | r1 }
    \lyrics { one two three }
  }`).parts[0];
  // G starts in a rest → before "two", which also has Am; F above "three", G in the melisma stays above "three"; C after the lyrics.
  assert.deepEqual(pro(partLines(p)[0]), ["[C]one [G][Am]two [F][G]three [C]"]);
});

test("\\chordlyrics wins, \\like and chords only", () => {
  const s = example("song-structure.calla");
  const verse2 = s.parts.find((p) => p.name === "VERSE 2")!;
  assert.equal(pro(partLines(verse2)[0])[0], "[Gm7]First line of [F/A]verse [Bb]num[Bb2/D]ber two [Eb2]");
  const intro = s.parts.find((p) => p.name === "INTRO")!;
  assert.deepEqual(pro(partLines(intro)[0]), ["[Gm7]Ooo [F/A][Bb][Bbmaj7/D][Ebsus2]"]);
  const onlyChords = song(String.raw`\part "X" { \chords { c1 g1 } }`).parts[0];
  assert.deepEqual(pro(partLines(onlyChords)[0]), ["[C][G]"]);
});

test("transposition and chord names", () => {
  const n = (s: string, opts = {}) => chordName(parse(`\\part "x" { \\chordlyrics { [${s}] } }`).song.parts[0].chordLyrics![0].segments[0].chord!, opts);
  assert.equal(n("Bb/D", { transpose: 2 }), "C/E");
  assert.equal(n("F#m", { transpose: 1 }), "Gm");
  assert.equal(n("B", { transpose: 1 }), "C");
  assert.equal(n("Eb", { transpose: -3 }), "C");
  assert.equal(n("E", { transpose: 2 }), "F#");
  assert.equal(n("G#", { transpose: 1 }), "A");
  assert.equal(n("A#", { transpose: 6 }), "E");
  assert.equal(n("Bb", { flat: "♭" }), "B♭");
  assert.equal(chordName({ root: { step: 2, alter: -1 }, quality: "sus2" }, { sus2As2: true }), "Eb2");
});

test("HTML: sections in \\form order, repeats as a label, escaping", () => {
  const s = example("song-structure.calla");
  const html = renderChordLyrics(s, { transpose: 2 });
  const labels = [...html.matchAll(/<h2 class="calla-label"[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(labels, ["INTRO", "VERSE 1", "PRE-CHORUS 1", "CHORUS", "INTERLUDE", "VERSE 2", "PRE-CHORUS 1", "CHORUS", "CHORUS"]);
  assert.equal(html.match(/calla-repeat/g)?.length, 3);
  assert.match(html, /<span class="calla-chord"[^>]*>Am7<\/span>/); // Gm7 + 2
  assert.equal(renderChordLyrics(s, { repeats: "full" }).match(/calla-repeat/g), null);

  const lyrics = renderLyrics(s);
  assert.doesNotMatch(lyrics, /calla-chord/);
  assert.match(lyrics, /<h1 class="calla-title">Song structure \(example\)<\/h1>/);

  const evil = renderLyrics(song(String.raw`\header { title = "<b>x</b>" } \part "A" { \chordlyrics { <img src=x onerror=alert(1)> } }`));
  assert.doesNotMatch(evil, /<img|<b>/);
});

test("HTML: a word joined from segments does not break, a click knows its source position", () => {
  const src = String.raw`\part "A" { \chordlyrics { [C]ab[G]cd ef } }`;
  const html = renderChordLyrics(parse(src).song, { header: false });
  const word = html.match(/<span class="calla-w">(.*?)<\/span> /)![1];
  assert.match(word, />C<.*>ab<.*>G<.*>cd</);
  const from = Number(html.match(/data-from="(\d+)"[^>]*>G</)![1]);
  assert.equal(src.slice(from, from + 3), "[G]");
});
