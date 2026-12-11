// Text views: 4 (lyrics only, with sections) and 5 (lyrics with chords above the syllables).
// Pure functions: Song → HTML string. No DOM, so they also work in SSR and tests.
import { chordOnsets, formatChord, interval, lyricTimeline, transposeSong } from "../core/index.ts";
import { transposeChordSymbol } from "../core/transpose.ts";
import type { ChordEvent, ChordLyricLine, ChordLyricSegment, ChordSymbol, MusicEvent, Part, Song, Syllable } from "../core/index.ts";

export type TextOptions = {
  /** transposition in semitones (+2 = a whole tone up) */
  transpose?: number;
  /** show sus2 as "2" (Bb2 instead of Bbsus2) */
  sus2As2?: boolean;
  /** accidentals in chord names, e.g. { flat: "♭", sharp: "♯" } */
  flat?: string;
  sharp?: string;
  /** repeated part: in full ("full") or just its label ("label", the default) */
  repeats?: "full" | "label";
  /** title and authors at the top (default true) */
  header?: boolean;
};

// ---------- data: part lines ----------

/**
 * A part's verses as lines of segments (chord above the start of the text).
 * Rule order from the spec: \chordlyrics, then alignment by time, then chords only.
 */
export function partLines(part: Part): ChordLyricLine[][] {
  if (part.chordLyrics) return [part.chordLyrics];
  const chords = part.chords ? chordOnsets(part.chords) : [];
  if (part.verses.length) return part.verses.map((v) => align(v, part.melody ?? [], chords));
  if (!chords.length) return [];
  const segments = chords.map((c): ChordLyricSegment => ({ chord: { ...c.chord, src: c.src }, text: "", src: c.src }));
  return [[{ segments, src: { from: segments[0].src.from, to: segments.at(-1)!.src.to } }]];
}

/** Rule 2: the chord goes above the syllable sounding when it starts; during a rest, before the next syllable. */
function align(verse: Syllable[], melody: MusicEvent[], chords: ChordEvent[]): ChordLyricLine[] {
  const timeline = lyricTimeline(verse, melody).map((t) => ({ start: t.ev.start, syl: t.syl }));

  const at: ChordEvent[][] = verse.map(() => []);
  const trailing: ChordEvent[] = [];
  for (const c of chords) {
    let k = timeline.findLastIndex((t) => t.start <= c.start);
    if (k < 0) k = 0;
    while (k < timeline.length && timeline[k].syl < 0) k++;
    const syl = timeline[k]?.syl;
    if (syl === undefined) trailing.push(c);
    else at[syl].push(c);
  }

  const lines: ChordLyricLine[] = [];
  const seg = (c: ChordEvent | undefined, text: string, src: ChordLyricSegment["src"]): ChordLyricSegment =>
    c ? { chord: { ...c.chord, src: c.src }, text, src } : { text, src };
  verse.forEach((s, i) => {
    if (s.newLine || !lines.length) lines.push({ segments: [], src: { ...s.src } });
    const line = lines.at(-1)!;
    const cs = at[i];
    for (const c of cs.slice(0, -1)) line.segments.push(seg(c, "", c.src));
    line.segments.push(seg(cs.at(-1), (s.skip ? "" : s.text) + (s.hyphen ? "" : " "), s.src));
    line.src.to = s.src.to;
  });
  if (trailing.length) {
    if (!lines.length) lines.push({ segments: [], src: { ...trailing[0].src } });
    for (const c of trailing) lines.at(-1)!.segments.push(seg(c, "", c.src));
  }
  return lines;
}

// ---------- chords: transposition and names ----------

export function chordName(c: ChordSymbol, opts: TextOptions = {}): string {
  let ch = opts.transpose ? transposeChordSymbol(c, interval(opts.transpose)) : c;
  if (opts.sus2As2 && ch.quality.startsWith("sus2")) ch = { ...ch, quality: "2" + ch.quality.slice(4) };
  return formatChord(ch, opts);
}

// ---------- HTML ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const at = (src: { from: number; to: number }) => ` data-from="${src.from}" data-to="${src.to}"`;

function lineHtml(line: ChordLyricLine, opts: TextOptions, chords: boolean): string {
  // Segment text is split into words and spaces; a word (even one joined from several segments, e.g. num[Bb]ber)
  // never breaks, only spaces do. A chord sits above the first piece of its segment.
  let html = "", word = "";
  for (const s of line.segments) {
    const pieces = s.text.match(/\s+|\S+/g) ?? [""];
    pieces.forEach((p, i) => {
      const chord = chords && i === 0 && s.chord;
      if (/^\s+$/.test(p) && !chord) {
        if (word) html += `<span class="calla-w">${word}</span>`;
        html += " ";
        word = "";
        return;
      }
      const text = p ? `<span class="calla-text"${at(s.src)}>${esc(p)}</span>` : "";
      word += chord
        ? `<span class="calla-seg"><span class="calla-chord"${at(chord.src)}>${esc(chordName(chord, opts))}</span>${text || '<span class="calla-text">&#8203;</span>'}</span>`
        : text;
    });
  }
  if (word) html += `<span class="calla-w">${word}</span>`;
  return html.trim() ? `<div class="calla-line">${html}</div>` : "";
}

function render(original: Song, { transpose = 0, ...opts }: TextOptions, chords: boolean): string {
  const song = transposeSong(original, transpose); // the key decides the spelling (E +4 → Ab, not G#)
  const h = song.header;
  let out = "";
  if (opts.header !== false && (h.title || h.poet || h.composer)) {
    const credits = [...new Set([h.poet, h.composer, h.arranger].filter(Boolean))].map((s) => esc(s!)).join(" · ");
    out += `<header class="calla-header">${h.title ? `<h1 class="calla-title">${esc(h.title)}</h1>` : ""}${credits ? `<p class="calla-credits">${credits}</p>` : ""}</header>`;
  }
  const byName = new Map(song.parts.map((p) => [p.name, p]));
  const seen = new Set<string>();
  for (const f of song.form) {
    const part = byName.get(f.part);
    if (!part) continue;
    const label = part.name ? `<h2 class="calla-label"${at(f.src)}>${esc(part.name)}</h2>` : "";
    if (seen.has(part.name) && opts.repeats !== "full") {
      out += `<section class="calla-part calla-repeat">${label}</section>`;
      continue;
    }
    seen.add(part.name);
    const stanzas = partLines(part)
      .map((lines) => lines.map((l) => lineHtml(l, opts, chords)).join(""))
      .filter(Boolean)
      .map((s) => `<div class="calla-stanza">${s}</div>`);
    out += `<section class="calla-part">${label}${stanzas.join("")}</section>`;
  }
  return `<div class="calla-song${chords ? " calla-chords" : ""}">${out}</div>`;
}

/** View 4: lyrics only, with part labels. */
export const renderLyrics = (song: Song, opts: TextOptions = {}) => render(song, opts, false);
/** View 5: lyrics with chords above the syllables. */
export const renderChordLyrics = (song: Song, opts: TextOptions = {}) => render(song, opts, true);

/** Highlights elements from a source range (e.g. the editor cursor); null clears. Needs the DOM. */
export function selectInText(root: ParentNode, src: { from: number; to: number } | null): void {
  for (const el of root.querySelectorAll(".calla-selected")) el.classList.remove("calla-selected");
  if (!src) return;
  for (const el of root.querySelectorAll<HTMLElement>("[data-from]"))
    if (+el.dataset.from! < Math.max(src.to, src.from + 1) && +el.dataset.to! > src.from) el.classList.add("calla-selected");
}

/** Default look; CSS variables on .calla-song change it without overriding rules. */
export const css = `
.calla-song { font-family: var(--calla-font, inherit); line-height: 1.35; }
.calla-title { font-size: 1.4em; margin: 0; }
.calla-credits { margin: .2em 0 0; opacity: .7; }
.calla-part { margin-block: var(--calla-part-gap, 1.2em); }
.calla-label { font: inherit; font-weight: 700; margin: 0 0 .3em; color: var(--calla-label-color, inherit); }
.calla-stanza + .calla-stanza { margin-top: var(--calla-stanza-gap, .8em); }
.calla-line { margin-block: var(--calla-line-gap, .15em); }
.calla-w { white-space: nowrap; }
.calla-seg { display: inline-block; }
.calla-song .calla-selected { background: var(--calla-selected-bg, #d2e3fc); border-radius: 2px; }
.calla-chord { display: block; padding-right: .5em; line-height: 1.2; color: var(--calla-chord-color, #b3261e); font-weight: var(--calla-chord-weight, 700); font-size: var(--calla-chord-size, .9em); }
`;
