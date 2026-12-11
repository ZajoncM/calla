import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatChord, parse, parseChordName, transposeChord, WHOLE } from "./index.ts";
import type { MusicEvent, NoteEvent, Pitch } from "./index.ts";

const example = (name: string) => parse(readFileSync(new URL(`../../examples/${name}.calla`, import.meta.url), "utf8"));
const notes = (events: MusicEvent[] | null): NoteEvent[] =>
  (events ?? []).flatMap((e) => (e.kind === "note" ? [e] : e.kind === "repeat" || e.kind === "tuplet" ? notes(e.body) : []));
const names = (ps: Pitch[]) => ps.map((p) => "CDEFGAB"[p.step] + (p.alter < 0 ? "b" : p.alter > 0 ? "#" : "") + p.octave).join(" ");
const melodyOf = (src: string) => {
  const r = parse(`\\version "2.24.0"\n${src}`);
  return { ...r, pitches: names(notes(r.song.parts[0]?.melody ?? null).map((n) => n.pitches[0])) };
};
const messages = (src: string) => parse(`\\version "2.24.0"\n${src}`).diagnostics.map((d) => `${d.severity}: ${d.message}`);

test("itsy-bitsy-spider: classic style", () => {
  const { song, diagnostics } = example("itsy-bitsy-spider");
  assert.deepEqual(diagnostics, []);
  assert.equal(song.header.title, "Itsy Bitsy Spider");
  assert.equal(song.parts.length, 1);
  const p = song.parts[0];
  const ns = notes(p.melody);
  assert.equal(ns.length, 47);
  assert.equal(names(ns.slice(0, 9).map((n) => n.pitches[0])), "G4 C5 C5 C5 D5 E5 E5 E5 D5");
  assert.equal(p.chords!.filter((e) => e.kind === "chord").length, 16);
  assert.equal(p.chords!.find((e) => e.kind === "chord")!.ticks, (WHOLE * 3) / 4);
  const v = p.verses[0];
  assert.equal(v.length, 47);
  assert.equal(v[1].text, "it");
  assert.equal(v[1].hyphen, true);
  assert.equal(v[2].hyphen, false);
  assert.equal(v[13].text, "Down");
  assert.equal(v[13].newLine, true);
  assert.equal(v[12].newLine, false);
  assert.deepEqual(song.form.map((f) => f.part), [""]);
});

test("guitar-scale: string numbers", () => {
  const { song, diagnostics } = example("guitar-scale");
  assert.deepEqual(diagnostics, []);
  const ns = notes(song.parts[0].melody);
  assert.equal(ns.length, 21);
  assert.equal(names(ns[0].pitches), "E2");
  assert.deepEqual(ns[0].strings, [6]);
  assert.equal(names(ns[20].pitches), "D5");
  assert.deepEqual(ns[20].strings, [1]);
  assert.equal(ns[20].duration.base, 2);
  assert.equal(song.header.tuning, "standard");
});

test("song-structure: parts, \\like, \\chordlyrics, \\form", () => {
  const { song, diagnostics } = example("song-structure");
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(song.parts.map((p) => p.name), ["INTRO", "VERSE 1", "PRE-CHORUS 1", "CHORUS", "VERSE 2", "INTERLUDE"]);
  assert.equal(song.form.length, 9);
  const [intro, verse1, , , verse2, inter] = song.parts;
  // global (key of Bb major) goes at the start of every block
  assert.deepEqual(intro.melody![0], { kind: "key", tonic: { step: 6, alter: -1 }, mode: "major", start: 0, src: intro.melody![0].src });
  assert.equal(names(notes(intro.melody).map((n) => n.pitches[0])), "Bb3 C4 C4 D4 F4 A4 Bb4 G4");
  assert.equal(intro.verses[0][0].text, "Ooo");
  const seg = verse1.chordLyrics![0].segments;
  assert.equal(formatChord(seg[0].chord!), "Gm7");
  assert.equal(seg[0].text, "First line of ");
  assert.deepEqual(seg.map((s) => s.text), ["First line of ", "verse ", "num", "ber one ", ""]);
  // \like: music from VERSE 1 (the same objects, so the same source positions), its own lyrics
  assert.equal(verse2.chords, verse1.chords);
  assert.notEqual(verse2.chordLyrics, verse1.chordLyrics);
  assert.equal(inter.melody, intro.melody);
});

test("\\relative: nearest octave, ' and , and chords", () => {
  assert.equal(melodyOf("\\relative c' { c f g c, b' }").pitches, "C4 F4 G4 C4 B4");
  assert.equal(melodyOf("\\relative { c'' d }").pitches, "C5 D5");
  // after a chord, the next note is relative to its first note (C4), not its last (G5)
  const r = melodyOf("\\relative c' { <c e g'>4 d }");
  assert.equal(names(notes(r.song.parts[0].melody)[0].pitches), "C4 E4 G5");
  assert.equal(r.pitches, "C4 D4");
  assert.equal(melodyOf("{ c d' e,, }").pitches, "C3 D4 E1");
});

test("\\language and \\transpose", () => {
  assert.equal(melodyOf('\\language "deutsch"\n\\relative c\' { h b fis es }').pitches, "B3 Bb3 F#3 Eb3");
  assert.equal(melodyOf('\\language "english"\n{ cs\' ef\' }').pitches, "C#4 Eb4");
  assert.equal(melodyOf("\\transpose c d { bes c' }").pitches, "C4 D4");
});

test("rhythm: duration carry, dots, triplets, R1*4", () => {
  const r = melodyOf("{ c4. d8 \\tuplet 3/2 { e8 f g } a2 R1*4 }");
  const ev = r.song.parts[0].melody!;
  const ns = notes(ev);
  assert.deepEqual(ns.map((n) => n.ticks), [2880, 960, 640, 640, 640, 3840]);
  assert.equal(ns[5].start, 5760);
  assert.ok(ev.some((e) => e.kind === "tuplet" && e.body.length === 3));
  const rest = ev.find((e) => e.kind === "rest")!;
  assert.equal(rest.ticks, WHOLE * 4);
  assert.deepEqual(r.diagnostics, []);
});

test("chord names and transposition", () => {
  assert.deepEqual(parseChordName("Bb2/D")!.chord, { root: { step: 6, alter: -1 }, quality: "2", bass: { step: 1, alter: 0 } });
  assert.equal(formatChord(parseChordName("F#m7b5")!.chord), "F#m7b5");
  assert.equal(parseChordName("Bm")!.chord.root.alter, 0);
  assert.equal(parseChordName("H7"), null);
  assert.equal(parseChordName("Cxyz")!.known, false);
  const c = transposeChord(parseChordName("Bb/D")!.chord, { step: 6, alter: -1 }, { step: 0, alter: 0 });
  assert.equal(formatChord(c), "C/E");
  assert.equal(formatChord(parseChordName("Eb")!.chord, { flat: "♭" }), "E♭");
});

test("\\chordmode: modifiers and bass", () => {
  const { song, diagnostics } = parse('\\version "2.24.0"\n\\chords { g4.:m7 f8/a bes2:maj7/d es1:sus2 c:xyz }');
  const chords = song.parts[0].chords!.flatMap((e) => (e.kind === "chord" ? [formatChord(e.chord)] : []));
  assert.deepEqual(chords, ["Gm7", "F/A", "Bbmaj7/D", "Ebsus2", "Cxyz"]);
  assert.deepEqual(diagnostics.map((d) => d.message), ["Unsupported chord modifier ':xyz'"]);
});

test("diagnostics with positions", () => {
  const src = '\\version "2.24.0"\n{ c4 d';
  const { diagnostics } = parse(src);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].severity, "error");
  assert.equal(diagnostics[0].from, src.indexOf("{"));

  assert.deepEqual(messages("{ c4 d e | f }"), ["warning: Bar check failed: not on a bar line"]);
  assert.deepEqual(messages("{ \\partial 4 c4 | d1 | }"), []);
  assert.deepEqual(messages("{ c4 xyz d }"), ["error: Unknown note 'xyz'"]);
});

test("unsupported commands: a warning, the rest works", () => {
  const r = melodyOf("{ \\override Staff.TimeSignature.stencil = ##f c4 \\stemUp d #(set-global-staff-size 18) e }");
  assert.equal(r.pitches, "C3 D3 E3");
  assert.deepEqual(r.diagnostics.map((d) => d.severity), ["warning", "warning", "warning"]);
});

test("part rules: \\like, \\lyrics without melody, \\form, chord comparison", () => {
  assert.deepEqual(messages('\\part "A" \\like "B" { }'), ['error: Unknown part "B" in \\like']);
  assert.deepEqual(messages('\\part "A" { \\lyrics { la la } }'), ["error: \\lyrics requires \\melody; without a melody use \\chordlyrics"]);
  assert.deepEqual(messages('\\part "A" { } \\form { A B }'), ['error: Unknown part "B" in \\form']);
  assert.deepEqual(messages('\\part "A" { \\chords { c1 g } \\chordlyrics { [C]la [F]la } }'), [
    "warning: Chords in \\chordlyrics differ from \\chords (root or bass)",
  ]);
  assert.deepEqual(messages('\\part "A" \\like "B" { } \\part "B" \\like "A" { }').length, 1);
  assert.deepEqual(messages('\\part "A" { \\chordlyrics { [C]la [Xyz]la [G } }'), ["warning: Unknown chord [Xyz]", "error: Unclosed bracket ["]);
});

test("\\chordlyrics: chord positions point at the bracket in the source", () => {
  const src = '\\version "2.24.0"\n\\part "A" {\n  \\chordlyrics {\n    [Am]One [C]two\n    [G] | [F]\n  }\n}';
  const { song } = parse(src);
  const [l1, l2] = song.parts[0].chordLyrics!;
  assert.equal(src.slice(l1.segments[1].chord!.src.from, l1.segments[1].chord!.src.to), "[C]");
  assert.deepEqual(l2.segments.map((s) => (s.bar ? "|" : formatChord(s.chord!))), ["G", "|", "F"]);
});

test("the spec example parses without diagnostics", () => {
  const spec = readFileSync(new URL("../../docs/format.md", import.meta.url), "utf8");
  const code = /```lilypond\n([\s\S]*?)```/.exec(spec)![1];
  assert.deepEqual(parse(code).diagnostics, []);
});

test("the parser never throws on incomplete text", () => {
  for (const name of ["itsy-bitsy-spider", "guitar-scale", "song-structure"]) {
    const text = readFileSync(new URL(`../../examples/${name}.calla`, import.meta.url), "utf8");
    for (let i = 0; i <= text.length; i++) {
      parse(text.slice(0, i));
      parse(text.slice(i));
    }
  }
});

test("text above a chord with a modifier: c1:sus2^\"build up\"", () => {
  const { song, diagnostics } = parse(String.raw`\version "2.24.0"
\part "A" { \chords { des1:sus2^"build up" c1:7^3 } }`);
  // ^3 (a LilyPond removal) still belongs to the modifier: only an "unsupported" warning, no syntax error
  assert.deepEqual(diagnostics.map((d) => d.message), ["Unsupported chord modifier ':7^3'"]);
  const [a, b] = song.parts[0].chords!.filter((e) => e.kind === "chord");
  assert.equal(a.chord.quality, "sus2");
  assert.deepEqual(a.markups, [{ text: "build up", place: "above" }]);
  assert.equal(b.markups.length, 0);
});
