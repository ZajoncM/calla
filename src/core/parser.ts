// Parser: text → syntax tree with positions. Does not resolve variables, \relative or \like (build.ts does).
// Never throws: errors go to diags and parsing continues.
import type { AttrData, Diagnostic, Duration, Markup, PitchClass, Src } from "./model.ts";
import { LANGUAGES, parsePitchName } from "./pitch.ts";

export type Mode = "notes" | "chords" | "lyrics";
export type NotePitch = PitchClass & { marks: number; string?: number };
export type Post = {
  tie: boolean; slurStart: boolean; slurEnd: boolean; beamStart: boolean; beamEnd: boolean;
  articulations: string[]; dynamics: string[]; markups: Markup[];
};
export type Ast = { src: Src } & (
  | { t: "seq"; items: Ast[] }
  | { t: "sim"; items: Ast[] }
  | { t: "note"; pitches: NotePitch[]; dur: Duration; post: Post }
  | { t: "rest"; variant: "rest" | "measure" | "spacer"; dur: Duration; post: Post }
  | { t: "chord"; root: PitchClass; mods: string; bass?: PitchClass; dur: Duration; post: Post }
  | { t: "syl"; text: string; skip: boolean }
  | { t: "hyphen" }
  | { t: "extender" }
  | { t: "barcheck" }
  | { t: "attr"; attr: AttrData }
  | { t: "relative"; ref?: NotePitch; body: Ast }
  | { t: "transpose"; from: NotePitch; to: NotePitch; body: Ast }
  | { t: "mode"; mode: Mode; body: Ast }
  | { t: "context"; ctx: string; name?: string; body: Ast }
  | { t: "lyricsto"; voice: string; body: Ast }
  | { t: "addlyrics"; body: Ast }
  | { t: "repeat"; kind: string; times: number; body: Ast; alts: Ast[] }
  | { t: "alternative"; items: Ast[] }
  | { t: "tuplet"; num: number; den: number; body: Ast }
  | { t: "ref"; name: string }
);
export type PartBlock =
  | { kind: "chords" | "melody" | "lyrics"; ast: Ast; src: Src }
  | { kind: "chordlyrics"; raw: { text: string; src: Src }; src: Src };
export type PartAst = { name: string; nameSrc: Src; like?: { name: string; src: Src }; blocks: PartBlock[]; src: Src };
export type FileAst = {
  version?: string;
  header: Record<string, string>;
  vars: Map<string, Ast>;
  parts: PartAst[];
  form?: { names: { name: string; src: Src }[]; src: Src };
  /** classic-style music: \score contents and top-level music */
  classic: Ast[];
  diags: Diagnostic[];
  /** note-name language in effect at the end of the file (\language) */
  lang: string;
};

const CMD = /\\([A-Za-z]+(?:[-_][A-Za-z]+)*|[0-9]+|[\\<>!()[\]])/y;
const PITCH_WORD = /[A-Za-z]+(?:-(?:sharp|flat)+)?/y;
const BASES = new Set([1, 2, 4, 8, 16, 32, 64, 128]);
const DYNAMICS = new Set(["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sf", "sfz", "fp", "rfz", "<", ">", "!"]);
const ARTIC_CMDS = new Set(["fermata", "accent", "staccato", "staccatissimo", "tenuto", "marcato", "portato",
  "trill", "prall", "mordent", "turn", "upbow", "downbow", "open", "stopped", "espressivo"]);
const ARTIC_SHORT = new Map([[".", "staccato"], [">", "accent"], ["-", "tenuto"], ["^", "marcato"],
  ["+", "stopped"], ["!", "staccatissimo"], ["_", "portato"]]);
const KEY_MODES = ["major", "minor", "ionian", "dorian", "phrygian", "lydian", "mixolydian", "aeolian", "locrian"];
/** Commands with no effect on the model (appearance is up to the renderer). */
const IGNORED = new Set(["easyHeadsOn", "easyHeadsOff", "autoBeamOn", "autoBeamOff", "noBreak", "pageBreak", "default"]);
const SETTINGS = new Set(["override", "set", "unset", "revert", "tweak"]);
const PART_BLOCKS = new Set(["chords", "melody", "lyrics", "chordlyrics"]);

export function parseAst(text: string): FileAst {
  const p = new Parser(text);
  p.top();
  return { version: p.version, header: p.header, vars: p.vars, parts: p.parts, form: p.form, classic: p.classic, diags: p.diags, lang: p.lang };
}

class Parser {
  s: string;
  i = 0;
  diags: Diagnostic[] = [];
  lang = "nederlands";
  /** default duration carried between notes (as in LilyPond) */
  dur: Duration = { base: 4, dots: 0 };
  version?: string;
  header: Record<string, string> = {};
  vars = new Map<string, Ast>();
  parts: PartAst[] = [];
  form?: FileAst["form"];
  classic: Ast[] = [];

  constructor(text: string) {
    this.s = text;
  }

  // ---------- helpers ----------
  src(from: number): Src {
    return { from, to: this.i };
  }
  error(from: number, to: number, message: string) {
    this.diags.push({ severity: "error", message, from, to: Math.max(to, from) });
  }
  warn(from: number, to: number, message: string) {
    this.diags.push({ severity: "warning", message, from, to: Math.max(to, from) });
  }
  get eof() {
    return this.i >= this.s.length;
  }
  ch(o = 0) {
    return this.s[this.i + o] ?? "";
  }
  at(t: string) {
    return this.s.startsWith(t, this.i);
  }
  re(r: RegExp): string | null {
    r.lastIndex = this.i;
    const m = r.exec(this.s);
    if (!m) return null;
    this.i += m[0].length;
    return m[0];
  }
  ws() {
    for (;;) {
      const c = this.ch();
      if (c === " " || c === "\t" || c === "\n" || c === "\r") this.i++;
      else if (this.at("%{")) {
        const e = this.s.indexOf("%}", this.i + 2);
        if (e < 0) {
          this.error(this.i, this.i + 2, "Unclosed comment %{");
          this.i = this.s.length;
        } else this.i = e + 2;
      } else if (c === "%") {
        const e = this.s.indexOf("\n", this.i);
        this.i = e < 0 ? this.s.length : e;
      } else return;
    }
  }
  peekCmd(): { name: string; end: number } | null {
    CMD.lastIndex = this.i;
    const m = CMD.exec(this.s);
    return m ? { name: m[1], end: this.i + m[0].length } : null;
  }
  string(): string {
    const from = this.i;
    this.i++;
    let out = "";
    while (!this.eof && this.ch() !== '"') {
      if (this.ch() === "\\") {
        this.i++;
        out += this.ch() === "n" ? "\n" : this.ch();
        this.i++;
      } else out += this.s[this.i++];
    }
    if (this.eof) this.error(from, from + 1, "Unclosed quote");
    else this.i++;
    return out;
  }
  name(): string | null {
    return this.ch() === '"' ? this.string() : this.re(/[A-Za-z][A-Za-z0-9_-]*/y);
  }
  open(what: string): boolean {
    this.ws();
    if (this.ch() === "{") return true;
    this.error(this.i, this.i + 1, `Expected '{' after ${what}`);
    return false;
  }

  // ---------- file level ----------
  top() {
    for (;;) {
      this.ws();
      if (this.eof) return;
      const from = this.i;
      const c = this.ch();
      if (c === "\\") {
        if (!this.topCommand()) this.classicMusic(from);
      } else if (/[A-Za-z]/.test(c)) this.assignment();
      else if (c === "{" || this.at("<<")) this.classicMusic(from);
      else if (c === "#" || c === "$") this.scheme();
      else {
        this.error(from, from + 1, `Nieoczekiwany znak '${c}'`);
        this.i++;
      }
    }
  }

  classicMusic(from: number) {
    const m = this.music("notes");
    if (m) this.classic.push(m);
    if (this.i === from) {
      this.error(from, from + 1, `Unexpected character '${this.ch()}'`);
      this.i++;
    }
  }

  topCommand(): boolean {
    const c = this.peekCmd();
    if (!c) return false;
    const from = this.i;
    const take = () => (this.i = c.end);
    switch (c.name) {
      case "version":
        take();
        this.ws();
        if (this.ch() === '"') this.version = this.string();
        else this.error(from, this.i, "Expected a quoted version");
        return true;
      case "language": {
        take();
        this.ws();
        const lf = this.i;
        const lang = this.ch() === '"' ? this.string() : "";
        if (LANGUAGES.includes(lang)) this.lang = lang;
        else this.warn(lf, this.i, `Unsupported note language "${lang}"; supported: ${LANGUAGES.join(", ")}`);
        return true;
      }
      case "header":
        take();
        this.headerBlock();
        return true;
      case "part":
        take();
        this.part(from);
        return true;
      case "form":
        take();
        this.formBlock(from);
        return true;
      case "score":
        take();
        this.score();
        return true;
      case "layout":
      case "paper":
      case "midi":
        take();
        this.skipBlock();
        return true;
      case "include":
        take();
        this.ws();
        if (this.ch() === '"') this.string();
        this.warn(from, this.i, "\\include is not supported");
        return true;
      default:
        return false;
    }
  }

  assignment() {
    const from = this.i;
    const name = this.re(/[A-Za-z][A-Za-z_]*(?:-[A-Za-z]+)*/y)!;
    this.ws();
    if (this.ch() !== "=") {
      this.error(from, this.i, `Expected '=' after '${name}'`);
      return;
    }
    this.i++;
    this.ws();
    const c = this.ch();
    if (c === '"') return void this.string(); // string variables are not needed in the model
    if (/[0-9]/.test(c)) return void this.re(/[0-9.]+/y);
    if (c === "#" || c === "$") return this.scheme();
    const v = this.music("notes");
    if (v) this.vars.set(name, v);
    else this.error(from, this.i, `Missing value for variable '${name}'`);
  }

  headerBlock() {
    if (!this.open("\\header")) return;
    const open = this.i++;
    for (;;) {
      this.ws();
      if (this.eof) return this.error(open, open + 1, "Unclosed bracket {");
      if (this.ch() === "}") return void this.i++;
      const kf = this.i;
      const key = this.re(/[A-Za-z][A-Za-z0-9_-]*/y);
      if (!key) {
        this.error(kf, kf + 1, `Nieoczekiwany znak '${this.ch()}' w \\header`);
        this.i++;
        continue;
      }
      this.ws();
      if (this.ch() !== "=") {
        this.error(kf, this.i, `Expected '=' after '${key}'`);
        continue;
      }
      this.i++;
      this.ws();
      const vf = this.i;
      const c = this.ch();
      if (c === '"') this.header[key] = this.string();
      else if (c === "#" || c === "$") this.scheme();
      else if (c === "\\") {
        this.skipMarkup();
        this.warn(vf, this.i, `Value of field '${key}' is not a string; skipped`);
      } else this.header[key] = this.re(/[^\s{}]+/y) ?? "";
    }
  }

  part(from: number) {
    this.ws();
    const nf = this.i;
    const name = this.name();
    if (name === null) return this.error(from, this.i, "Expected a part name after \\part");
    const nameSrc = this.src(nf);
    this.ws();
    let like: PartAst["like"];
    const c = this.peekCmd();
    if (c?.name === "like") {
      const lf = this.i;
      this.i = c.end;
      this.ws();
      const ln = this.name();
      if (ln === null) this.error(lf, this.i, "Expected a part name after \\like");
      else like = { name: ln, src: this.src(lf) };
    }
    if (!this.open("the part name")) return;
    const open = this.i++;
    const blocks: PartBlock[] = [];
    for (;;) {
      this.ws();
      if (this.eof) {
        this.error(open, open + 1, "Unclosed bracket {");
        break;
      }
      if (this.ch() === "}") {
        this.i++;
        break;
      }
      const f = this.i;
      const k = this.peekCmd();
      if (!k || !PART_BLOCKS.has(k.name)) {
        this.music("notes");
        if (this.i === f) this.i++;
        this.error(f, this.i, "Only \\chords, \\melody, \\lyrics and \\chordlyrics are allowed in \\part");
        continue;
      }
      this.i = k.end;
      if (k.name === "chordlyrics") {
        const raw = this.rawBlock();
        if (raw) blocks.push({ kind: "chordlyrics", raw, src: this.src(f) });
        continue;
      }
      const kind = k.name as "chords" | "melody" | "lyrics";
      const ast = this.music(kind === "chords" ? "chords" : kind === "lyrics" ? "lyrics" : "notes");
      if (ast) blocks.push({ kind, ast, src: this.src(f) });
      else this.error(f, this.i, `Missing content after \\${k.name}`);
    }
    this.parts.push({ name, nameSrc, like, blocks, src: this.src(from) });
  }

  /** \chordlyrics { … } contents, not tokenized: ChordPro-style text, not LilyPond. */
  rawBlock(): { text: string; src: Src } | null {
    if (!this.open("\\chordlyrics")) return null;
    const open = this.i;
    const close = this.s.indexOf("}", open);
    const end = close < 0 ? this.s.length : close;
    if (close < 0) this.error(open, open + 1, "Unclosed bracket {");
    this.i = close < 0 ? end : close + 1;
    return { text: this.s.slice(open + 1, end), src: { from: open + 1, to: end } };
  }

  formBlock(from: number) {
    if (!this.open("\\form")) return;
    const open = this.i++;
    const names: { name: string; src: Src }[] = [];
    for (;;) {
      this.ws();
      if (this.eof) {
        this.error(open, open + 1, "Unclosed bracket {");
        break;
      }
      if (this.ch() === "}") {
        this.i++;
        break;
      }
      const f = this.i;
      const n = this.name();
      if (n === null) {
        this.error(f, f + 1, `Nieoczekiwany znak '${this.ch()}' w \\form`);
        this.i++;
      } else names.push({ name: n, src: this.src(f) });
    }
    this.form = { names, src: this.src(from) };
  }

  score() {
    if (!this.open("\\score")) return;
    const open = this.i++;
    for (;;) {
      this.ws();
      if (this.eof) return this.error(open, open + 1, "Unclosed bracket {");
      if (this.ch() === "}") return void this.i++;
      const c = this.peekCmd();
      if (c && ["layout", "midi", "header", "paper"].includes(c.name)) {
        this.i = c.end;
        this.skipBlock();
        continue;
      }
      this.classicMusic(this.i);
    }
  }

  // ---------- music ----------
  music(mode: Mode): Ast | null {
    this.ws();
    const from = this.i;
    const c = this.ch();
    if (c === "{") return this.seq(mode);
    if (this.at("<<")) return this.sim(mode);
    if (c === "\\") return this.command(mode);
    if (c === "#" || c === "$") {
      this.scheme();
      return null;
    }
    if (mode === "lyrics") return this.syllable();
    if (c === "|") {
      this.i++;
      return { t: "barcheck", src: this.src(from) };
    }
    return mode === "notes" ? this.noteItem() : this.chordItem();
  }

  seq(mode: Mode): Ast {
    const from = this.i++;
    return { t: "seq", items: this.items(mode, "}", from), src: this.src(from) };
  }

  sim(mode: Mode): Ast {
    const from = this.i;
    this.i += 2;
    return { t: "sim", items: this.items(mode, ">>", from), src: this.src(from) };
  }

  items(mode: Mode, close: string, open: number): Ast[] {
    const items: Ast[] = [];
    for (;;) {
      this.ws();
      if (this.eof) {
        this.error(open, open + 1, `Unclosed bracket ${close === "}" ? "{" : "<<"}`);
        return items;
      }
      if (this.at(close)) {
        this.i += close.length;
        return items;
      }
      if (this.at("\\\\")) {
        this.warn(this.i, this.i + 2, "Multiple voices (\\\\) are not supported in v0.1");
        this.i += 2;
        continue;
      }
      const before = this.i;
      const it = this.music(mode);
      if (it) items.push(it);
      if (this.i === before) {
        this.error(before, before + 1, `Unexpected character '${this.ch()}'`);
        this.i++;
      }
    }
  }

  body(mode: Mode, from: number, cmd: string): Ast | null {
    const b = this.music(mode);
    if (!b) this.error(from, this.i, `Missing music after \\${cmd}`);
    return b;
  }

  command(mode: Mode): Ast | null {
    const from = this.i;
    const c = this.peekCmd();
    if (!c) {
      this.error(from, from + 1, "Unexpected character '\\'");
      this.i++;
      return null;
    }
    this.i = c.end;
    const n = c.name;
    const attr = (a: AttrData): Ast => ({ t: "attr", attr: a, src: this.src(from) });
    switch (n) {
      case "relative": {
        this.ws();
        const ref = /[a-z]/.test(this.ch()) ? this.pitch() : null;
        const body = this.body(mode, from, n);
        return body && { t: "relative", ref: ref ?? undefined, body, src: this.src(from) };
      }
      case "transpose": {
        this.ws();
        const a = this.pitch();
        this.ws();
        const b = this.pitch();
        const body = this.body(mode, from, n);
        return a && b && body && { t: "transpose", from: a, to: b, body, src: this.src(from) };
      }
      case "chordmode":
      case "lyricmode": {
        const m = n === "chordmode" ? "chords" : "lyrics";
        const body = this.body(m, from, n);
        return body && { t: "mode", mode: m, body, src: this.src(from) };
      }
      case "chords":
      case "lyrics": {
        const body = this.body(n === "chords" ? "chords" : "lyrics", from, n);
        return body && { t: "context", ctx: n === "chords" ? "ChordNames" : "Lyrics", body, src: this.src(from) };
      }
      case "addlyrics": {
        const body = this.body("lyrics", from, n);
        return body && { t: "addlyrics", body, src: this.src(from) };
      }
      case "lyricsto": {
        this.ws();
        const voice = this.name() ?? "";
        const body = this.body("lyrics", from, n);
        return body && { t: "lyricsto", voice, body, src: this.src(from) };
      }
      case "new":
      case "context": {
        this.ws();
        const ctx = this.re(/[A-Za-z]+/y) ?? "";
        this.ws();
        let name: string | undefined;
        if (this.ch() === "=") {
          this.i++;
          this.ws();
          name = this.name() ?? undefined;
          this.ws();
        }
        const w = this.peekCmd();
        if (w?.name === "with") {
          const wf = this.i;
          this.i = w.end;
          this.skipBlock();
          this.warn(wf, this.i, "\\with is not supported");
        }
        const body = this.body(ctx === "Lyrics" ? "lyrics" : mode, from, n);
        return body && { t: "context", ctx, name, body, src: this.src(from) };
      }
      case "repeat": {
        this.ws();
        const kind = this.re(/[a-z]+/y) ?? "volta";
        this.ws();
        const times = Number(this.re(/[0-9]+/y) ?? "2");
        const body = this.body(mode, from, n);
        if (!body) return null;
        const save = this.i;
        this.ws();
        const a = this.peekCmd();
        let alts: Ast[] = [];
        if (a?.name === "alternative") {
          this.i = a.end;
          alts = this.alternatives(mode);
        } else this.i = save;
        return { t: "repeat", kind, times, body, alts, src: this.src(from) };
      }
      case "alternative":
        return { t: "alternative", items: this.alternatives(mode), src: this.src(from) };
      case "tuplet":
      case "times": {
        this.ws();
        const fr = this.re(/[0-9]+\/[0-9]+/y);
        if (!fr) {
          this.error(from, this.i, `Expected a fraction after \\${n}, e.g. 3/2`);
          return null;
        }
        const [a, b] = fr.split("/").map(Number);
        this.ws();
        if (n === "tuplet") this.re(/[0-9]+\.*/y); // group length: irrelevant for the model
        const body = this.body(mode, from, n);
        // \times 2/3 is the same as \tuplet 3/2
        return body && { t: "tuplet", num: n === "tuplet" ? a : b, den: n === "tuplet" ? b : a, body, src: this.src(from) };
      }
      case "key": {
        this.ws();
        const pf = this.i;
        const w = this.re(PITCH_WORD);
        const tonic = w ? parsePitchName(w, this.lang) : null;
        if (!tonic) {
          this.error(pf, Math.max(this.i, pf + 1), "Expected a key after \\key, e.g. \\key g \\major");
          return null;
        }
        this.ws();
        const m = this.peekCmd();
        if (m && KEY_MODES.includes(m.name)) {
          this.i = m.end;
          return attr({ kind: "key", tonic, mode: m.name });
        }
        this.error(from, this.i, "Expected \\major or \\minor after the key");
        return attr({ kind: "key", tonic, mode: "major" });
      }
      case "time": {
        this.ws();
        this.re(/[0-9,]+\s+(?=[0-9]+\/)/y); // beam grouping, e.g. \time 2,2 4/4
        const fr = this.re(/[0-9]+\/[0-9]+/y);
        if (!fr) {
          this.error(from, this.i, "Expected a time signature after \\time, e.g. 4/4");
          return null;
        }
        const [num, den] = fr.split("/").map(Number);
        return attr({ kind: "time", num, den });
      }
      case "clef": {
        this.ws();
        const clef = this.ch() === '"' ? this.string() : this.re(/[A-Za-z_^0-9]+/y);
        if (!clef) {
          this.error(from, this.i, "Expected a clef name after \\clef");
          return null;
        }
        return attr({ kind: "clef", clef });
      }
      case "tempo": {
        this.ws();
        let text: string | undefined;
        if (this.ch() === '"') {
          text = this.string();
          this.ws();
        }
        let unit: Duration | undefined;
        let bpm: number | undefined;
        if (/[0-9]/.test(this.ch())) {
          unit = this.duration(false) ?? undefined;
          this.ws();
          if (this.ch() === "=") {
            this.i++;
            this.ws();
            bpm = Number(this.re(/[0-9]+/y) ?? NaN);
            this.re(/\s*-\s*[0-9]+/y); // tempo range: take the lower value
          }
          if (bpm === undefined || Number.isNaN(bpm)) this.error(from, this.i, "Expected a tempo, e.g. \\tempo 4 = 120");
        }
        return attr({ kind: "tempo", text, unit, bpm });
      }
      case "partial": {
        this.ws();
        const d = this.duration(false);
        if (!d) {
          this.error(from, this.i, "Expected a duration after \\partial");
          return null;
        }
        return attr({ kind: "partial", duration: d });
      }
      case "bar": {
        this.ws();
        if (this.ch() !== '"') {
          this.error(from, this.i, 'Expected a bar type, e.g. \\bar "|."');
          return null;
        }
        return attr({ kind: "bar", style: this.string() });
      }
      case "break":
        return attr({ kind: "break" });
      case "mark": {
        this.ws();
        if (this.ch() === '"') return attr({ kind: "mark", text: this.string() });
        const m = this.peekCmd();
        if (m?.name === "default") {
          this.i = m.end;
          return attr({ kind: "mark", text: "" });
        }
        if (m?.name === "markup") {
          this.i = m.end;
          this.skipMarkup();
          this.warn(from, this.i, "\\markup is not supported");
          return null;
        }
        this.error(from, this.i, 'Expected text after \\mark, e.g. \\mark "A"');
        return null;
      }
      case "markup":
        this.skipMarkup();
        this.warn(from, this.i, "\\markup is not supported");
        return null;
      case "grace":
      case "acciaccatura":
      case "appoggiatura":
      case "slashedGrace":
        this.music(mode);
        this.warn(from, this.i, `Grace notes (\\${n}) are not supported`);
        return null;
      case "once":
        return null; // the next command (e.g. \override) reports its own warning
      case "with":
        this.skipBlock();
        this.warn(from, this.i, "\\with is not supported");
        return null;
      default:
        if (SETTINGS.has(n)) {
          this.skipSetting(n);
          this.warn(from, this.i, `\\${n} is not supported`);
          return null;
        }
        if (this.vars.has(n)) return { t: "ref", name: n, src: this.src(from) };
        if (!IGNORED.has(n)) this.warn(from, this.i, `Unsupported command or unknown variable \\${n}`);
        return null;
    }
  }

  alternatives(mode: Mode): Ast[] {
    if (!this.open("\\alternative")) return [];
    const open = this.i++;
    return this.items(mode, "}", open);
  }

  pitch(): NotePitch | null {
    const from = this.i;
    const w = this.re(PITCH_WORD);
    const pc = w ? parsePitchName(w, this.lang) : null;
    if (!pc) {
      this.error(from, Math.max(this.i, from + 1), w ? `Unknown note '${w}'` : "Expected a note");
      return null;
    }
    return { ...pc, marks: this.marks() };
  }

  marks(): number {
    let n = 0;
    for (const c of this.re(/['’,]*/y) ?? "") n += c === "," ? -1 : 1;
    return n;
  }

  /** carry = false: the duration does not change the default (e.g. in \tempo, \partial). */
  duration(carry = true): Duration | null {
    const from = this.i;
    const m = this.re(/[0-9]+/y);
    if (m === null) return null;
    const base = Number(m);
    const dots = (this.re(/\.*/y) ?? "").length;
    let factor: [number, number] | undefined;
    for (let f = this.re(/\*[0-9]+(?:\/[0-9]+)?/y); f; f = this.re(/\*[0-9]+(?:\/[0-9]+)?/y)) {
      const [a, b = "1"] = f.slice(1).split("/");
      factor = factor ? [factor[0] * Number(a), factor[1] * Number(b)] : [Number(a), Number(b)];
    }
    if (!BASES.has(base)) {
      this.error(from, this.i, `Invalid duration ${base}`);
      return { ...this.dur };
    }
    if (carry) this.dur = { base, dots };
    return factor ? { base, dots, factor } : { base, dots };
  }

  noteItem(): Ast | null {
    const from = this.i;
    if (this.ch() === "<") return this.noteChord(from);
    const w = this.re(PITCH_WORD);
    if (!w) return null;
    if (w === "r" || w === "R" || w === "s") return this.rest(w, from);
    if (w === "q") {
      this.warn(from, this.i, "Chord repetition (q) is not supported");
      return null;
    }
    const pc = parsePitchName(w, this.lang);
    if (!pc) {
      this.error(from, this.i, `Unknown note '${w}'`);
      return null;
    }
    const np: NotePitch = { ...pc, marks: this.marks() };
    this.re(/[!?]/y);
    if (this.ch() === "=") {
      this.i++;
      this.marks(); // octave check: ignored
    }
    const dur = this.duration() ?? { ...this.dur };
    const post = this.post([np]);
    return { t: "note", pitches: [np], dur, post, src: this.src(from) };
  }

  noteChord(from: number): Ast {
    this.i++;
    const pitches: NotePitch[] = [];
    for (;;) {
      this.ws();
      if (this.eof) {
        this.error(from, from + 1, "Unclosed chord <");
        break;
      }
      if (this.ch() === ">") {
        this.i++;
        break;
      }
      const f = this.i;
      const w = this.re(PITCH_WORD);
      const pc = w ? parsePitchName(w, this.lang) : null;
      if (!pc) {
        this.error(f, Math.max(this.i, f + 1), w ? `Unknown note '${w}'` : `Unexpected character '${this.ch()}'`);
        if (!w) this.i++;
        continue;
      }
      const np: NotePitch = { ...pc, marks: this.marks() };
      this.re(/[!?]/y);
      const sn = this.re(/\\[0-9]+/y);
      if (sn) np.string = Number(sn.slice(1));
      pitches.push(np);
    }
    const dur = this.duration() ?? { ...this.dur };
    return { t: "note", pitches, dur, post: this.post(pitches), src: this.src(from) };
  }

  rest(w: string, from: number): Ast {
    const dur = this.duration() ?? { ...this.dur };
    const variant = w === "r" ? "rest" : w === "R" ? "measure" : "spacer";
    return { t: "rest", variant, dur, post: this.post([]), src: this.src(from) };
  }

  chordItem(): Ast | null {
    const from = this.i;
    const w = this.re(PITCH_WORD);
    if (!w) return null;
    if (w === "r" || w === "R" || w === "s") return this.rest(w, from);
    const root = parsePitchName(w, this.lang);
    if (!root) {
      this.error(from, this.i, `Unknown chord '${w}'`);
      return null;
    }
    this.marks();
    const dur = this.duration() ?? { ...this.dur };
    let mods = "";
    if (this.ch() === ":") {
      this.i++;
      mods = this.re(/(?:[a-z0-9.+\-]|\^(?=\d))*/y) ?? ""; // ^ only before a digit (c:7^3), not ^"text"
    }
    let bass: PitchClass | undefined;
    if (this.ch() === "/") {
      this.i++;
      this.re(/\+/y);
      const bf = this.i;
      const bw = this.re(PITCH_WORD);
      bass = (bw && parsePitchName(bw, this.lang)) || undefined;
      if (!bass) this.error(bf, Math.max(this.i, bf + 1), "Unknown chord bass");
    }
    return { t: "chord", root, mods, bass, dur, post: this.post([]), src: this.src(from) };
  }

  /** Post-events attached to a note: ~ ( ) [ ] articulation, dynamics, ^"text", \5 (string). */
  post(pitches: NotePitch[]): Post {
    const p: Post = { tie: false, slurStart: false, slurEnd: false, beamStart: false, beamEnd: false, articulations: [], dynamics: [], markups: [] };
    for (;;) {
      const save = this.i;
      this.ws();
      const c = this.ch();
      const n = this.ch(1);
      if (c === "~") p.tie = true;
      else if (c === "(") p.slurStart = true;
      else if (c === ")") p.slurEnd = true;
      else if (c === "[") p.beamStart = true;
      else if (c === "]") p.beamEnd = true;
      else if ((c === "-" || c === "^" || c === "_") && n) {
        const place = c === "_" ? "below" : "above";
        if (n === '"') {
          this.i++;
          p.markups.push({ text: this.string(), place });
          continue;
        }
        if (ARTIC_SHORT.has(n)) {
          p.articulations.push(ARTIC_SHORT.get(n)!);
          this.i += 2;
          continue;
        }
        if (/[0-9]/.test(n)) {
          this.i += 2; // fingering: ignored
          continue;
        }
        if (n === "\\") {
          this.i++;
          const cmd = this.peekCmd();
          if (cmd) {
            this.i = cmd.end;
            if (cmd.name === "markup") {
              const mf = this.i;
              this.skipMarkup();
              this.warn(mf, this.i, "\\markup is not supported");
            } else (DYNAMICS.has(cmd.name) ? p.dynamics : p.articulations).push(cmd.name);
            continue;
          }
        }
        this.i = save;
        break;
      } else if (c === "\\") {
        const cmd = this.peekCmd();
        if (cmd && /^[0-9]+$/.test(cmd.name)) {
          const last = pitches.at(-1);
          if (last) last.string = Number(cmd.name);
        } else if (cmd && DYNAMICS.has(cmd.name)) p.dynamics.push(cmd.name);
        else if (cmd && ARTIC_CMDS.has(cmd.name)) p.articulations.push(cmd.name);
        else if (!cmd || (cmd.name !== "(" && cmd.name !== ")")) {
          this.i = save;
          break;
        }
        this.i = cmd.end;
        continue;
      } else if (c === ":" && /[0-9]/.test(n)) {
        this.i++;
        this.re(/[0-9]+/y); // tremolo: ignored
        continue;
      } else {
        this.i = save;
        break;
      }
      this.i++;
    }
    return p;
  }

  syllable(): Ast | null {
    const from = this.i;
    if (this.ch() === '"') return { t: "syl", text: this.string(), skip: false, src: this.src(from) };
    const w = this.re(/[^\s{}"\\%]+/y);
    if (!w) return null;
    const src = this.src(from);
    if (w === "--") return { t: "hyphen", src };
    if (w === "__") return { t: "extender", src };
    if (w === "|") return { t: "barcheck", src };
    return { t: "syl", text: w === "_" ? "" : w, skip: w === "_", src };
  }

  // ---------- skipping unsupported constructs ----------
  scheme(report = true) {
    const from = this.i++;
    if (this.ch() === "#") this.i++; // ##t, ##f
    if (this.ch() === "'" || this.ch() === "`") this.i++;
    if (this.ch() === "(") this.skipBalanced("(", ")");
    else if (this.ch() === '"') this.string();
    else this.re(/[^\s{}()]+/y);
    if (report) this.warn(from, this.i, "Scheme code (#…) is not supported");
  }

  skipBalanced(open: string, close: string) {
    const from = this.i;
    let depth = 0;
    while (!this.eof) {
      const c = this.ch();
      if (c === '"') {
        this.string();
        continue;
      }
      this.i++;
      if (c === open) depth++;
      else if (c === close && --depth === 0) return;
    }
    this.error(from, from + 1, `Unclosed bracket ${open}`);
  }

  skipBlock() {
    this.ws();
    if (this.ch() === "{") this.skipBalanced("{", "}");
  }

  skipMarkup() {
    this.ws();
    const c = this.ch();
    if (c === "{") this.skipBlock();
    else if (c === '"') this.string();
    else if (c === "#") this.scheme();
    else if (c === "\\") {
      const cmd = this.peekCmd();
      if (!cmd) return void this.i++;
      this.i = cmd.end;
      this.skipMarkup();
    } else this.re(/[^\s{}]+/y);
  }

  skipSetting(n: string) {
    this.ws();
    this.re(/[A-Za-z]+(?:\.[A-Za-z-]+)*/y);
    if (n === "unset" || n === "revert") return;
    this.ws();
    if (this.ch() === "=") {
      this.i++;
      this.ws();
    }
    const c = this.ch();
    if (c === "#" || c === "$") this.scheme(false);
    else if (c === '"') this.string();
    else if (c === "\\") this.skipMarkup();
    else this.re(/[^\s{}]+/y);
  }
}
