// Chords: human-readable names (Gm7, Bb2/D), \chordmode modifiers, transposition, \chordlyrics.
import type { ChordLyricLine, ChordLyricSegment, ChordSymbol, Diagnostic, PitchClass } from "./model.ts";
import { transpose } from "./pitch.ts";

const LETTER = "CDEFGAB";
const QUALITY_OK = /^(?:maj|min|m|dim|aug|sus|add|[0-9]|[+\-#b()])*$/;

const pc = (letter: string, acc: string): PitchClass => ({ step: LETTER.indexOf(letter), alter: acc === "#" ? 1 : acc === "b" ? -1 : 0 });

/** known = false: a quality outside the spec grammar (kept as text). */
export function parseChordName(text: string): { chord: ChordSymbol; known: boolean } | null {
  const m = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/.exec(text.trim());
  if (!m) return null;
  const chord: ChordSymbol = { root: pc(m[1], m[2]), quality: m[3] };
  if (m[4]) chord.bass = pc(m[4], m[5]);
  return { chord, known: QUALITY_OK.test(m[3]) };
}

const name = (p: PitchClass, flat: string, sharp: string) =>
  LETTER[p.step] + (p.alter > 0 ? sharp.repeat(p.alter) : flat.repeat(-p.alter));

export function formatChord(c: ChordSymbol, opts: { flat?: string; sharp?: string } = {}): string {
  const { flat = "b", sharp = "#" } = opts;
  return name(c.root, flat, sharp) + c.quality + (c.bass ? "/" + name(c.bass, flat, sharp) : "");
}

/** Transpose by the interval from → to (e.g. key Bb → C), with correct spelling. */
export function transposeChord(c: ChordSymbol, from: PitchClass, to: PitchClass): ChordSymbol {
  const t = (p: PitchClass): PitchClass => {
    const r = transpose({ ...p, octave: 4 }, { ...from, octave: 4 }, { ...to, octave: 4 });
    return { step: r.step, alter: r.alter };
  };
  return c.bass ? { root: t(c.root), quality: c.quality, bass: t(c.bass) } : { root: t(c.root), quality: c.quality };
}

const MODS = new Map([
  ["", ""], ["m", "m"], ["7", "7"], ["maj7", "maj7"], ["maj", "maj7"], ["m7", "m7"],
  ["dim", "dim"], ["dim7", "dim7"], ["aug", "aug"], ["sus2", "sus2"], ["sus4", "sus4"], ["sus", "sus4"],
  ["6", "6"], ["m6", "m6"], ["9", "9"], ["m9", "m9"], ["maj9", "maj9"], ["11", "11"], ["13", "13"],
  ["m7.5-", "m7b5"],
]);

/** \chordmode modifier (the part after ':') → quality as in a chord name; undefined = unsupported. */
export const chordQuality = (mods: string) => MODS.get(mods);

/** Chord quality → \chordmode modifier (Gm7 → "m7", Bb2 → "sus2"); undefined when \chordmode cannot express it. */
export function chordModifier(quality: string): string | undefined {
  const alias: Record<string, string> = { "2": "sus2", sus: "sus4", min: "m", maj: "maj7", m7b5: "m7.5-", ø: "m7.5-", "°": "dim", "+": "aug" };
  if (alias[quality]) return alias[quality];
  for (const [mod, q] of MODS) if (q === quality) return mod;
  return undefined;
}

/** Contents of a \chordlyrics block → lines. offset: position of the contents in the file. */
export function parseChordLyrics(raw: string, offset: number, diags: Diagnostic[]): ChordLyricLine[] {
  const lines: ChordLyricLine[] = [];
  let pos = 0;
  for (const full of raw.split("\n")) {
    const lineStart = offset + pos;
    pos += full.length + 1;
    const line = full.replace(/%.*/, "");
    const body = line.trim();
    if (!body) continue;
    const base = lineStart + line.length - line.trimStart().length;
    const segments: ChordLyricSegment[] = [];
    for (const m of body.matchAll(/\[([^\]]*)\]|\||\[|[^[|]+/g)) {
      const src = { from: base + m.index, to: base + m.index + m[0].length };
      if (m[0] === "|") segments.push({ text: "", bar: true, src });
      else if (m[0] === "[") diags.push({ severity: "error", message: "Unclosed bracket [", ...src });
      else if (m[1] !== undefined) {
        const parsed = parseChordName(m[1]);
        if (!parsed) {
          diags.push({ severity: "warning", message: `Unknown chord [${m[1]}]`, ...src });
          continue;
        }
        if (!parsed.known) diags.push({ severity: "warning", message: `Unrecognized chord quality [${m[1]}]`, ...src });
        segments.push({ chord: { ...parsed.chord, src }, text: "", src });
      } else {
        const last = segments.at(-1);
        if (last && !last.bar) {
          last.text += m[0];
          last.src = { from: last.src.from, to: src.to };
        } else if (m[0].trim()) segments.push({ text: m[0], src });
      }
    }
    lines.push({ segments, src: { from: base, to: base + body.length } });
  }
  return lines;
}
