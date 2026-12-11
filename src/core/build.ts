// Syntax tree → model: variables, \relative, \transpose, timing, \like, \form, spec rules.
import type { ChordSymbol, Diagnostic, Duration, MusicEvent, NoteEvent, Part, Pitch, PitchClass, Song, Src, Syllable } from "./model.ts";
import { WHOLE } from "./model.ts";
import type { Ast, FileAst } from "./parser.ts";
import { absolute, relative, transpose } from "./pitch.ts";
import { chordQuality, parseChordLyrics } from "./chord.ts";

/** \relative without a reference pitch: count from f (F3), so the first note gets the same octave as in absolute notation. */
const F3: Pitch = { step: 3, alter: 0, octave: 3 };

type Ctx = { time: number; rel: Pitch | null; relEv: NoteEvent | null; tr: [Pitch, Pitch][]; scale: number; measure: number; pos: number };
const newCtx = (): Ctx => ({ time: 0, rel: null, relEv: null, tr: [], scale: 1, measure: WHOLE, pos: 0 });

const ticksOf = (d: Duration, scale: number) =>
  (WHOLE / d.base) * (2 - 1 / 2 ** d.dots) * (d.factor ? d.factor[0] / d.factor[1] : 1) * scale;

export function build(text: string, f: FileAst, diags: Diagnostic[]): Song {
  const warn = (src: Src, message: string): void => void diags.push({ severity: "warning", message, ...src });
  const error = (src: Src, message: string): void => void diags.push({ severity: "error", message, ...src });

  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (pos: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  // ---------- variables ----------
  const stack: string[] = [];
  function withRef(ast: Ast & { t: "ref" }, fn: (v: Ast) => void) {
    if (stack.includes(ast.name)) return error(ast.src, `Variable \\${ast.name} refers to itself`);
    const v = f.vars.get(ast.name);
    if (!v) return error(ast.src, `Unknown variable \\${ast.name}`);
    stack.push(ast.name);
    fn(v);
    stack.pop();
  }

  // ---------- music ----------
  const tr = (p: Pitch, ctx: Ctx) => ctx.tr.reduceRight((acc, [a, b]) => transpose(acc, a, b), p);
  const trPc = (p: PitchClass, ctx: Ctx): PitchClass => {
    const r = tr({ ...p, octave: 4 }, ctx);
    return { step: r.step, alter: r.alter };
  };
  function advance(ctx: Ctx, ticks: number) {
    ctx.time += ticks;
    ctx.pos = (ctx.pos + ticks) % ctx.measure;
    if (ctx.pos < 1e-6 || ctx.measure - ctx.pos < 1e-6) ctx.pos = 0;
  }

  function music(ast: Ast, ctx: Ctx, out: MusicEvent[]): void {
    switch (ast.t) {
      case "seq":
        for (const it of ast.items) music(it, ctx, out);
        return;
      case "sim": {
        const [first, ...rest] = ast.items;
        if (rest.length) warn(ast.src, "Multiple simultaneous voices are not supported in v0.1; using the first one");
        if (first) music(first, ctx, out);
        return;
      }
      case "mode":
      case "context":
        music(ast.body, ctx, out);
        return;
      case "lyricsto":
      case "addlyrics":
        return;
      case "ref":
        withRef(ast, (v) => music(v, ctx, out));
        return;
      case "relative": {
        const saved = ctx.rel, savedEv = ctx.relEv;
        ctx.rel = ast.ref ? absolute(ast.ref) : F3;
        ctx.relEv = null;
        music(ast.body, ctx, out);
        ctx.rel = saved;
        ctx.relEv = savedEv;
        return;
      }
      case "transpose":
        ctx.tr.push([absolute(ast.from), absolute(ast.to)]);
        music(ast.body, ctx, out);
        ctx.tr.pop();
        return;
      case "note": {
        if (!ast.pitches.length) return error(ast.src, "Empty chord <>");
        let prev = ctx.rel;
        const ref = ctx.rel;
        const pitches: Pitch[] = [];
        for (const np of ast.pitches) {
          const p = prev ? relative(prev, np) : absolute(np);
          pitches.push(p);
          prev = p;
        }
        if (ctx.rel) ctx.rel = pitches[0]; // after a chord, the next note is relative to its first note
        const ticks = ticksOf(ast.dur, ctx.scale);
        const ev: NoteEvent = {
          kind: "note", start: ctx.time, ticks, duration: ast.dur, src: ast.src,
          pitches: pitches.map((p) => tr(p, ctx)),
          strings: ast.pitches.map((p) => p.string ?? null),
          ...ast.post,
        };
        if (ref) {
          ev.rel = ref;
          if (ctx.relEv) ctx.relEv.relNext = ast.src;
          ctx.relEv = ev;
        }
        if (ctx.tr.length) ev.transposed = true;
        out.push(ev);
        advance(ctx, ticks);
        return;
      }
      case "rest": {
        const ticks = ticksOf(ast.dur, ctx.scale);
        out.push({ kind: "rest", variant: ast.variant, start: ctx.time, ticks, duration: ast.dur, markups: ast.post.markups, src: ast.src });
        advance(ctx, ticks);
        return;
      }
      case "chord": {
        const quality = chordQuality(ast.mods);
        if (quality === undefined) warn(ast.src, `Unsupported chord modifier ':${ast.mods}'`);
        const chord: ChordSymbol = { root: trPc(ast.root, ctx), quality: quality ?? ast.mods };
        if (ast.bass) chord.bass = trPc(ast.bass, ctx);
        const ticks = ticksOf(ast.dur, ctx.scale);
        out.push({ kind: "chord", start: ctx.time, ticks, duration: ast.dur, chord, tie: ast.post.tie, markups: ast.post.markups, src: ast.src });
        advance(ctx, ticks);
        return;
      }
      case "barcheck":
        if (ctx.pos !== 0) warn(ast.src, "Bar check failed: not on a bar line");
        return;
      case "attr": {
        const a = ast.attr;
        if (a.kind === "time") {
          ctx.measure = (WHOLE * a.num) / a.den;
          ctx.pos = 0;
        }
        if (a.kind === "partial") ctx.pos = ctx.measure - ticksOf(a.duration, 1);
        out.push(a.kind === "key" ? { ...a, tonic: trPc(a.tonic, ctx), start: ctx.time, src: ast.src } : { ...a, start: ctx.time, src: ast.src });
        return;
      }
      case "repeat": {
        let body = ast.body;
        let alts = ast.alts;
        const last = body.t === "seq" ? body.items.at(-1) : undefined;
        if (!alts.length && body.t === "seq" && last?.t === "alternative") {
          // LilyPond 2.24: \alternative as the last element of the repeated music
          alts = last.items;
          body = { ...body, items: body.items.slice(0, -1) };
        }
        if (ast.kind !== "volta") warn(ast.src, `\\repeat ${ast.kind} is treated as volta`);
        const start = ctx.time;
        const inner: MusicEvent[] = [];
        music(body, ctx, inner);
        const alternatives = alts.map((a) => {
          const o: MusicEvent[] = [];
          music(a, ctx, o);
          return o;
        });
        out.push({ kind: "repeat", times: ast.times, start, ticks: ctx.time - start, body: inner, alternatives, src: ast.src });
        return;
      }
      case "alternative":
        return warn(ast.src, "\\alternative outside \\repeat");
      case "tuplet": {
        const start = ctx.time;
        const saved = ctx.scale;
        ctx.scale = (saved * ast.den) / ast.num;
        const inner: MusicEvent[] = [];
        music(ast.body, ctx, inner);
        ctx.scale = saved;
        out.push({ kind: "tuplet", num: ast.num, den: ast.den, start, ticks: ctx.time - start, body: inner, src: ast.src });
        return;
      }
      case "syl":
      case "hyphen":
      case "extender":
        return error(ast.src, "Lyrics outside \\lyrics");
    }
  }

  function lyrics(ast: Ast, out: Syllable[]): void {
    switch (ast.t) {
      case "seq":
        for (const it of ast.items) lyrics(it, out);
        return;
      case "mode":
      case "context":
      case "lyricsto":
      case "addlyrics":
        lyrics(ast.body, out);
        return;
      case "ref":
        withRef(ast, (v) => lyrics(v, out));
        return;
      case "syl": {
        const last = out.at(-1);
        const newLine = !!last && lineOf(last.src.to) !== lineOf(ast.src.from);
        out.push({ text: ast.text, skip: ast.skip, hyphen: false, extender: false, newLine, src: ast.src });
        return;
      }
      case "hyphen":
      case "extender": {
        const last = out.at(-1);
        if (!last) return warn(ast.src, `${ast.t === "hyphen" ? "--" : "__"} before the first syllable`);
        if (ast.t === "hyphen") last.hyphen = true;
        else last.extender = true;
        return;
      }
      case "barcheck":
        return;
      default:
        return warn(ast.src, "Only syllables are allowed in lyrics");
    }
  }

  const globalAst = f.vars.get("global");
  /** meterFrom: events to take the time signature and pickup from (chords share them with the melody). */
  function block(ast: Ast, withGlobal: boolean, meterFrom?: MusicEvent[] | null): MusicEvent[] {
    const ctx = newCtx();
    const time = meterFrom?.find((e) => e.kind === "time");
    if (time?.kind === "time") ctx.measure = (WHOLE * time.num) / time.den;
    const partial = meterFrom?.find((e) => e.kind === "partial" && e.start === 0);
    if (partial?.kind === "partial") ctx.pos = ctx.measure - ticksOf(partial.duration, 1);
    const out: MusicEvent[] = [];
    if (withGlobal && globalAst) music(globalAst, ctx, out);
    music(ast, ctx, out);
    return out;
  }
  function verse(ast: Ast): Syllable[] {
    const v: Syllable[] = [];
    lyrics(ast, v);
    return v;
  }

  // ---------- song-style parts ----------
  const parts: Part[] = [];
  const own = new Map<Part, Set<string>>();
  const likeSrc = new Map<Part, Src>();
  for (const pa of f.parts) {
    const part: Part = { name: pa.name, src: pa.src, chords: null, melody: null, verses: [], chordLyrics: null };
    if (pa.like) {
      part.like = pa.like.name;
      likeSrc.set(part, pa.like.src);
    }
    const given = new Set<string>();
    let chordsAst: Ast | null = null;
    for (const b of pa.blocks) {
      if (given.has(b.kind) && b.kind !== "lyrics") warn(b.src, `Repeated \\${b.kind} block; the last one wins`);
      given.add(b.kind);
      if (b.kind === "chordlyrics") part.chordLyrics = parseChordLyrics(b.raw.text, b.raw.src.from, diags);
      else if (b.kind === "lyrics") part.verses.push(verse(b.ast));
      else if (b.kind === "melody") part.melody = block(b.ast, true);
      else chordsAst = b.ast;
    }
    if (chordsAst) part.chords = block(chordsAst, true, part.melody);
    if (parts.some((p) => p.name === part.name)) error(pa.nameSrc, `Part "${part.name}" is defined twice`);
    parts.push(part);
    own.set(part, given);
  }

  // ---------- classic style (\score, top-level music) ----------
  if (f.classic.length) {
    const part: Part = {
      name: "", src: { from: f.classic[0].src.from, to: f.classic.at(-1)!.src.to },
      chords: null, melody: null, verses: [], chordLyrics: null,
    };
    let melodyAst: Ast | null = null;
    let chordsAst: Ast | null = null;
    const addMelody = (ast: Ast) => {
      if (melodyAst) warn(ast.src, "More than one melody; v0.1 supports one");
      else melodyAst = ast;
    };
    const hasContexts = (a: Ast): boolean => a.t === "context" || a.t === "lyricsto" || (a.t === "sim" && a.items.some(hasContexts));
    const classify = (ast: Ast): void => {
      switch (ast.t) {
        case "ref":
          return withRef(ast, classify);
        case "sim":
          return ast.items.forEach(classify);
        case "context":
          if (ast.ctx === "ChordNames") return void (chordsAst = ast.body);
          if (ast.ctx === "Lyrics") return void part.verses.push(verse(ast.body));
          if (ast.ctx === "TabStaff" || ast.ctx === "FretBoards") return warn(ast.src, `${ast.ctx} is ignored: tablature is generated from the melody`);
          return hasContexts(ast.body) ? classify(ast.body) : addMelody(ast.body);
        case "lyricsto":
        case "addlyrics":
          return void part.verses.push(verse(ast));
        case "mode":
          if (ast.mode === "chords") return void (chordsAst = ast);
          if (ast.mode === "lyrics") return void part.verses.push(verse(ast));
          return addMelody(ast);
        default:
          return addMelody(ast);
      }
    };
    f.classic.forEach(classify);
    if (melodyAst) part.melody = block(melodyAst, false);
    if (chordsAst) part.chords = block(chordsAst, false, part.melody);
    if (parts.length) warn(part.src, "The file mixes classic style (\\score) with \\part sections");
    parts.unshift(part);
    own.set(part, new Set());
  }

  // ---------- \like ----------
  const byName = new Map(parts.map((p) => [p.name, p]));
  const resolved = new Set<Part>();
  function resolveLike(p: Part, chain: string[]) {
    if (!p.like || resolved.has(p)) return;
    const src = likeSrc.get(p)!;
    const base = byName.get(p.like);
    if (chain.includes(p.name) || !base) {
      resolved.add(p);
      if (base) return error(src, `Cyclic \\like: ${[...chain, p.name].join(" → ")}`);
      return error(src, `Unknown part "${p.like}" in \\like`);
    }
    resolveLike(base, [...chain, p.name]);
    resolved.add(p);
    const given = own.get(p)!;
    if (!given.has("chords")) p.chords = base.chords;
    if (!given.has("melody")) p.melody = base.melody;
    if (!given.has("lyrics")) p.verses = base.verses;
    if (!given.has("chordlyrics")) p.chordLyrics = base.chordLyrics;
  }
  parts.forEach((p) => resolveLike(p, []));

  // ---------- alignment rules from the spec ----------
  for (const p of parts) {
    if (p.verses.length && !p.melody) error(p.verses[0][0]?.src ?? p.src, "\\lyrics requires \\melody; without a melody use \\chordlyrics");
    if (p.chordLyrics && p.chords) {
      const a = dedupe(chordKeys(p.chords));
      const b = dedupe(p.chordLyrics.flatMap((l) => l.segments.flatMap((s) => (s.chord ? [key(s.chord)] : []))));
      if (a.join() !== b.join()) warn(p.chordLyrics[0]?.src ?? p.src, "Chords in \\chordlyrics differ from \\chords (root or bass)");
    }
  }

  // ---------- \form ----------
  const form = f.form
    ? f.form.names.flatMap((n) => {
        if (byName.has(n.name)) return [{ part: n.name, src: n.src }];
        error(n.src, `Unknown part "${n.name}" in \\form`);
        return [];
      })
    : parts.map((p) => ({ part: p.name, src: p.src }));

  if (f.version === undefined && (parts.length || Object.keys(f.header).length)) warn({ from: 0, to: 0 }, 'Missing \\version, e.g. \\version "2.24.0"');

  return { version: f.version, language: f.lang, header: f.header, global: globalAst ? block(globalAst, false) : [], parts, form };
}

const key = (c: ChordSymbol) => `${c.root.step}${c.root.alter}/${c.bass ? `${c.bass.step}${c.bass.alter}` : ""}`;
const dedupe = (a: string[]) => a.filter((k, i) => k !== a[i - 1]);
function chordKeys(events: MusicEvent[], out: string[] = []): string[] {
  for (const e of events) {
    if (e.kind === "chord") out.push(key(e.chord));
    else if (e.kind === "repeat") [e.body, ...e.alternatives].forEach((b) => chordKeys(b, out));
    else if (e.kind === "tuplet") chordKeys(e.body, out);
  }
  return out;
}
