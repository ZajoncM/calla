// Song playback from the model via Web Audio: melody + chords, no soundfont and no dependencies.
// ponytail: a simple synth (oscillators); real instrument sounds (soundfont) only when needed.
import { WHOLE, chordOnsets, leaves, midi, transposeSong } from "../core/index.ts";
import type { ChordSymbol, Duration, MusicEvent, Song, Src } from "../core/index.ts";

export type PlayOptions = {
  melody?: boolean;
  chords?: boolean;
  /** transposition in semitones */
  transpose?: number;
  /** quarter notes per minute; defaults to \tempo, otherwise 100 */
  bpm?: number;
  /** called when a note or chord starts sounding (its source src); null at the end */
  onPlay?: (src: Src | null) => void;
};
export type Playback = { stop(): void; done: Promise<void> };

type Tone = { start: number; ticks: number; midis: number[]; src: Src; chord: boolean };

const SEMI = [0, 2, 4, 5, 7, 9, 11];
const pcMidi = (p: { step: number; alter: number }, octave: number) => (octave + 1) * 12 + SEMI[p.step] + p.alter;
const ticksOf = (d: Duration) => (WHOLE / d.base) * (2 - 1 / 2 ** d.dots);
const endOf = (evs: MusicEvent[]) => evs.reduce((m, e) => ("ticks" in e ? Math.max(m, e.start + e.ticks) : m), 0);

/** Chord semitones above the root, from the quality name (m7, sus4, 2, maj7, dim…). */
export function chordTones(c: ChordSymbol): number[] {
  const q = c.quality;
  let third = /^(m(?!aj)|min)/.test(q) || /dim/.test(q) ? 3 : 4, fifth = /dim|b5|5-/.test(q) ? 6 : /aug|\+/.test(q) ? 8 : 7;
  if (/sus4|^sus$/.test(q)) third = 5;
  else if (/sus2|^m?2/.test(q)) third = 2;
  const out = [0, third, fifth];
  if (/dim7/.test(q)) out.push(9);
  else if (/maj/.test(q)) out.push(11);
  else if (/7|9|11|13/.test(q)) out.push(10);
  if (/6/.test(q)) out.push(9);
  if (/9/.test(q)) out.push(14);
  return out;
}

/** All tones in \form order, in ticks from the start of the song (repeats as written). */
export function tones(original: Song, opts: PlayOptions = {}): Tone[] {
  const song = transposeSong(original, opts.transpose ?? 0);
  const out: Tone[] = [];
  const byName = new Map(song.parts.map((p) => [p.name, p]));
  let offset = 0;
  for (const f of song.form) {
    const part = byName.get(f.part);
    if (!part) continue;
    if (opts.melody !== false && part.melody) {
      let last: Tone | undefined, tied = false;
      for (const e of leaves(part.melody)) {
        if (e.kind !== "note") { tied = false; continue; }
        if (tied && last) last.ticks = offset + e.start + e.ticks - last.start;
        else out.push((last = { start: offset + e.start, ticks: e.ticks, midis: e.pitches.map(midi), src: e.src, chord: false }));
        tied = e.tie;
      }
    }
    const len = Math.max(endOf(part.melody ?? []), endOf(part.chords ?? []));
    if (opts.chords !== false && part.chords) {
      const on = chordOnsets(part.chords);
      on.forEach((c, i) => {
        const end = on[i + 1]?.start ?? len;
        const root = pcMidi(c.chord.root, 3);
        const midis = chordTones(c.chord).map((t) => root + t);
        if (c.chord.bass) midis.unshift(pcMidi(c.chord.bass, 2));
        out.push({ start: offset + c.start, ticks: end - c.start, midis, src: c.src, chord: true });
      });
    }
    offset += len;
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Plays the song. Call from a user gesture (iOS only starts audio after a tap). */
export function play(song: Song, opts: PlayOptions = {}): Playback {
  const ctx = new AudioContext();
  const tempo = song.global.concat(song.parts[0]?.melody ?? []).find((e) => e.kind === "tempo" && e.bpm);
  const bpm = opts.bpm ?? (tempo?.kind === "tempo" && tempo.unit ? (tempo.bpm! * ticksOf(tempo.unit)) / (WHOLE / 4) : 100);
  const sec = 60 / bpm / (WHOLE / 4); // seconds per tick
  const t0 = ctx.currentTime + 0.1;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const all = tones(song, opts);
  let end = 0;
  for (const t of all) {
    const at = t0 + t.start * sec, dur = Math.max(0.05, t.ticks * sec);
    end = Math.max(end, at + dur);
    for (const m of t.midis) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = t.chord ? "sine" : "triangle";
      osc.frequency.value = 440 * 2 ** ((m - 69) / 12);
      const vol = t.chord ? 0.06 : 0.2;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(vol, at + 0.01);
      gain.gain.setTargetAtTime(vol * 0.6, at + 0.05, 0.2);
      gain.gain.setTargetAtTime(0, at + dur - 0.03, 0.02);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + dur + 0.1);
    }
    if (opts.onPlay && !t.chord) timers.push(setTimeout(() => opts.onPlay!(t.src), (at - ctx.currentTime) * 1000));
  }
  let resolve!: () => void;
  const done = new Promise<void>((r) => (resolve = r));
  const stop = () => {
    timers.forEach(clearTimeout);
    void ctx.close();
    opts.onPlay?.(null);
    resolve();
  };
  timers.push(setTimeout(stop, (end - ctx.currentTime + 0.2) * 1000));
  return { stop, done };
}
