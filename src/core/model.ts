// Song model: the result of parse() and the input for renderers.
// Every element has src: { from, to }, its position in the source text.

export type Src = { from: number; to: number };
export type Diagnostic = Src & { severity: "error" | "warning"; message: string };

/** step: 0 = C … 6 = B; alter: semitones (-2…2). */
export type PitchClass = { step: number; alter: number };
/** octave in scientific pitch notation: 4 = the middle C octave (c' in LilyPond). */
export type Pitch = PitchClass & { octave: number };

/** Ticks per whole note. 7680 = 2⁹·3·5, so it divides evenly by triplets, quintuplets and dots down to 64ths. */
export const WHOLE = 7680;

/** base: 1, 2, 4, 8…; factor: the multiplier from R1*4. */
export type Duration = { base: number; dots: number; factor?: [number, number] };
export type Markup = { text: string; place: "above" | "below" };
export type ChordSymbol = { root: PitchClass; quality: string; bass?: PitchClass };

/** start and ticks are counted from the start of the part (block), in ticks. */
type Timed = { start: number; ticks: number; src: Src };

export type NoteEvent = Timed & {
  kind: "note";
  pitches: Pitch[];
  duration: Duration;
  /** string number for each pitch (null = any) */
  strings: (number | null)[];
  tie: boolean;
  slurStart: boolean;
  slurEnd: boolean;
  beamStart: boolean;
  beamEnd: boolean;
  articulations: string[];
  dynamics: string[];
  markups: Markup[];
  /** for editing: the \relative reference pitch (as written, before \transpose); absent = absolute notation */
  rel?: Pitch;
  /** for editing: the next note in the \relative chain (its octave depends on this note) */
  relNext?: Src;
  /** pitch under \transpose: written ≠ sounding, so pitch editing is disabled */
  transposed?: boolean;
};
export type RestEvent = Timed & { kind: "rest"; variant: "rest" | "measure" | "spacer"; duration: Duration; markups: Markup[] };
export type ChordEvent = Timed & { kind: "chord"; chord: ChordSymbol; duration: Duration; tie: boolean; markups: Markup[] };
export type AttrData =
  | { kind: "key"; tonic: PitchClass; mode: string }
  | { kind: "time"; num: number; den: number }
  | { kind: "clef"; clef: string }
  | { kind: "tempo"; text?: string; unit?: Duration; bpm?: number }
  | { kind: "partial"; duration: Duration }
  | { kind: "bar"; style: string }
  | { kind: "mark"; text: string }
  | { kind: "break" };
export type AttrEvent = AttrData & { start: number; src: Src };
export type RepeatEvent = Timed & { kind: "repeat"; times: number; body: MusicEvent[]; alternatives: MusicEvent[][] };
export type TupletEvent = Timed & { kind: "tuplet"; num: number; den: number; body: MusicEvent[] };
export type MusicEvent = NoteEvent | RestEvent | ChordEvent | AttrEvent | RepeatEvent | TupletEvent;

/** newLine: the syllable starts a new line in text views (it was on a new source line). */
export type Syllable = { text: string; skip: boolean; hyphen: boolean; extender: boolean; newLine: boolean; src: Src };

/** The chord sits above the start of `text`. bar: a bar line in a chords-only line. */
export type ChordLyricSegment = { chord?: ChordSymbol & { src: Src }; text: string; bar?: boolean; src: Src };
export type ChordLyricLine = { segments: ChordLyricSegment[]; src: Src };

export type Part = {
  /** "" for a classic-style file (\score) */
  name: string;
  src: Src;
  like?: string;
  chords: MusicEvent[] | null;
  melody: MusicEvent[] | null;
  verses: Syllable[][];
  chordLyrics: ChordLyricLine[] | null;
};

export type Song = {
  version?: string;
  /** note-name language (\language), needed for editing */
  language: string;
  header: Record<string, string>;
  /** contents of the `global` variable (key, time signature, tempo) */
  global: MusicEvent[];
  parts: Part[];
  /** performance order; without \form, parts in file order */
  form: { part: string; src: Src }[];
};
