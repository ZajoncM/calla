import assert from "node:assert/strict";
import { test } from "node:test";
import { formatChord, interval, parse, transposeSong } from "./index.ts";
import type { NoteEvent } from "./index.ts";

const notes = (s: ReturnType<typeof parse>["song"]) =>
  s.parts[0].melody!.filter((e): e is NoteEvent => e.kind === "note").map((n) => `${"CDEFGAB"[n.pitches[0].step]}${["bb", "b", "", "#", "##"][n.pitches[0].alter + 2]}${n.pitches[0].octave}`);

test("song transposition: notes, chords, key, \\chordlyrics; src unchanged", () => {
  const { song } = parse(String.raw`\part "A" {
    \chords { bes2 f/a }
    \melody \relative c' { \key bes \major bes4 c d es }
    \chordlyrics { [Bb]one [F/A]two }
  }`);
  const t = transposeSong(song, 2);
  assert.deepEqual(notes(t), ["C4", "D4", "E4", "F4"]);
  const key = t.parts[0].melody!.find((e) => e.kind === "key");
  assert.equal(key?.kind === "key" && formatChord({ root: key.tonic, quality: "" }), "C");
  assert.deepEqual(t.parts[0].chords!.flatMap((e) => (e.kind === "chord" ? [formatChord(e.chord)] : [])), ["C", "G/B"]);
  assert.equal(formatChord(t.parts[0].chordLyrics![0].segments[1].chord!), "G/B");
  assert.deepEqual(t.parts[0].melody!.map((e) => e.src), song.parts[0].melody!.map((e) => e.src));
  assert.ok(t.parts[0].melody!.some((e) => e.kind === "note" && e.transposed));
  assert.equal(transposeSong(song, 0), song);
});

test("spelling from the simplest key; going down changes the octave", () => {
  const key = (step: number, alter: number, mode = "major") => ({ tonic: { step, alter }, mode });
  const name = (p: { step: number; alter: number }) => formatChord({ root: p, quality: "" });
  const e = transposeSong(parse(String.raw`\part "A" { \melody { \key e \major e'4 } }`).song, 4).parts[0].melody!;
  const k = e.find((x) => x.kind === "key");
  assert.equal(k?.kind === "key" && name(k.tonic), "Ab"); // not G# (8 sharps)
  assert.deepEqual(notes({ parts: [{ melody: e }] } as never), ["Ab4"]);
  assert.deepEqual(interval(4, key(2, 0)), { step: 3, alter: -1, octave: 4 }); // E + 4 → Ab (Fb as the interval)
  assert.deepEqual(interval(-2), { step: 6, alter: -1, octave: 3 }); // C − 2 → Bb3
  assert.deepEqual(notes(transposeSong(parse(String.raw`\part "A" { \melody { c'4 } }`).song, -2)), ["Bb3"]);
});
