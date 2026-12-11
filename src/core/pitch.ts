// Pitches: LilyPond note-name languages, \relative, \transpose.
import type { Pitch, PitchClass } from "./model.ts";

const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const LETTERS = "cdefgab";
export const LANGUAGES = ["nederlands", "deutsch", "english"];

const DUTCH = new Map([["", 0], ["is", 1], ["isis", 2], ["es", -1], ["eses", -2]]);
const ENGLISH = new Map([
  ["", 0], ["s", 1], ["ss", 2], ["x", 2], ["f", -1], ["ff", -2],
  ["sharp", 1], ["sharpsharp", 2], ["flat", -1], ["flatflat", -2],
  ["-sharp", 1], ["-sharpsharp", 2], ["-flat", -1], ["-flatflat", -2],
]);

export function parsePitchName(word: string, lang = "nederlands"): PitchClass | null {
  if (lang === "english") {
    const step = LETTERS.indexOf(word[0]);
    const alter = ENGLISH.get(word.slice(1));
    return step < 0 || alter === undefined ? null : { step, alter };
  }
  if (lang === "deutsch") {
    if (word === "b") return { step: 6, alter: -1 };
    if (word[0] === "b") return null;
    if (word[0] === "h") {
      const alter = DUTCH.get(word.slice(1));
      return alter === undefined ? null : { step: 6, alter };
    }
  }
  const step = LETTERS.indexOf(word[0]);
  if (step < 0) return null;
  let rest = word.slice(1);
  // "as", "es", "ases", "eses": a and e take "s" instead of "es"
  if ((step === 2 || step === 5) && (rest === "s" || rest === "ses")) rest = "e" + rest;
  const alter = DUTCH.get(rest);
  return alter === undefined ? null : { step, alter };
}

const FIFTHS = [0, 2, 4, -1, 1, 3, 5];
const MODES: Record<string, number> = { major: 0, ionian: 0, minor: -3, aeolian: -3, dorian: -2, phrygian: -4, lydian: 1, mixolydian: -1, locrian: -5 };
const SHARPS = [3, 0, 4, 1, 5, 2, 6];

/** Key signature: fifths > 0 sharps, < 0 flats; alters[step] = accidental for that note. */
export function keySignature(tonic: PitchClass, mode: string): { fifths: number; alters: number[] } {
  const alters = [0, 0, 0, 0, 0, 0, 0];
  const fifths = FIFTHS[tonic.step] + 7 * tonic.alter + (MODES[mode] ?? 0);
  for (let i = 0; i < Math.min(Math.abs(fifths), 7); i++) alters[fifths > 0 ? SHARPS[i] : SHARPS[6 - i]] = fifths > 0 ? 1 : -1;
  return { fifths, alters };
}

export const midi = (p: Pitch) => (p.octave + 1) * 12 + NATURAL[p.step] + p.alter;

/** Absolute notation: c = C3, c' = C4. */
export const absolute = (p: PitchClass & { marks: number }): Pitch => ({ step: p.step, alter: p.alter, octave: 3 + p.marks });

/** \relative: pick the octave closest to the previous note (at most a fourth away), then apply ' and ,. */
export function relative(prev: Pitch, p: PitchClass & { marks: number }): Pitch {
  let octave = prev.octave;
  const d = octave * 7 + p.step - (prev.octave * 7 + prev.step);
  if (d > 3) octave--;
  else if (d < -3) octave++;
  return { step: p.step, alter: p.alter, octave: octave + p.marks };
}

/** \transpose from to: shift by the interval, keeping the spelling (Bb + major second = C, not B#). */
export function transpose(p: Pitch, from: Pitch, to: Pitch): Pitch {
  const abs = p.octave * 7 + p.step + (to.octave * 7 + to.step) - (from.octave * 7 + from.step);
  const octave = Math.floor(abs / 7);
  const step = abs - octave * 7;
  const alter = midi(p) + midi(to) - midi(from) - midi({ step, alter: 0, octave });
  return { step, alter, octave };
}
