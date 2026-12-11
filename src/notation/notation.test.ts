import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import createVerovioModule from "verovio/wasm";
import { VerovioToolkit } from "verovio/esm";
import { parse } from "../core/index.ts";
import { parseId, toMei } from "./mei.ts";
import type { View } from "./mei.ts";
import { chordTones, tones } from "./player.ts";

const tk = new VerovioToolkit(await createVerovioModule());
tk.setOptions({ footer: "none", pageWidth: 2000, adjustPageHeight: true });
const read = (name: string) => readFileSync(new URL(`../../examples/${name}`, import.meta.url), "utf8");
const song = (body: string) => parse(`\\version "2.24.0"\n${body}`).song;

/** MEI through Verovio: must load without messages; returns SVG. */
function render(mei: string): string {
  assert.ok(tk.loadData(mei), "loadData");
  const svg = tk.renderToSVG(1);
  assert.equal(tk.getLog().trim(), "", "log Verovio");
  return svg;
}

test("all examples render in all views without warnings, ids point into the source", () => {
  for (const name of ["itsy-bitsy-spider.calla", "guitar-scale.calla", "song-structure.calla"])
    for (const opts of [{ view: "chords" }, { view: "chords", lyrics: true }, { view: "chords", tab: true }, { slashes: true, simile: true }, { view: "chart" }] as const) {
      const text = read(name), view = JSON.stringify(opts);
      const svg = render(toMei(parse(text).song, opts));
      const ids = [...svg.matchAll(/id="(src-[^"]+)"/g)].map((m) => parseId(m[1])!);
      assert.ok(ids.length > 0, `${name} ${view}: no ids`);
      for (const s of ids) assert.ok(s.from < s.to && s.to <= text.length, `${name} ${view}: bad position`);
    }
});

test("notation: chord names and lyrics shown or hidden; syllables, hyphens, key", () => {
  const text = read("itsy-bitsy-spider.calla");
  const count = (o: object, re: RegExp) => toMei(parse(text).song, { view: "chords", ...o }).match(re)?.length ?? 0;
  assert.deepEqual([count({ chords: false }, /<harm /g), count({ chords: false }, /<syl /g)], [0, 0]);
  assert.deepEqual([count({}, /<harm /g), count({}, /<syl /g)], [16, 0]);
  assert.deepEqual([count({ chords: false, lyrics: true }, /<harm /g), count({ chords: false, lyrics: true }, /<syl /g)], [0, 47]);
  const mei = toMei(parse(text).song, { view: "chords", lyrics: true });
  assert.equal(mei.match(/<harm /g)?.length, 16);
  assert.equal(mei.match(/<syl /g)?.length, 47);
  assert.match(mei, /wordpos="i" con="d">it<\/syl>/);
  assert.match(mei, /wordpos="t">sy<\/syl>/);
  const syl = /<syl xml:id="(src-[^"]+)"[^>]*>Down</.exec(mei)!;
  const s = parseId(syl[1])!;
  assert.equal(text.slice(s.from, s.to), "Down");
  assert.match(toMei(parse(read("song-structure.calla")).song), /keysig="2f"/);
});

test("chart: melody parts on a staff, other parts chords only (rhythm where written), 4 bars per line", () => {
  const text = String.raw`\version "2.24.0"
global = { \time 4/4 }
\part "INTRO" { \chords { c1 g1 } \melody { c'4 d' e' f' | g'1 } }
\part "VERSE" { \chords { c4. g8~ g2 | a1:m | s1^"rhythm sim." | f1 | c1 | g1 } }
\part "CHORUS" { \chordlyrics { [F]one [C]two } }`;
  const mei = toMei(parse(text).song, { view: "chart" });
  const measures = mei.split("<measure ").slice(1);
  assert.equal(measures.length, 2 + 6 + 2);
  const slashes = (m: string) => m.match(/head.shape="slash"/g)?.length ?? 0;
  // INTRO: the melody, on a staff
  assert.ok(!measures[0].startsWith('xml:id="calla-staffless') && /pname="c" oct="4"/.test(measures[0]) && slashes(measures[0]) === 0);
  // VERSE: written rhythm as slashes; "rhythm sim." spacer and the rest as chords only; no staff
  assert.ok(measures.slice(2, 8).every((m) => m.startsWith('xml:id="calla-staffless')));
  assert.equal(slashes(measures[2]), 3);
  assert.equal(slashes(measures[4]), 0);
  assert.match(measures[4], /<dir staff="1" tstamp="1" place="above">rhythm sim.<\/dir>/, "a direction on a spacer is kept");
  assert.match(toMei(parse(text).song, { slashes: true }), />rhythm sim.<\/dir>/, "also with slashes");
  // CHORUS from \chordlyrics: no rhythm, chord names only
  assert.equal(slashes(measures[8]) + slashes(measures[9]), 0);
  assert.equal(measures[8].match(/<harm /g)?.length, 1);
  // a new line for each part and every 4 bars: INTRO | VERSE ×4 | VERSE ×2 | CHORUS
  assert.equal(mei.match(/<sb\/>/g)?.length, 3);
  assert.equal(toMei(parse(text).song, { view: "chart", barsPerLine: 2 }).match(/<sb\/>/g)?.length, 4);
});

test("tablature looks like a guitar tab: TAB clef, time signatures only on the notes staff", () => {
  const meters = (svg: string) => svg.match(/class="meterSig"/g)?.length ?? 0;
  const tab = render(toMei(song(String.raw`\part "A" { \melody { \time 4/4 c4 d e f | \time 3/4 g4 a b } }`), { view: "chords", tab: true }));
  assert.equal(tab.match(/class="clef"/g)?.length, 2, "a clef on both staves (treble, TAB)");
  assert.equal(meters(tab), 2, "4/4 and 3/4 on the notes staff only");
  const mei = toMei(song(String.raw`\part "A" { \melody { c4 d e f } }`), { view: "chords", tab: true });
  assert.match(mei, /notationtype="tab.guitar"><clef shape="TAB" line="5"\/><meterSig visible="false"\/>/);
});

test("tablature: frets from the tuning and string numbers", () => {
  const mei = toMei(parse(read("guitar-scale.calla")).song, { view: "chords", tab: true });
  const frets = [...mei.matchAll(/tab\.course="(\d)" tab\.fret="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual(frets.slice(0, 8), ["6:0", "6:1", "6:3", "5:0", "5:2", "5:3", "4:0", "4:2"]);
  assert.equal(frets.at(-1), "1:10");
  // no string number: lowest fret; drop D tuning
  const auto = toMei(song(String.raw`\header { tuning = "drop d" } \part "A" { \melody { d,4 e, a, d } }`), { view: "chords", tab: true });
  assert.deepEqual([...auto.matchAll(/tab\.course="(\d)" tab\.fret="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`), ["6:0", "6:2", "5:0", "4:0"]);
});

test("slashes: chord rhythm instead of the melody, % for a repeated bar, boxed parts, meter from the melody", () => {
  const lead = toMei(parse(read("song-structure.calla")).song, { slashes: true, simile: true });
  assert.match(lead, /head\.shape="slash"/);
  assert.match(lead, /<mRpt/);
  assert.match(lead, /<rend rend="box" halign="left">VERSE 1<\/rend>/);
  assert.match(lead, /Gm<rend rend="sup">7<\/rend>/);
  const spider = toMei(parse(read("itsy-bitsy-spider.calla")).song, { slashes: true, simile: true });
  assert.match(spider, /meter\.count="6"/);
  assert.equal(spider.match(/<mRpt/g)?.length, 7); // a bar with the same chord and rhythm as the previous one
});

test("notes split at bar lines, triplets, voltas, \\partial", () => {
  const s = song(String.raw`\part "A" {
    \melody \relative c'' { \time 4/4 \partial 4 g4 | c2. d2 \tuplet 3/2 { f8 g a } b2 |
      \repeat volta 2 { c1 } \alternative { { d1 } { e1 } } }
  }`);
  const mei = toMei(s);
  render(mei);
  assert.match(mei, /metcon="false"/); // pickup
  assert.match(mei, /dur="4" pname="d" oct="5"[^>]*tie="i"/); // d2 across the bar line → d4~ | d4
  assert.match(mei, /dur="4" pname="d" oct="5"[^>]*tie="t"/);
  assert.match(mei, /<tuplet num="3" numbase="2"><beam>/);
  assert.match(mei, /left="rptstart"/);
  assert.match(mei, /<ending n="1">.*right="rptend".*<\/ending><ending n="2">/);
});

test("accidentals: key signature ones are not repeated, a natural after a change", () => {
  const mei = toMei(song(String.raw`\part "A" { \melody \relative c'' { \key g \major fis4 fis f fis | fis1 } }`));
  const accs = [...mei.matchAll(/pname="f" oct="5"( accid="(\w+)"| accid\.ges="(\w+)")?/g)].map((m) => m[2] ?? (m[3] ? "ges" : "-"));
  assert.deepEqual(accs, ["ges", "ges", "n", "s", "ges"]);
});

test("playback: melody and chord tones in \\form order", () => {
  assert.deepEqual(chordTones({ root: { step: 0, alter: 0 }, quality: "m7" }), [0, 3, 7, 10]);
  assert.deepEqual(chordTones({ root: { step: 0, alter: 0 }, quality: "2" }), [0, 2, 7]);
  assert.deepEqual(chordTones({ root: { step: 0, alter: 0 }, quality: "sus4" }), [0, 5, 7]);
  const s = song(String.raw`\part "A" { \chords { c1 } \melody \relative c' { c2~ c4 d } }
    \form { A A }`);
  const t = tones(s);
  const mel = t.filter((x) => !x.chord).map((x) => `${x.start}:${x.ticks}:${x.midis}`);
  assert.deepEqual(mel, ["0:5760:60", "5760:1920:62", "7680:5760:60", "13440:1920:62"]);
  assert.deepEqual(t.filter((x) => x.chord).map((x) => x.midis), [[48, 52, 55], [48, 52, 55]]);
});

test("chord charts: plain bars as one stemless slash per beat (in the chart: just chord names), written rhythm kept; \\break; no % in the chart", () => {
  const text = String.raw`\version "2.24.0"
\header { title = "T" poet = "Ann" composer = "Ann" arranger = "Bob" }
global = { \time 4/4 }
\part "A" { \chords { c1 | c1 | g2 f2 | c4. g8~ g2 | \break a1:m | f1 } }`;
  const song = parse(text).song;
  const beats = (m: string) => m.match(/head.shape="slash" stem.visible="false"/g)?.length ?? 0;
  for (const opts of [{ slashes: true, simile: true }, { view: "chart" as const }]) {
    const view = JSON.stringify(opts);
    const ms = toMei(song, opts).split("<measure ").slice(1);
    assert.equal(beats(ms[0]), opts.view ? 0 : 4, view);
    assert.equal(beats(ms[2]), opts.view ? 0 : 4, view);
    assert.equal(beats(ms[3]), 0, `${view}: written rhythm stays`);
    assert.match(ms[3], /dots="1"/);
  }
  const chart = toMei(song, { view: "chart" });
  const ms = chart.split("<measure ").slice(1);
  // chart: plain bars are chord names between the bar lines, no slashes; no time signature indents the first line
  assert.match(ms[2], /<harm [^>]*place="below" vo="\d+"[^>]*>(<rend[^>]*>)?G</);
  assert.doesNotMatch(ms[3], /place="below"/);
  assert.match(chart, /<staffDef [^>]*meter.visible="false"/);
  // a rest there is "N.C."
  assert.match(toMei(parse(String.raw`\part "A" { \chords { c1 | r1 } }`).song, { view: "chart" }), /<measure [^>]*n="2".*>N\.C\.<\/rend><\/harm>/);
  assert.doesNotMatch(chart, /mRpt/);
  assert.match(toMei(song, { slashes: true, simile: true }), /mRpt/);
  // \break replaces the 4-bar default: lines 1–4 | 5–6
  assert.equal(chart.match(/<sb\/>/g)?.length, 1);
  assert.match(chart, /<sb\/><measure [^>]*n="5"/);
  // a \break line longer than barsPerLine is split evenly: 6 bars → 3 + 3
  const long = toMei(parse(String.raw`\part "A" { \chords { c1 | c1 | c1 | c1 | c1 | c1 \break } }`).song, { view: "chart" });
  assert.deepEqual([...long.matchAll(/<sb\/>(?:<scoreDef.*?<\/scoreDef>)?<measure [^>]*n="(\d+)"/g)].map((m) => m[1]), ["4"]);
  // a chart without any staff: no hidden clef or key signature indenting the lines
  assert.match(long, /clef.visible="false" keysig.visible="false"/);
  // authors in the page header, each name once
  assert.match(chart, /<composer>Ann · Bob<\/composer>/);
  // slashes on the middle line of the guitar staff (treble clef an octave lower)
  assert.match(toMei(song, { view: "chords", tab: true }), /oct="3" head.shape="slash"/);
});

test("lyrics without a melody: \\chordlyrics text under the bar of its chord", () => {
  const text = String.raw`\version "2.24.0"
\part "A" { \chordlyrics {
  [E]First line of the song, [A]and more words
  [C#m]Second line
} }
\part "B" { \chords { c2 g2 | f1 } \chordlyrics { [C]one [G]two [F]three } }`;
  const song = parse(text).song;
  const mei = toMei(song, { view: "chords", lyrics: true });
  const syls = [...mei.matchAll(/<syl xml:id="(src-[^"]+)">([^<]*)<\/syl>/g)];
  assert.deepEqual(syls.map((m) => m[2]), ["First line of the song,", "and more words", "Second line", "one", "two", "three"]);
  // the id points at the text in the source (clicking it selects the words)
  assert.equal(text.slice(parseId(syls[1][1])!.from, parseId(syls[1][1])!.to).trim(), "and more words");
  // with \chords: "two" under the second half of the first bar
  assert.match(mei, /<measure [^>]*n="4"[^>]*>.*<syl [^>]*>one<.*<syl [^>]*>two</);
  assert.doesNotMatch(toMei(song, { view: "chords" }), /<syl/, "only with lyrics on");
  assert.match(toMei(song, { view: "chords", lyrics: true, chords: false }), /<syl [^>]*>one</, "also without chord names");
});
