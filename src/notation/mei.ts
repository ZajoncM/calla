// Model → MEI (XML) for Verovio: views "chords" (notation; chord names, lyrics and tablature can each be shown or hidden),
// and "chart" (a band chord chart, staves only where there is a melody).
// A pure function, no DOM and no Verovio. Every element has xml:id = src-<from>-<to>-<n>, i.e. its source position.
import { WHOLE, chordOnsets, formatChord, lyricTimeline, midi, transposeSong } from "../core/index.ts";
import type { AttrEvent, ChordEvent, ChordSymbol, Duration, Markup, MusicEvent, NoteEvent, Part, Pitch, Song, Src, Syllable } from "../core/index.ts";
import { absolute, keySignature, parsePitchName } from "../core/pitch.ts";

export type View = "chords" | "chart";
export type MeiOptions = {
  view?: View;
  /** staff with notes (false with tablature: tablature only) */
  staff?: boolean;
  tab?: boolean;
  chords?: boolean;
  lyrics?: boolean;
  /** chord rhythm as slashes instead of the melody */
  slashes?: boolean;
  /** bar identical to the previous one → % */
  simile?: boolean;
  /** boxed part names */
  sections?: boolean;
  /** sus2 as "2" (Bb2) */
  sus2As2?: boolean;
  /** part repeated by \form: in full ("full") or skipped ("skip", the default) */
  repeats?: "full" | "skip";
  /** transposition in semitones */
  transpose?: number;
  /** chord chart: a staff only for parts with a melody; other parts show chord names, with rhythm slashes only
   * where \chords writes a rhythm; each part on a new line */
  chart?: boolean;
  /** chart: bars per line (default 4) when the part has no \break */
  barsPerLine?: number;
};

/** View presets; any option can be overridden. */
export const VIEWS: Record<View, MeiOptions> = {
  chords: { chords: true },
  chart: { chart: true, chords: true },
};

/** Chart: id prefix of bars without a staff; NotationView hides the staff lines of their systems. */
export const STAFFLESS = "calla-staffless";
/** Chart: chord names of staffless bars sit below the staff, moved up this far to sit between the bar lines (MEI vo, half staff spaces). */
const HARM_LOW = 8;

/** Source position from an SVG/MEI element id. */
export function parseId(id: string): Src | null {
  const m = /^src-(\d+)-(\d+)-\d+$/.exec(id);
  return m ? { from: +m[1], to: +m[2] } : null;
}

// ---------- time ----------

const ticksOf = (d: Duration) => (WHOLE / d.base) * (2 - 1 / 2 ** d.dots) * (d.factor ? d.factor[0] / d.factor[1] : 1);

/** Length → dotted notes (greedy), e.g. when a note is split at a bar line. */
function decompose(ticks: number): Duration[] {
  const out: Duration[] = [];
  for (let base = 1; base <= 64 && ticks > 0; base *= 2)
    for (let dots = 2; dots >= 0; dots--) {
      const v = ticksOf({ base, dots });
      if (Number.isInteger(v) && v <= ticks) { out.push({ base, dots }); ticks -= v; break; }
    }
  return out;
}
const endOf = (evs: MusicEvent[]) => evs.reduce((m, e) => ("ticks" in e ? Math.max(m, e.start + e.ticks) : m), 0);

// ---------- staff items ----------

type L = {
  kind: "note" | "rest" | "space" | "mrest";
  start: number;
  ticks: number;
  dur: Duration;
  src: Src;
  pitches: Pitch[];
  strings: (number | null)[];
  ev?: NoteEvent;
  slash?: boolean;
  /** a slash from a spacer (s1): no chord of its own */
  spacer?: boolean;
  /** text above/below a chord or spacer (notes keep theirs on ev) */
  markups?: Markup[];
  tieIn: boolean;
  tieOut: boolean;
  /** note in a tuplet: the written duration stays */
  tup?: boolean;
  /** split by a bar line */
  split?: boolean;
  /** first piece of a note split by a bar line (only it carries lyrics and marks) */
  head: boolean;
};
type T = { kind: "tuplet"; start: number; ticks: number; num: number; den: number; items: L[] };
type Item = L | T;
type Marks = { rptStart: Set<number>; rptEnd: Set<number>; endings: { from: number; to: number; n: number }[]; attrs: AttrEvent[] };

const SLASH: Pitch = { step: 6, alter: 0, octave: 4 };

/** Music → flat item list; slash: chords as rhythm slashes. */
function flatten(events: MusicEvent[], slash: boolean, out: Item[], m: Marks, st = { tie: false }): Item[] {
  for (const e of events) {
    const base = { start: e.start, ticks: "ticks" in e ? e.ticks : 0, src: e.src, strings: [] as (number | null)[], head: true, tieOut: false };
    switch (e.kind) {
      case "note":
        if (slash) break;
        out.push({ ...base, kind: "note", dur: e.duration, pitches: e.pitches, strings: e.strings, ev: e, tieIn: st.tie, tieOut: e.tie });
        st.tie = e.tie;
        break;
      case "chord":
        if (!slash) break;
        out.push({ ...base, kind: "note", dur: e.duration, pitches: [SLASH], slash: true, markups: e.markups, tieIn: st.tie, tieOut: e.tie });
        st.tie = e.tie;
        break;
      case "rest": {
        const kind = e.variant === "measure" ? "mrest" : e.variant === "spacer" ? (slash ? "note" : "space") : "rest";
        out.push({ ...base, kind, dur: e.duration, pitches: kind === "note" ? [SLASH] : [], slash: kind === "note", spacer: e.variant === "spacer", markups: e.markups, tieIn: false });
        st.tie = false;
        break;
      }
      case "tuplet": {
        const items = flatten(e.body, slash, [], m, st).filter((i): i is L => i.kind !== "tuplet").map((i) => ({ ...i, tup: true }));
        if (items.length) out.push({ kind: "tuplet", start: e.start, ticks: e.ticks, num: e.num, den: e.den, items });
        break;
      }
      case "repeat": {
        m.rptStart.add(e.start);
        flatten(e.body, slash, out, m, st);
        if (!e.alternatives.length) m.rptEnd.add(endOf(e.body) || e.start + e.ticks);
        e.alternatives.forEach((alt, i) => {
          if (!alt.length) return;
          const from = Math.min(...alt.map((a) => a.start)), to = endOf(alt);
          m.endings.push({ from, to, n: i + 1 });
          if (i < e.alternatives.length - 1) m.rptEnd.add(to);
          flatten(alt, slash, out, m, st);
        });
        break;
      }
      default:
        m.attrs.push(e);
    }
  }
  return out;
}

/** Bar starts and lengths from \time and \partial. */
function bars(attrs: AttrEvent[], end: number): { start: number; len: number; offset: number }[] {
  const out: { start: number; len: number; offset: number }[] = [];
  const partial = attrs.find((a) => a.kind === "partial" && a.start === 0);
  let first = partial?.kind === "partial" ? ticksOf(partial.duration) : 0;
  let t = 0, len = WHOLE;
  while (t < end) {
    for (const a of attrs) if (a.kind === "time" && a.start <= t) len = (WHOLE * a.num) / a.den;
    const l = first || len;
    out.push({ start: t, len: l, offset: len - l });
    t += l;
    first = 0;
  }
  return out;
}

/** Splits items into bars; a note across a bar line → two tied notes. */
function splitBars(items: Item[], bs: { start: number; len: number }[]): Item[][] {
  const res: Item[][] = bs.map(() => []);
  let b = 0;
  for (const it of items) {
    let start = it.start, rest = it.ticks, first = true;
    while (rest > 0) {
      while (b < bs.length - 1 && start >= bs[b].start + bs[b].len) b++;
      const end = bs[b].start + bs[b].len;
      const whole = start + rest <= end || b === bs.length - 1 || it.kind === "tuplet";
      const ticks = whole ? rest : end - start;
      if (it.kind === "tuplet") res[b].push(it);
      else {
        const piece: L = { ...it, start, ticks, head: first, split: !(first && whole) };
        if (it.kind === "note") {
          piece.tieIn = first ? it.tieIn : true;
          piece.tieOut = whole ? it.tieOut : true;
        }
        res[b].push(piece);
      }
      if (whole) break;
      start = end;
      rest -= ticks;
      first = false;
    }
  }
  return res;
}

// ---------- names, accidentals, key ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const PNAME = "cdefgab";
const ACCID: Record<number, string> = { 2: "x", 1: "s", 0: "n", [-1]: "f", [-2]: "ff" };
const ACCID_GES: Record<number, string> = { 2: "ss", 1: "s", [-1]: "f", [-2]: "ff" };
function keySig(a: AttrEvent | undefined): { sig: string; alters: number[] } {
  if (a?.kind !== "key") return { sig: "0", alters: [0, 0, 0, 0, 0, 0, 0] };
  const { fifths: f, alters } = keySignature(a.tonic, a.mode);
  return { sig: f > 0 ? `${f}s` : f < 0 ? `${-f}f` : "0", alters };
}

const CLEFS: Record<string, string> = {
  treble: 'clef.shape="G" clef.line="2"', violin: 'clef.shape="G" clef.line="2"', G: 'clef.shape="G" clef.line="2"',
  bass: 'clef.shape="F" clef.line="4"', F: 'clef.shape="F" clef.line="4"',
  alto: 'clef.shape="C" clef.line="3"', C: 'clef.shape="C" clef.line="3"', tenor: 'clef.shape="C" clef.line="4"',
  treble_8: 'clef.shape="G" clef.line="2" clef.dis="8" clef.dis.place="below"',
  G_8: 'clef.shape="G" clef.line="2" clef.dis="8" clef.dis.place="below"',
  bass_8: 'clef.shape="F" clef.line="4" clef.dis="8" clef.dis.place="below"',
};

/** Chord name for MEI: Gm⁷ (superscript extensions), ♭/♯. */
function harmText(c: ChordSymbol, o: MeiOptions): string {
  const sym = { flat: "♭", sharp: "♯" };
  let q = c.quality;
  if (o.sus2As2 && q.startsWith("sus2")) q = "2" + q.slice(4);
  const m = /^(m(?!aj)|min)?(.*)$/.exec(q)!;
  // bold (sans-serif: css); large in the chart, as on band chord charts (other views pack bars tighter: names would collide)
  return `<rend fontweight="bold"${o.chart ? ' fontsize="x-large"' : ""}>${esc(formatChord({ root: c.root, quality: m[1] ?? "" }, sym)) +
    (m[2] ? `<rend rend="sup">${esc(m[2])}</rend>` : "") + (c.bass ? "/" + esc(formatChord({ root: c.bass, quality: "" }, sym)) : "")}</rend>`;
}

// ---------- tablature ----------

/** Like guitar tabs elsewhere (MuseScore, Guitar Pro): a TAB clef, and time signatures only on the notes staff. */
const TAB_METER = '<meterSig visible="false"/>';
const TAB_LOOK = `<clef shape="TAB" line="5"/>${TAB_METER}`;

const TUNINGS: Record<string, string> = { standard: "e, a, d g b e'", "drop d": "d, a, d g b e'", dadgad: "d, a, d g a d'" };

/** Strings from highest (1) to lowest, as MIDI numbers; tuning: a name or LilyPond notes from the lowest. */
function tuning(name = "standard"): number[] {
  const notes = (TUNINGS[name.toLowerCase()] ?? name).trim().split(/\s+/).map((w) => {
    const m = /^([a-z]+)([',]*)$/.exec(w);
    const pc = m && parsePitchName(m[1]);
    if (!pc) return null;
    const marks = [...m[2]].reduce((n, ch) => n + (ch === "'" ? 1 : -1), 0);
    return midi(absolute({ ...pc, marks }));
  });
  return notes.every((n) => n !== null) && notes.length ? (notes as number[]).reverse() : tuning("standard");
}

/** String and fret for each pitch: an explicit string (c\5) or the lowest fret on a free string. */
function frets(pitches: Pitch[], strings: (number | null)[], open: number[], capo: number) {
  const used = new Set<number>();
  return pitches.map((p, i) => {
    const m = midi(p) - capo;
    let s = strings[i] ?? 0;
    if (!(s >= 1 && s <= open.length && m >= open[s - 1])) {
      s = 0;
      for (let k = 1; k <= open.length; k++)
        if (!used.has(k) && m >= open[k - 1] && (!s || m - open[k - 1] < m - open[s - 1])) s = k;
    }
    used.add(s);
    return s ? { course: s, fret: m - open[s - 1] } : null;
  });
}

// ---------- MEI ----------

export function toMei(original: Song, opts: MeiOptions = {}): string {
  const song = transposeSong(original, opts.transpose ?? 0);
  const o: MeiOptions = { staff: true, sections: true, repeats: "skip", ...VIEWS[opts.view ?? "chords"], ...opts };
  const staffs = (o.staff !== false ? 1 : 0) + (o.tab ? 1 : 0);
  const S = o.staff !== false ? 1 : 0; // number of the note staff (0 = none)
  const TAB = o.tab ? staffs : 0;
  const ctl = S || TAB; // staff for chords, labels, tempo
  const open = tuning(song.header.tuning);
  const capo = Number(song.header.capo) || 0;
  let n = 0;
  const id = (src: Src) => `src-${src.from}-${src.to}-${n++}`;

  const byName = new Map(song.parts.map((p) => [p.name, p]));
  const seen = new Set<string>();
  const parts: Part[] = [];
  for (const f of song.form) {
    const p = byName.get(f.part);
    if (!p || (seen.has(p.name) && o.repeats !== "full")) continue;
    seen.add(p.name);
    parts.push(p);
  }

  type Measure = { xml: string[]; ctl: string[]; left?: string; right?: string; ending?: number; scoreDef?: string; metcon?: boolean; sb?: boolean; staffless?: boolean };
  const measures: Measure[] = [];
  let key = keySig(undefined), meter = "", clef = "", firstDef = "", tempo = "";

  for (const part of parts) {
    // Chord source: \chords, or the \chordlyrics chords one per bar.
    let chordEvents = part.chords;
    if (!chordEvents && part.chordLyrics) {
      const len = timeLen(song) ?? WHOLE;
      chordEvents = [...song.global, ...part.chordLyrics.flatMap((l) => l.segments.filter((s) => s.chord)).map((s, i): ChordEvent => ({
        kind: "chord", start: i * len, ticks: len, duration: { base: 1, dots: 0 }, chord: s.chord!, tie: false, markups: [], src: s.chord!.src,
      }))];
    }
    const slash = o.chart ? !part.melody : (!!o.slashes && !!chordEvents) || !part.melody;
    // Chart: slashes only for a rhythm written in \chords (not for spacers or \chordlyrics chords).
    const rhythm = !o.chart || !!part.chords;
    const staffEvents = slash ? chordEvents : part.melody;
    if (!staffEvents) continue;
    const m = marks();
    const items = flatten(staffEvents, slash, [], m);
    // Slashes without their own meter (classic style): time, key and pickup from the melody.
    if (slash && part.melody) for (const e of part.melody) if (!("ticks" in e) && !m.attrs.some((a) => a.kind === e.kind && a.start === e.start)) m.attrs.push(e);
    if (!items.length) continue;
    const onsets = o.chords && chordEvents ? chordOnsets(chordEvents) : [];

    // No melody: the \chordlyrics text under the slash of its chord (the words after each chord, chords in order).
    const barLyrics = new Map<number, string>();
    if (o.lyrics && slash && part.chordLyrics && chordEvents) {
      const texts: { text: string; src: Src }[] = [];
      for (const line of part.chordLyrics) for (const sg of line.segments) {
        if (sg.chord) texts.push({ text: sg.text.trim(), src: { from: sg.chord.src.to, to: sg.src.to } });
        else if (!sg.bar && texts.length) texts[texts.length - 1].text += " " + sg.text.trim(); // words before a line's first chord
      }
      chordOnsets(chordEvents).forEach((c, i) => {
        const t = texts[i];
        if (t?.text) barLyrics.set(c.start, `<verse n="1"><syl xml:id="${id(t.src)}">${esc(t.text)}</syl></verse>`);
      });
    }
    const breaks = new Set([...m.attrs, ...(chordEvents ?? []), ...(part.melody ?? [])].filter((e) => e.kind === "break").map((e) => e.start));
    const bs = bars(m.attrs, Math.max(endOf(staffEvents), chordEvents ? endOf(chordEvents) : 0));
    const perBar = splitBars(items, bs);

    // Lyrics: note → syllables of each verse.
    const lyr = new Map<NoteEvent, string[]>();
    if (o.lyrics && !slash) part.verses.forEach((verse, v) => {
      let inWord = false;
      const wordpos = (s: Syllable) => {
        const w = s.hyphen ? (inWord ? "m" : "i") : inWord ? "t" : "";
        inWord = s.hyphen;
        return w;
      };
      for (const t of lyricTimeline(verse, part.melody!)) {
        if (t.syl < 0 || t.ev.kind !== "note") continue;
        const s = verse[t.syl];
        const wp = wordpos(s);
        if (s.skip) continue;
        const con = s.hyphen ? ' con="d"' : s.extender ? ' con="u"' : "";
        (lyr.get(t.ev) ?? lyr.set(t.ev, []).get(t.ev)!)[v] =
          `<verse n="${v + 1}"><syl xml:id="${id(s.src)}"${wp ? ` wordpos="${wp}"` : ""}${con}>${esc(s.text)}</syl></verse>`;
      }
    });

    const sounding = (t: number) => onsets.findLast((c) => c.start <= t);
    let prevSig = "";
    const pending: Record<string, { form?: string; startid: string } | undefined> = {};

    // chart lines: from the part start and each \break; longer than barsPerLine → split into even lines (8 → 4 + 4, 6 → 3 + 3)
    const lineStarts = new Set<number>();
    const ends = [...bs.keys()].filter((bi) => bi === 0 || breaks.has(bs[bi].start)).concat(bs.length);
    for (let i = 0; i + 1 < ends.length; i++) {
      const n = ends[i + 1] - ends[i], k = Math.ceil(n / (o.barsPerLine ?? 4));
      for (let j = 0; j < k; j++) lineStarts.add(ends[i] + Math.ceil((j * n) / k));
    }

    bs.forEach((bar, bi) => {
      const mm: Measure = { xml: [], ctl: [] };
      if (o.chart && measures.length && lineStarts.has(bi)) mm.sb = true;
      if (o.chart && !part.melody) mm.staffless = true;
      measures.push(mm);
      const end = bar.start + bar.len;
      if (bar.offset) mm.metcon = false;
      const at = (t: number) => `staff="${ctl}" tstamp="${+(1 + (t - bar.start) / (WHOLE / den(m.attrs, t))).toFixed(4)}"`;

      // key, time and clef changes at the start of a bar
      const attrsHere = m.attrs.filter((a) => a.start >= bar.start && a.start < end);
      const k = attrsHere.findLast((a) => a.kind === "key");
      const ti = attrsHere.findLast((a) => a.kind === "time");
      const cl = attrsHere.findLast((a) => a.kind === "clef");
      const def: string[] = [];
      if (k) { const ks = keySig(k); if (ks.sig !== key.sig) def.push(`keysig="${ks.sig}"`); key = ks; }
      if (ti?.kind === "time") { const mt = `meter.count="${ti.num}" meter.unit="${ti.den}"`; if (mt !== meter) def.push(mt); meter = mt; }
      if (cl?.kind === "clef") clef = CLEFS[cl.clef] ?? clef;
      if (!firstDef) firstDef = `${meter || 'meter.count="4" meter.unit="4"'} keysig="${key.sig}"`;
      else if (def.length) mm.scoreDef = `<scoreDef ${def.join(" ")}>${TAB ? `<staffGrp><staffDef n="${TAB}">${TAB_METER}</staffDef></staffGrp>` : ""}</scoreDef>`;

      if (bi === 0 && o.sections && part.name) mm.ctl.push(`<reh staff="${ctl}" tstamp="1"><rend rend="box" halign="left">${esc(part.name)}</rend></reh>`);
      for (const a of attrsHere) {
        if (a.kind === "mark") mm.ctl.push(`<reh ${at(a.start)}>${esc(a.text)}</reh>`);
        if (a.kind === "tempo") {
          if (tempoXml(a, "") !== tempo) mm.ctl.push(tempoXml(a, at(a.start)));
          tempo = tempoXml(a, "");
        }
        if (a.kind === "bar") {
          if (a.style === ".|:") (a.start === bar.start ? mm : measures[measures.length - 2] ?? mm).left = "rptstart";
          else (a.start === bar.start && bi > 0 ? measures[measures.length - 2] : mm).right = BARS[a.style] ?? "single";
        }
      }
      if (m.rptStart.has(bar.start)) mm.left = "rptstart";
      if (m.rptEnd.has(end)) mm.right = "rptend";
      const ending = m.endings.find((e) => bar.start >= e.from && bar.start < e.to);
      if (ending) mm.ending = ending.n;

      // % (simile): same rhythm and same sounding chords as the previous bar
      const its = perBar[bi];
      const flat = its.flatMap((i) => (i.kind === "tuplet" ? i.items : [i]));
      const sig = flat.map((l) => `${l.kind}${l.start - bar.start}:${l.ticks}${l.tieIn ? "~" : ""}:${sounding(l.start)?.chord ? harmText(sounding(l.start)!.chord, o) : ""}`).join(" ");
      const simile = !!o.simile && slash && bi > 0 && flat.length > 0 && sig === prevSig;
      prevSig = sig;

      // directions on chords and spacers ("rhythm sim."); kept with % too
      for (const l of flat) for (const mk of l.markups ?? []) mm.ctl.push(`<dir ${at(l.start)} place="${mk.place}">${esc(mk.text)}</dir>`);

      if (simile) {
        if (S) mm.xml.push(`<staff n="${S}"><layer n="1"><mRpt num.visible="false"/></layer></staff>`);
        if (TAB) mm.xml.push(`<staff n="${TAB}"><layer n="1"><mRpt/></layer></staff>`);
        return;
      }
      const accState = new Map<string, number>();
      const beat = den(m.attrs, bar.start) === 8 && (bar.len + bar.offset) % (3 * WHOLE / 8) === 0 ? (3 * WHOLE) / 8 : WHOLE / 4;
      const beatOf = (t: number) => Math.floor((t - bar.start + bar.offset) / beat);
      // Chord charts: a bar of plain chords (on the beat, whole beats, no ties) → one stemless slash per beat
      // slashes on the middle line, also with the guitar clef (an octave lower)
      const slashOct = (clef || CLEFS[o.tab || song.header.tuning ? "treble_8" : "treble"]).includes('clef.dis="8"') ? 3 : 4;
      const beatDur = `dur="4"${beat === WHOLE / 4 ? "" : ' dots="1"'}`;
      const onBeat = (l: L) => l.kind === "note" && l.slash && !l.tup && !l.tieIn && !l.tieOut &&
        (l.start - bar.start + bar.offset) % beat === 0 && l.ticks % beat === 0;
      const plain = slash && rhythm && flat.length > 0 && flat.every((l) => onBeat(l) && !(o.chart && l.spacer));
      // Chart without a staff: plain bars are just chord names between the bar lines (no slashes, names lowered)
      // (a rest there is "N.C.": no chord)
      const rest = (l: L) => l.kind === "rest" || l.kind === "mrest";
      const bare = !!mm.staffless && flat.some((l) => l.kind === "note" || rest(l)) &&
        flat.every((l) => l.kind === "space" || rest(l) || (l.kind === "note" && l.slash && (l.spacer || onBeat(l))));
      const low = bare ? ` place="below" vo="${HARM_LOW}" ho="2"` : "";
      for (const c of onsets) if (c.start >= bar.start && c.start < end)
        mm.ctl.push(`<harm xml:id="${id(c.src)}" ${at(c.start)}${low}>${harmText(c.chord, o)}</harm>`);
      if (bare) flat.forEach((l, i) => {
        if (rest(l) && !(i > 0 && rest(flat[i - 1]))) mm.ctl.push(`<harm xml:id="${id(l.src)}" ${at(l.start)}${low}><rend fontweight="bold" fontsize="x-large">N.C.</rend></harm>`);
      });
      // invisible beats: room for the chord names, like the slashes they replace
      const bareBeats = (len: number) => len % beat ? decompose(len).map((d) => `<space dur="${d.base}"${d.dots ? ` dots="${d.dots}"` : ""}/>`).join("")
        : `<note ${beatDur} pname="b" oct="${slashOct}" stem.visible="false" visible="false"/>`.repeat(len / beat);
      const beamable = (l: Item) => l.kind === "note" && durs(l)[0].base >= 8 && durs(l).length === 1;

      const noteXml = (l: L): string => {
        if (plain) return Array.from({ length: l.ticks / beat }, (_, k) =>
          `<note xml:id="${id(l.src)}" ${beatDur} pname="b" oct="${slashOct}" head.shape="slash" stem.visible="false">${
            k === 0 && l.slash ? barLyrics.get(l.start) ?? "" : ""}</note>`).join("");
        const ds = durs(l);
        return ds.map((d, di) => {
          const tieIn = di > 0 || l.tieIn, tieOut = di < ds.length - 1 || l.tieOut;
          const tie = tieIn && tieOut ? "m" : tieIn ? "t" : tieOut ? "i" : "";
          const dur = `dur="${d.base}"${d.dots ? ` dots="${d.dots}"` : ""}`;
          if (l.kind !== "note" || (l.slash && (!rhythm || l.spacer))) {
            if (l.kind === "mrest") return `<mRest xml:id="${id(l.src)}"/>`;
            return l.kind === "space" || l.kind === "note" ? `<space ${dur}/>` : `<rest xml:id="${id(l.src)}" ${dur}/>`;
          }
          const nid = id(l.src);
          const first = di === 0 && l.head;
          const heads = l.pitches.map((p) => {
            const kk = `${p.step}/${p.octave}`;
            const expected = accState.get(kk) ?? key.alters[p.step];
            let acc = "";
            if (l.slash) acc = ' head.shape="slash"';
            else if (tieIn) acc = p.alter ? ` accid.ges="${ACCID_GES[p.alter]}"` : "";
            else if (p.alter !== expected) acc = ` accid="${ACCID[p.alter]}"`;
            else if (p.alter) acc = ` accid.ges="${ACCID_GES[p.alter]}"`;
            if (!l.slash) accState.set(kk, p.alter);
            const label = "CDEFGAB"[p.step] + (p.alter > 0 ? "♯".repeat(p.alter) : "♭".repeat(-p.alter));
            return `pname="${PNAME[p.step]}" oct="${l.slash ? slashOct : p.octave}"${acc}${l.slash ? "" : ` label="${label}"`}`;
          });
          const ev = first ? l.ev : undefined;
          const inner = (ev ? artics(ev) : "") + (first && ev ? (lyr.get(ev) ?? []).filter(Boolean).join("") : "") +
            (di === 0 && l.slash ? barLyrics.get(l.start) ?? "" : "");
          if (ev) controls(ev, nid, mm, pending);
          const t = tie ? ` tie="${tie}"` : "";
          return heads.length === 1
            ? `<note xml:id="${nid}" ${dur} ${heads[0]}${t}>${inner}</note>`
            : `<chord xml:id="${nid}" ${dur}${t}>${heads.map((h) => `<note ${h}/>`).join("")}${inner}</chord>`;
        }).join("");
      };
      const tabXml = (l: L): string => durs(l).map((d) => {
        const dur = `dur="${d.base}"${d.dots ? ` dots="${d.dots}"` : ""}`;
        if (l.kind === "mrest") return "<mRest/>";
        if (l.kind !== "note" || l.slash) return l.kind === "rest" ? `<rest ${dur}/>` : `<space ${dur}/>`;
        const fs = frets(l.pitches, l.strings, open, capo);
        return `<tabGrp xml:id="${id(l.src)}" ${dur}>${l.pitches.map((p, i) => fs[i] ? `<note pname="${PNAME[p.step]}" oct="${p.octave}" tab.course="${fs[i]!.course}" tab.fret="${fs[i]!.fret}"/>` : "").join("")}</tabGrp>`;
      }).join("");

      const layer = (render: (l: L) => string, beams: boolean) => {
        let xml = "", group: L[] = [];
        const flush = () => {
          if (group.length > 1) xml += `<beam>${group.map(render).join("")}</beam>`;
          else if (group.length) xml += render(group[0]);
          group = [];
        };
        for (const it of its) {
          if (it.kind === "tuplet") {
            flush();
            const body = it.items.map(render).join("");
            xml += `<tuplet num="${it.num}" numbase="${it.den}">${beams && it.items.length > 1 && it.items.every(beamable) ? `<beam>${body}</beam>` : body}</tuplet>`;
          } else if (beams && beamable(it) && (!group.length || beatOf(group[0].start) === beatOf(it.start))) group.push(it);
          else {
            flush();
            if (beams && beamable(it)) group.push(it);
            else xml += render(it);
          }
        }
        flush();
        return xml;
      };
      if (S) mm.xml.push(`<staff n="${S}"><layer n="1">${bare ? bareBeats(bar.len) : layer(noteXml, true)}</layer></staff>`);
      if (TAB) mm.xml.push(`<staff n="${TAB}"><layer n="1">${layer(tabXml, false)}</layer></staff>`);
    });
    const last = measures.at(-1);
    if (last && !last.right) last.right = "dbl";
  }
  const last = measures.at(-1);
  if (last && (!last.right || last.right === "dbl")) last.right = "end";

  // bars → <section> with <ending> for voltas
  let body = "", ending: number | undefined;
  measures.forEach((mm, i) => {
    if (mm.ending !== ending) {
      if (ending) body += "</ending>";
      if (mm.ending) body += `<ending n="${mm.ending}">`;
      ending = mm.ending;
    }
    if (mm.sb) body += "<sb/>";
    if (mm.scoreDef) body += mm.scoreDef;
    const attrs = `${mm.left ? ` left="${mm.left}"` : ""}${mm.right ? ` right="${mm.right}"` : ""}${mm.metcon === false ? ' metcon="false"' : ""}`;
    body += `<measure ${mm.staffless ? `xml:id="${STAFFLESS}-${i + 1}" ` : ""}n="${i + 1}"${attrs}>${mm.xml.join("")}${mm.ctl.join("")}</measure>`;
  });
  if (ending) body += "</ending>";

  // a chart without any staff: no (hidden) clef, key or time signature indenting the lines.
  // ponytail: with staff lines too, staffless lines keep the room of the hidden clef and key (Verovio cannot switch them
  // off and on mid-piece without a cautionary clef shortening the line before); the first line has no time signature.
  const staffless = measures.every((mm) => mm.staffless) ? "all" : measures[0]?.staffless;
  const firstClef = clef || CLEFS[o.tab || song.header.tuning ? "treble_8" : "treble"];
  const staffDefs = (S ? `<staffDef n="${S}" lines="5" ${firstClef}${staffless === "all" ? ' clef.visible="false" keysig.visible="false" meter.visible="false"' : staffless ? ' meter.visible="false"' : ""}/>` : "") +
    (TAB ? `<staffDef n="${TAB}" lines="${open.length}" notationtype="tab.guitar">${TAB_LOOK}<tuning>${open.map((mid, i) =>
      `<course n="${i + 1}" pname="${PNAME[pcOf(mid).step]}"${pcOf(mid).alter ? ` accid="${ACCID[pcOf(mid).alter]}"` : ""} oct="${Math.floor(mid / 12) - 1}"/>`).join("")}</tuning></staffDef>` : "");
  const h = song.header;
  // Verovio's page header shows the title and <composer> (on the right): all authors there, each name once
  const credits = [...new Set([h.poet, h.composer, h.arranger].filter(Boolean))].map((s) => esc(s!)).join(" · ");
  const head = `<meiHead><fileDesc><titleStmt><title>${esc(h.title ?? "")}</title>${h.subtitle ? `<title type="subordinate">${esc(h.subtitle)}</title>` : ""}${
    credits ? `<composer>${credits}</composer>` : ""}<respStmt>${
    h.composer ? `<persName role="composer">${esc(h.composer)}</persName>` : ""}${h.poet ? `<persName role="lyricist">${esc(h.poet)}</persName>` : ""}${
    h.arranger ? `<persName role="arranger">${esc(h.arranger)}</persName>` : ""}</respStmt></titleStmt><pubStmt/></fileDesc></meiHead>`;
  return `<?xml version="1.0" encoding="UTF-8"?><mei xmlns="http://www.music-encoding.org/ns/mei" meiversion="5.1">${head}<music><body><mdiv><score>` +
    `<scoreDef ${firstDef || 'meter.count="4" meter.unit="4" keysig="0"'}><staffGrp>${staffDefs}</staffGrp></scoreDef><section>${body}</section></score></mdiv></body></music></mei>`;

  function durs(l: L): Duration[] {
    if (l.kind === "mrest" || l.tup) return [l.dur];
    return !l.split && ticksOf(l.dur) === l.ticks ? [l.dur] : decompose(l.ticks);
  }
  function controls(ev: NoteEvent, nid: string, mm: Measure, open: Record<string, { form?: string; startid: string } | undefined>) {
    if (!S) return;
    const st = `staff="${S}"`;
    for (const mk of ev.markups) mm.ctl.push(`<dir ${st} startid="#${nid}" place="${mk.place}">${esc(mk.text)}</dir>`);
    if (ev.articulations.includes("fermata")) mm.ctl.push(`<fermata ${st} startid="#${nid}"/>`);
    if (open.slur && ev.slurEnd) { mm.ctl.push(`<slur ${st} startid="#${open.slur.startid}" endid="#${nid}"/>`); open.slur = undefined; }
    if (ev.slurStart) open.slur = { startid: nid };
    for (const d of ev.dynamics) {
      if (open.hairpin) { mm.ctl.push(`<hairpin ${st} form="${open.hairpin.form}" startid="#${open.hairpin.startid}" endid="#${nid}"/>`); open.hairpin = undefined; }
      if (d === "<" || d === ">") open.hairpin = { form: d === "<" ? "cres" : "dim", startid: nid };
      else if (d !== "!") mm.ctl.push(`<dynam ${st} startid="#${nid}">${d}</dynam>`);
    }
  }
}

const BARS: Record<string, string> = { "|.": "end", "||": "dbl", ":|.": "rptend", ":..:": "rptboth", ":|.|:": "rptboth", "|": "single", "!": "dashed", ".": "invis" };
const ARTIC: Record<string, string> = { staccato: "stacc", accent: "acc", tenuto: "ten", marcato: "marc", staccatissimo: "stacciss", portato: "ten-stacc" };
const artics = (ev: NoteEvent) => ev.articulations.filter((a) => ARTIC[a]).map((a) => `<artic artic="${ARTIC[a]}"/>`).join("");
const NOTE_GLYPH: Record<number, string> = { 1: "𝅝", 2: "𝅗𝅥", 4: "♩", 8: "♪" };
function tempoXml(a: AttrEvent, at: string): string {
  if (a.kind !== "tempo") return "";
  const mm = a.bpm && a.unit ? ` mm="${a.bpm}" mm.unit="${a.unit.base}"${a.unit.dots ? ` mm.dots="${a.unit.dots}"` : ""}` : "";
  const txt = [a.text, a.bpm && a.unit ? `${NOTE_GLYPH[a.unit.base] ?? ""}${".".repeat(a.unit.dots)} = ${a.bpm}` : ""].filter(Boolean).join(" ");
  return `<tempo ${at}${mm}>${esc(txt)}</tempo>`;
}
const den = (attrs: AttrEvent[], t: number) => {
  const a = attrs.findLast((x) => x.kind === "time" && x.start <= t);
  return a?.kind === "time" ? a.den : 4;
};
const marks = (): Marks => ({ rptStart: new Set(), rptEnd: new Set(), endings: [], attrs: [] });
function timeLen(song: Song): number | undefined {
  const t = song.global.find((e) => e.kind === "time");
  return t?.kind === "time" ? (WHOLE * t.num) / t.den : undefined;
}
function pcOf(m: number) {
  const pc = ((m % 12) + 12) % 12;
  const step = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6][pc];
  return { step, alter: pc - [0, 2, 4, 5, 7, 9, 11][step] };
}
