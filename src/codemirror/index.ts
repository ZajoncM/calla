// CodeMirror 6 for the .calla format: syntax highlighting, lint from parser diagnostics, selecting a source range.
import { StreamLanguage } from "@codemirror/language";
import type { StreamParser, StringStream } from "@codemirror/language";
import { linter } from "@codemirror/lint";
import type { Diagnostic as CmDiagnostic } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { parse } from "../core/index.ts";
import type { Src } from "../core/index.ts";

type Mode = "notes" | "chords" | "lyrics" | "chordlyrics";
type State = { stack: Mode[]; pending: Mode | null; comment: boolean };

/** Command → mode of the next { … } block. */
const MODE_CMDS: Record<string, Mode> = {
  chords: "chords", chordmode: "chords",
  lyrics: "lyrics", lyricmode: "lyrics", addlyrics: "lyrics", lyricsto: "lyrics",
  chordlyrics: "chordlyrics",
  melody: "notes", relative: "notes", transpose: "notes", fixed: "notes",
};

/** .calla syntax tokenizer (the mode depends on the enclosing block: notes, chords, lyrics, lyrics with chords). */
export const callaParser: StreamParser<State> = {
  name: "song",
  startState: () => ({ stack: [], pending: null, comment: false }),
  copyState: (s) => ({ stack: [...s.stack], pending: s.pending, comment: s.comment }),
  token(stream: StringStream, s: State): string | null {
    if (s.comment) {
      if (stream.skipTo("%}")) { stream.match("%}"); s.comment = false; }
      else stream.skipToEnd();
      return "comment";
    }
    if (stream.eatSpace()) return null;
    if (stream.match("%{")) { s.comment = true; return "comment"; }
    if (stream.match("%")) { stream.skipToEnd(); return "comment"; }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    const mode = s.stack.at(-1) ?? null;
    if (stream.match("{")) {
      s.stack.push(s.pending ?? mode ?? "notes");
      s.pending = null;
      return "brace";
    }
    if (stream.match("}")) { s.stack.pop(); return "brace"; }
    if (stream.match("<<") || stream.match(">>")) return "brace";
    const cmd = stream.match(/^\\[A-Za-z]+/) as RegExpMatchArray | null;
    if (cmd) {
      const name = cmd[0].slice(1);
      // \lyricsto "m" \words: a variable instead of a block ends the wait for { … }
      if (MODE_CMDS[name]) s.pending = MODE_CMDS[name];
      else if (name !== "new" && name !== "context") s.pending = null;
      return "keyword";
    }
    if (stream.match(/^#['(]?[^\s)]*/)) return "meta";

    if (mode === "chordlyrics") {
      if (stream.match(/^\[[^\]\n]*\]?/)) return "atom";
      if (stream.match("|")) return "separator";
      stream.match(/^[^[|%"{}\\\s]+/) || stream.next();
      return null;
    }
    if (mode === "lyrics") {
      if (stream.match("--") || stream.match("__")) return "operator";
      if (stream.match(/^_(?=\s|$)/)) return "operator";
      stream.match(/^[^\s{}"\\%]+/) || stream.next();
      return null;
    }
    // outside a block: a variable name before "="
    if (!mode && stream.match(/^[A-Za-z][A-Za-z_-]*(?=\s*=)/)) return "def";
    if (stream.match(/^[0-9]+\.*/)) return "number";
    if (mode === "chords" && stream.match(/^:[0-9a-z.+\-^]*/)) return "typeName";
    if (stream.match(/^[a-hrsRqA-Z][a-z]*[',]*/)) return mode ? "variableName" : null;
    if (stream.match("|")) return "separator";
    if (stream.match(/^[~()[\]<>*\/^_\-.!=]/)) return "operator";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "%" } },
};

export const callaLanguage = StreamLanguage.define(callaParser);

/** Parser diagnostics in CodeMirror format (empty ranges widened to 1 character, clipped to the document). */
export function callaDiagnostics(text: string): CmDiagnostic[] {
  return parse(text).diagnostics.map((d) => {
    const from = Math.min(d.from, text.length);
    return { from, to: Math.min(Math.max(d.to, from + 1), text.length), severity: d.severity, message: d.message };
  });
}

/** Extension: language + lint. */
export function calla(opts: { lintDelay?: number } = {}): Extension {
  return [callaLanguage, linter((view) => callaDiagnostics(view.state.doc.toString()), { delay: opts.lintDelay ?? 200 })];
}

/** Selects a source range (e.g. after a click on a note) and scrolls to it; focus: false keeps focus where it is (e.g. in the notation view). */
export function selectSrc(view: EditorView, src: Src, opts: { focus?: boolean } = {}): void {
  const len = view.state.doc.length;
  view.dispatch({ selection: { anchor: Math.min(src.from, len), head: Math.min(src.to, len) }, scrollIntoView: true });
  if (opts.focus !== false) view.focus();
}

/** Applies a GUI edit (edit() from the core): text changes + selection of the edited element, as one undo step. */
export function applyEdit(view: EditorView, e: { changes: { from: number; to: number; insert: string }[]; select: Src }): void {
  view.dispatch({ changes: e.changes, selection: { anchor: e.select.from, head: e.select.to }, scrollIntoView: true, userEvent: "input.gui" });
}
