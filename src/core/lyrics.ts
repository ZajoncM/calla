// Shared by views: flattening music and assigning syllables to notes (like \lyricsto in LilyPond).
import type { ChordEvent, MusicEvent, NoteEvent, RestEvent, Syllable } from "./model.ts";

export type Leaf = NoteEvent | RestEvent | ChordEvent;

/** Notes, rests and chords in written order (repeats as written, not unfolded). */
export function leaves(events: MusicEvent[], out: Leaf[] = []): Leaf[] {
  for (const e of events) {
    if (e.kind === "note" || e.kind === "rest" || e.kind === "chord") out.push(e);
    else if (e.kind === "tuplet") leaves(e.body, out);
    else if (e.kind === "repeat") {
      leaves(e.body, out);
      for (const a of e.alternatives) leaves(a, out);
    }
  }
  return out;
}

/** Chords that start (excluding continuations after ~). */
export function chordOnsets(events: MusicEvent[]): ChordEvent[] {
  const out: ChordEvent[] = [];
  let tied = false;
  for (const e of leaves(events)) {
    if (e.kind === "chord" && !tied) out.push(e);
    tied = e.kind === "chord" && e.tie;
  }
  return out;
}

/**
 * Lyrics timeline: every note that takes a syllable, and every rest.
 * Tie continuations (~) and notes inside a slur (melisma) take no syllable.
 * syl = -1: a rest, or a note left without a syllable.
 */
export function lyricTimeline(verse: Syllable[], melody: MusicEvent[]): { ev: NoteEvent | RestEvent; syl: number }[] {
  const out: { ev: NoteEvent | RestEvent; syl: number }[] = [];
  let next = 0, tied = false, slur = false;
  for (const e of leaves(melody)) {
    if (e.kind === "rest") {
      if (e.variant !== "spacer") out.push({ ev: e, syl: -1 });
      tied = false;
      continue;
    }
    if (e.kind !== "note") continue;
    const cont = tied || slur;
    if (e.slurStart) slur = true;
    if (e.slurEnd) slur = false;
    tied = e.tie;
    if (!cont) out.push({ ev: e, syl: next < verse.length ? next++ : -1 });
  }
  return out;
}
