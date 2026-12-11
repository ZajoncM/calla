// Transposing a whole song by semitones: notes, chords, key. Spelling follows the simplest target key.
import type { AttrEvent, ChordSymbol, MusicEvent, Pitch, PitchClass, Song } from "./model.ts";
import { keySignature, midi, transpose } from "./pitch.ts";

const C4: Pitch = { step: 0, alter: 0, octave: 4 };
const SEMI = [0, 2, 4, 5, 7, 9, 11];
/** default interval spelling without a key: Bb +2 → C, not B# */
const DEFAULT = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];

/**
 * The interval (as the target pitch for C4) for a number of semitones.
 * With a key: the spelling that gives the key the fewest accidentals (E major +4 → Ab major, not G# major).
 */
export function interval(semitones: number, key?: { tonic: PitchClass; mode: string }): Pitch {
  const n = ((semitones % 12) + 12) % 12;
  let best: PitchClass = { step: DEFAULT[n][0], alter: DEFAULT[n][1] };
  if (key) {
    let score = Infinity;
    for (let step = 0; step < 7; step++) {
      const alter = ((n - SEMI[step] + 18) % 12) - 6;
      if (Math.abs(alter) > 1) continue;
      const t = transpose({ ...key.tonic, octave: 4 }, C4, { step, alter, octave: 4 });
      const s = Math.abs(keySignature(t, key.mode).fifths) + (step === best.step && alter === best.alter ? -0.5 : 0);
      if (s < score) [score, best] = [s, { step, alter }];
    }
  }
  return { ...best, octave: 4 + (semitones - SEMI[best.step] - best.alter) / 12 };
}

/** Double accidentals → the simpler enharmonic (F## → G), keeping the pitch. */
function simplify(p: Pitch): Pitch {
  let { step, alter } = p;
  while (alter > 1) { const s = (step + 1) % 7; alter -= (SEMI[s] - SEMI[step] + 12) % 12; step = s; }
  while (alter < -1) { const s = (step + 6) % 7; alter += (SEMI[step] - SEMI[s] + 12) % 12; step = s; }
  return { step, alter, octave: (midi(p) - SEMI[step] - alter) / 12 - 1 };
}

export const transposePitch = (p: Pitch, to: Pitch): Pitch => simplify(transpose(p, C4, to));
const pc = (p: PitchClass, to: Pitch): PitchClass => {
  const r = transposePitch({ ...p, octave: 4 }, to);
  return { step: r.step, alter: r.alter };
};
export function transposeChordSymbol(c: ChordSymbol, to: Pitch): ChordSymbol {
  return c.bass ? { ...c, root: pc(c.root, to), bass: pc(c.bass, to) } : { ...c, root: pc(c.root, to) };
}

/** A new song shifted by semitones (src positions unchanged). Notes get transposed: true (pitch editing disabled). */
export function transposeSong(song: Song, semitones: number): Song {
  if (!semitones) return song;
  const all = [song.global, ...song.parts.flatMap((p) => [p.melody ?? [], p.chords ?? []])].flat();
  const key = all.find((e): e is AttrEvent & { kind: "key" } => e.kind === "key");
  const to = interval(semitones, key);
  const map = (evs: MusicEvent[]): MusicEvent[] => evs.map((e): MusicEvent => {
    switch (e.kind) {
      case "note": return { ...e, pitches: e.pitches.map((p) => transposePitch(p, to)), transposed: true };
      case "chord": return { ...e, chord: transposeChordSymbol(e.chord, to) };
      case "key": return { ...e, tonic: pc(e.tonic, to) };
      case "repeat": return { ...e, body: map(e.body), alternatives: e.alternatives.map(map) };
      case "tuplet": return { ...e, body: map(e.body) };
      default: return e;
    }
  });
  return {
    ...song,
    global: map(song.global),
    parts: song.parts.map((p) => ({
      ...p,
      melody: p.melody && map(p.melody),
      chords: p.chords && map(p.chords),
      chordLyrics: p.chordLyrics && p.chordLyrics.map((l) => ({
        ...l,
        segments: l.segments.map((s) => (s.chord ? { ...s, chord: { ...transposeChordSymbol(s.chord, to), src: s.chord.src } } : s)),
      })),
    })),
  };
}
