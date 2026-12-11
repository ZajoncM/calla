// GUI editing as changes to the source text. Pure functions: (text, model, selection, action) → changes.
// The text stays the single source of truth, so undo and code sync work with no extra effort.
import { chordModifier, parseChordName } from "./chord.ts";
import { leaves } from "./lyrics.ts";
import type { AttrEvent, ChordEvent, Duration, MusicEvent, NoteEvent, Pitch, RestEvent, Song, Src, Syllable } from "./model.ts";
import { keySignature, midi, relative } from "./pitch.ts";

export type TextChange = { from: number; to: number; insert: string };
/** changes: in old-text positions, ascending; select: the edited element in the new text. */
export type Edit = { changes: TextChange[]; select: Src };
export type EditAction =
  | "up" | "down" // diatonic step up/down (accidentals from the key)
  | "sharp" | "flat" // semitone up/down
  | "octaveUp" | "octaveDown"
  | `dur:${number}` // duration: 1, 2, 4, 8, 16, 32
  | "dot" // dot: toggle
  | `text:${string}`; // new chord name or syllable text

type Target =
  | { kind: "note"; ev: NoteEvent }
  | { kind: "rest"; ev: RestEvent }
  | { kind: "chord"; ev: ChordEvent }
  | { kind: "chordlyric"; src: Src }
  | { kind: "syllable"; syl: Syllable };

const same = (a: Src, b: Src) => a.from === b.from && a.to === b.to;
const PITCH = /[A-Za-z]+(?:-(?:sharp|flat)+)?/y;
const MARKS = /['’,]*/y;
const DUR = /[0-9]+\.*(?:\*[0-9]+(?:\/[0-9]+)?)*/y;

function music(song: Song): MusicEvent[][] {
  return [song.global, ...song.parts.flatMap((p) => [p.melody, p.chords])].filter((m): m is MusicEvent[] => !!m);
}

function find(song: Song, src: Src): Target | null {
  for (const m of music(song))
    for (const e of leaves(m)) if (same(e.src, src)) return e.kind === "note" ? { kind: "note", ev: e } : e.kind === "rest" ? { kind: "rest", ev: e } : { kind: "chord", ev: e };
  for (const p of song.parts) {
    for (const v of p.verses) for (const syl of v) if (same(syl.src, src)) return { kind: "syllable", syl };
    for (const l of p.chordLyrics ?? []) for (const s of l.segments) if (s.chord && same(s.chord.src, src)) return { kind: "chordlyric", src };
  }
  return null;
}

const at = (re: RegExp, text: string, pos: number) => {
  re.lastIndex = pos;
  return re.exec(text)?.[0] ?? "";
};

/** Position (and length) of the duration in a note, rest or \chordmode chord. */
function durationAt(text: string, from: number): { pos: number; len: number } {
  let i = from;
  if (text[i] === "<") i = text.indexOf(">", i) + 1;
  else {
    i += at(PITCH, text, i).length;
    i += at(MARKS, text, i).length;
    i += at(/[!?]?(?:=['’,]*)?/y, text, i).length;
  }
  return { pos: i, len: at(DUR, text, i).length };
}

const durText = (d: Duration) => `${d.base}${".".repeat(d.dots)}${d.factor ? `*${d.factor[0]}${d.factor[1] !== 1 ? `/${d.factor[1]}` : ""}` : ""}`;
const marksText = (m: number) => (m > 0 ? "'".repeat(m) : ",".repeat(-m));

/** Note name in the file's language (for writing into the source). */
export function pitchName(p: { step: number; alter: number }, lang = "nederlands"): string {
  const letter = "cdefgab"[p.step];
  if (lang === "english") return letter + (p.alter > 0 ? "s".repeat(p.alter) : "f".repeat(-p.alter));
  if (lang === "deutsch" && p.step === 6) return p.alter === -1 ? "b" : "h" + (p.alter > 0 ? "is".repeat(p.alter) : "es".repeat(-p.alter));
  if (p.alter < 0 && (p.step === 2 || p.step === 5)) return letter + "s" + "es".repeat(-p.alter - 1); // es, as, eses, ases
  return letter + (p.alter > 0 ? "is".repeat(p.alter) : "es".repeat(-p.alter));
}

const SEMI = [0, 2, 4, 5, 7, 9, 11];
/** Semitone up (with a sharp) or down (with a flat); a natural note when possible. */
function semitone(p: Pitch, dir: 1 | -1): Pitch {
  const m = midi(p) + dir;
  const octave = Math.floor(m / 12) - 1, pc = ((m % 12) + 12) % 12;
  const nat = SEMI.indexOf(pc);
  if (nat >= 0) return { step: nat, alter: 0, octave };
  const step = SEMI.indexOf(pc - dir);
  return { step, alter: dir, octave };
}

/** Note pitch → text changes (fixing the next note's octave under \relative). */
function pitchEdit(text: string, song: Song, ev: NoteEvent, action: EditAction): TextChange[] | null {
  if (ev.pitches.length !== 1 || ev.transposed || text[ev.src.from] === "<") return null;
  const p = ev.pitches[0];
  let q: Pitch;
  if (action === "octaveUp" || action === "octaveDown") q = { ...p, octave: p.octave + (action === "octaveUp" ? 1 : -1) };
  else if (action === "sharp" || action === "flat") q = semitone(p, action === "sharp" ? 1 : -1);
  else {
    const abs = p.octave * 7 + p.step + (action === "up" ? 1 : -1);
    const step = ((abs % 7) + 7) % 7;
    q = { step, alter: keyAlters(song, ev.src.from)[step], octave: Math.floor(abs / 7) };
  }
  const marks = q.octave - (ev.rel ? relative(ev.rel, { ...q, marks: 0 }).octave : 3);
  const word = at(PITCH, text, ev.src.from), mk = at(MARKS, text, ev.src.from + word.length);
  const changes = [{ from: ev.src.from, to: ev.src.from + word.length + mk.length, insert: pitchName(q, song.language) + marksText(marks) }];

  // \relative: the next note's octave is relative to this one, so its ' and , must be recomputed to keep it in place.
  const next = ev.relNext && find(song, ev.relNext);
  if (next?.kind === "note") {
    const n = next.ev.pitches[0];
    let i = next.ev.src.from;
    if (text[i] === "<") i += 1 + at(/\s*/y, text, i + 1).length;
    i += at(PITCH, text, i).length;
    const old = at(MARKS, text, i);
    const want = marksText(n.octave - relative(q, { ...n, marks: 0 }).octave);
    if (old !== want) changes.push({ from: i, to: i + old.length, insert: want });
  }
  return changes;
}

/** Key signature in effect at a source position (the last \key before it). */
function keyAlters(song: Song, pos: number): number[] {
  let key: AttrEvent | undefined;
  for (const m of music(song)) for (const e of m) if (e.kind === "key" && e.src.from < pos && (!key || e.src.from > key.src.from)) key = e;
  return key?.kind === "key" ? keySignature(key.tonic, key.mode).alters : [0, 0, 0, 0, 0, 0, 0];
}

/** Duration → changes; the next note without its own duration gets an explicit one, since it inherited the old one. */
function durationEdit(text: string, song: Song, ev: NoteEvent | RestEvent | ChordEvent, action: EditAction): TextChange[] | null {
  const d: Duration = action === "dot" ? { ...ev.duration, dots: ev.duration.dots ? 0 : 1 } : { base: Number(action.slice(4)), dots: 0, factor: ev.duration.factor };
  if (![1, 2, 4, 8, 16, 32, 64].includes(d.base)) return null;
  const { pos, len } = durationAt(text, ev.src.from);
  const changes = [{ from: pos, to: pos + len, insert: durText(d) }];
  // LilyPond carries durations lexically: what counts is the next element in the text, wherever it is.
  let next: NoteEvent | RestEvent | ChordEvent | undefined;
  for (const m of music(song))
    for (const e of leaves(m)) if (e.src.from >= ev.src.to && (!next || e.src.from < next.src.from)) next = e;
  if (next) {
    const nd = durationAt(text, next.src.from);
    if (!nd.len) changes.push({ from: nd.pos, to: nd.pos, insert: durText({ base: next.duration.base, dots: next.duration.dots }) });
  }
  return changes;
}

function textEdit(text: string, song: Song, t: Target, value: string): TextChange[] | null {
  if (t.kind === "syllable") {
    const v = value.trim();
    if (!v) return null;
    const insert = /[\s{}"\\%]|^[0-9_]|^--$|^__$/.test(v) ? `"${v.replace(/["\\]/g, "\\$&")}"` : v;
    return [{ ...t.syl.src, insert }];
  }
  const parsed = parseChordName(value);
  if (!parsed) return null;
  if (t.kind === "chordlyric") return [{ ...t.src, insert: `[${value.trim()}]` }];
  if (t.kind !== "chord") return null;
  const mod = chordModifier(parsed.chord.quality);
  if (mod === undefined) return null;
  // \chordmode: g4.:m7/d → replace root, modifier and bass; the duration and the rest stay.
  const from = t.ev.src.from;
  const root = at(PITCH, text, from), dur = at(DUR, text, from + root.length);
  const tail = at(/(?::[0-9a-z.+\-^]*)?(?:\/\+?[A-Za-z]+(?:-(?:sharp|flat)+)?)?/y, text, from + root.length + dur.length);
  const c = parsed.chord;
  const insert = pitchName(c.root, song.language) + dur + (mod ? `:${mod}` : "") + (c.bass ? `/${pitchName(c.bass, song.language)}` : "");
  return [{ from, to: from + root.length + dur.length + tail.length, insert }];
}

/** Edit for the element at a source position (e.g. from a click on a note). null: not possible. */
export function edit(text: string, song: Song, src: Src, action: EditAction): Edit | null {
  const t = find(song, src);
  if (!t) return null;
  let changes: TextChange[] | null = null;
  if (action.startsWith("text:")) changes = textEdit(text, song, t, action.slice(5));
  else if (action.startsWith("dur:") || action === "dot") changes = t.kind === "note" || t.kind === "rest" || t.kind === "chord" ? durationEdit(text, song, t.ev, action) : null;
  else if (t.kind === "note") changes = pitchEdit(text, song, t.ev, action);
  if (!changes) return null;
  changes.sort((a, b) => a.from - b.from);
  const own = changes.filter((c) => c.from >= src.from && c.to <= src.to);
  const delta = own.reduce((n, c) => n + c.insert.length - (c.to - c.from), 0);
  return { changes, select: { from: src.from, to: src.to + delta } };
}

/** Apply changes to a text (for apps without CodeMirror, and for tests). */
export function applyChanges(text: string, changes: TextChange[]): string {
  let out = text;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

/** Key → action: arrows = step, Shift = semitone, Alt/Ctrl = octave, 1–6 = duration, . = dot. */
export function keyAction(e: { key: string; shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): EditAction | null {
  if (e.metaKey) return null;
  const up = e.key === "ArrowUp", down = e.key === "ArrowDown";
  if (up || down) return e.altKey || e.ctrlKey ? (up ? "octaveUp" : "octaveDown") : e.shiftKey ? (up ? "sharp" : "flat") : up ? "up" : "down";
  if (/^[1-6]$/.test(e.key) && !e.ctrlKey && !e.altKey) return `dur:${2 ** (Number(e.key) - 1)}`;
  if (e.key === ".") return "dot";
  return null;
}
