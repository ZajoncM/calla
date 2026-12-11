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
    for (const view of ["chords", "tab", "lyrics", "leadsheet"] as View[]) {
      const text = read(name);
      const svg = render(toMei(parse(text).song, { view }));
      const ids = [...svg.matchAll(/id="(src-[^"]+)"/g)].map((m) => parseId(m[1])!);
      assert.ok(ids.length > 0, `${name} ${view}: no ids`);
      for (const s of ids) assert.ok(s.from < s.to && s.to <= text.length, `${name} ${view}: bad position`);
    }
});

test("notation with lyrics: syllables, hyphens, key", () => {
  const text = read("itsy-bitsy-spider.calla");
  const mei = toMei(parse(text).song, { view: "lyrics" });
  assert.equal(mei.match(/<syl /g)?.length, 47);
  assert.match(mei, /wordpos="i" con="d">it<\/syl>/);
  assert.match(mei, /wordpos="t">sy<\/syl>/);
  const syl = /<syl xml:id="(src-[^"]+)"[^>]*>Down</.exec(mei)!;
  const s = parseId(syl[1])!;
  assert.equal(text.slice(s.from, s.to), "Down");
  assert.match(toMei(parse(read("song-structure.calla")).song), /keysig="2f"/);
});

test("tablature looks like a guitar tab: TAB clef, time signatures only on the notes staff", () => {
  const meters = (svg: string) => svg.match(/class="meterSig"/g)?.length ?? 0;
  const tab = render(toMei(song(String.raw`\part "A" { \melody { \time 4/4 c4 d e f | \time 3/4 g4 a b } }`), { view: "tab" }));
  assert.equal(tab.match(/class="clef"/g)?.length, 2, "a clef on both staves (treble, TAB)");
  assert.equal(meters(tab), 2, "4/4 and 3/4 on the notes staff only");
  const mei = toMei(song(String.raw`\part "A" { \melody { c4 d e f } }`), { view: "tab" });
  assert.match(mei, /notationtype="tab.guitar"><clef shape="TAB" line="5"\/><meterSig visible="false"\/>/);
});

test("tablature: frets from the tuning and string numbers", () => {
  const mei = toMei(parse(read("guitar-scale.calla")).song, { view: "tab" });
  const frets = [...mei.matchAll(/tab\.course="(\d)" tab\.fret="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual(frets.slice(0, 8), ["6:0", "6:1", "6:3", "5:0", "5:2", "5:3", "4:0", "4:2"]);
  assert.equal(frets.at(-1), "1:10");
  // no string number: lowest fret; drop D tuning
  const auto = toMei(song(String.raw`\header { tuning = "drop d" } \part "A" { \melody { d,4 e, a, d } }`), { view: "tab" });
  assert.deepEqual([...auto.matchAll(/tab\.course="(\d)" tab\.fret="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`), ["6:0", "6:2", "5:0", "4:0"]);
});

test("lead sheet: slashes, % for a repeated bar, boxed parts, meter from the melody", () => {
  const lead = toMei(parse(read("song-structure.calla")).song, { view: "leadsheet" });
  assert.match(lead, /head\.shape="slash"/);
  assert.match(lead, /<mRpt/);
  assert.match(lead, /<rend rend="box">VERSE 1<\/rend>/);
  assert.match(lead, /Gm<rend rend="sup">7<\/rend>/);
  const spider = toMei(parse(read("itsy-bitsy-spider.calla")).song, { view: "leadsheet" });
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
