import assert from "node:assert/strict";
import { test } from "node:test";
import { applyChanges, edit, editText, keyAction, parse } from "./index.ts";
import type { EditAction, NoteEvent } from "./index.ts";

/** Edit the element starting at the "@" marker (the marker is removed before parsing). */
function run(marked: string, action: EditAction): string | null {
  const pos = marked.indexOf("@");
  const text = marked.replace("@", "");
  const { song } = parse(text);
  const srcs = [
    ...song.parts.flatMap((p) => [p.melody ?? [], p.chords ?? []]).flat(),
    ...song.parts.flatMap((p) => p.verses.flat()),
    ...song.parts.flatMap((p) => (p.chordLyrics ?? []).flatMap((l) => l.segments.map((s) => s.chord).filter((c) => !!c))),
  ].map((e) => e.src);
  const src = srcs.find((s) => s.from === pos);
  assert.ok(src, `no element at ${pos}`);
  const e = edit(text, song, src, action);
  return e && applyChanges(text, e.changes);
}
const pitches = (text: string) =>
  parse(text).song.parts[0].melody!.filter((e): e is NoteEvent => e.kind === "note").map((n) => n.pitches.map((p) => `${"cdefgab"[p.step]}${p.alter}/${p.octave}`).join(" "));

test("\\relative: changing a note's octave does not move the following notes", () => {
  const before = String.raw`\part "A" { \melody \relative c' { c4 @g' e c } }`;
  const after = run(before, "octaveDown")!;
  assert.equal(after, String.raw`\part "A" { \melody \relative c' { c4 g e' c } }`);
  const a = pitches(before.replace("@", "")), b = pitches(after);
  assert.deepEqual(b.slice(2), a.slice(2)); // e and c unchanged
  assert.equal(b[1], "g0/3");
});

test("\\relative: a step up past a fourth rewrites the next note", () => {
  // c'' → d'': g was a fourth below c (G4); from d the nearest g is G5, so a "," is needed
  const t = run(String.raw`\part "A" { \melody \relative c'' { @c4 g c, } }`, "up")!;
  assert.equal(t, String.raw`\part "A" { \melody \relative c'' { d4 g, c, } }`);
  const t2 = run(String.raw`\part "A" { \melody \relative c'' { a4 @b f } }`, "up")!;
  // b → c: crossing the octave boundary; from c the nearest f is F5 (a fourth up), so F4 gets a ","
  assert.deepEqual(pitches(t2), ["a0/4", "c0/5", "f0/4"]);
  assert.equal(t2, String.raw`\part "A" { \melody \relative c'' { a4 c f, } }`);
});

test("pitch: semitones, key, language, absolute notation, <> chord after a note", () => {
  assert.equal(run(String.raw`\part "A" { \melody { @c'4 } }`, "sharp"), String.raw`\part "A" { \melody { cis'4 } }`);
  assert.equal(run(String.raw`\part "A" { \melody { @e'4 } }`, "sharp"), String.raw`\part "A" { \melody { f'4 } }`);
  assert.equal(run(String.raw`\part "A" { \melody { @a4 } }`, "flat"), String.raw`\part "A" { \melody { as4 } }`);
  assert.equal(run(String.raw`\part "A" { \melody { \key bes \major @a4 } }`, "up"), String.raw`\part "A" { \melody { \key bes \major bes4 } }`);
  assert.equal(run(String.raw`\language "english" \part "A" { \melody { @a4 } }`, "flat"), String.raw`\language "english" \part "A" { \melody { af4 } }`);
  assert.equal(run(String.raw`\part "A" { \melody \relative c' { @c4 <e g>2 } }`, "octaveUp"), String.raw`\part "A" { \melody \relative c' { c'4 <e, g>2 } }`);
  assert.equal(run(String.raw`\part "A" { \melody \transpose c d { @c4 } }`, "up"), null);
});

test("rhythm: duration, dot, the next note keeps its inherited duration", () => {
  assert.equal(run(String.raw`\part "A" { \melody { c4 @d e f } }`, "dur:8"), String.raw`\part "A" { \melody { c4 d8 e4 f } }`);
  assert.equal(run(String.raw`\part "A" { \melody { @c4 d8 } }`, "dot"), String.raw`\part "A" { \melody { c4. d8 } }`);
  assert.equal(run(String.raw`\part "A" { \melody { @c4. d8 } }`, "dot"), String.raw`\part "A" { \melody { c4 d8 } }`);
  assert.equal(run(String.raw`\part "A" { \melody { c4 @r d } }`, "dur:2"), String.raw`\part "A" { \melody { c4 r2 d4 } }`);
});

test("text: chords in \\chordmode and \\chordlyrics, syllables", () => {
  assert.equal(run(String.raw`\part "A" { \chords { @g4.:m7/d c } }`, "text:Bb2/D"), String.raw`\part "A" { \chords { bes4.:sus2/d c } }`);
  assert.equal(run(String.raw`\part "A" { \chords { @c2 } }`, "text:F#m"), String.raw`\part "A" { \chords { fis2:m } }`);
  assert.equal(run(String.raw`\part "A" { \chords { @c2 } }`, "text:Xyz"), null);
  assert.equal(run(String.raw`\part "A" { \chordlyrics { @[Gm7]One } }`, "text:Gm9"), String.raw`\part "A" { \chordlyrics { [Gm9]One } }`);
  const lyr = String.raw`\part "A" { \melody { c4 d } \lyrics { @one two } }`;
  assert.equal(run(lyr, "text:three"), lyr.replace("@one", "three"));
  assert.equal(run(lyr, "text:one two"), lyr.replace("@one", '"one two"'));
});

test("keys → actions", () => {
  assert.equal(keyAction({ key: "ArrowUp" }), "up");
  assert.equal(keyAction({ key: "ArrowDown", shiftKey: true }), "flat");
  assert.equal(keyAction({ key: "ArrowUp", altKey: true }), "octaveUp");
  assert.equal(keyAction({ key: "4" }), "dur:8");
  assert.equal(keyAction({ key: "." }), "dot");
  assert.equal(keyAction({ key: "z", metaKey: true }), null);
});

test("editText: parse, edit and apply in one step, with the new selection", () => {
  const text = String.raw`\part "A" { \melody { c'4 d'4 } }`;
  const from = text.indexOf("c'4");
  const r = editText(text, { from, to: from + 3 }, "sharp")!;
  assert.equal(r.text, String.raw`\part "A" { \melody { cis'4 d'4 } }`);
  assert.equal(r.text.slice(r.select.from, r.select.to), "cis'4");
  assert.equal(editText(text, { from: 0, to: 1 }, "sharp"), null);
});
