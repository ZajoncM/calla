// Core public API: parse(text) → { song, diagnostics }.
import { build } from "./build.ts";
import { applyChanges, edit } from "./edit.ts";
import type { EditAction } from "./edit.ts";
import type { Diagnostic, Song, Src } from "./model.ts";
import { parseAst } from "./parser.ts";

export type * from "./model.ts";
export { WHOLE } from "./model.ts";
export { formatChord, parseChordName, transposeChord } from "./chord.ts";
export { midi } from "./pitch.ts";
export { chordOnsets, leaves, lyricTimeline } from "./lyrics.ts";
export type { Leaf } from "./lyrics.ts";

export function parse(text: string): { song: Song; diagnostics: Diagnostic[] } {
  const ast = parseAst(text);
  const diagnostics = ast.diags;
  const song = build(text, ast, diagnostics);
  diagnostics.sort((a, b) => a.from - b.from);
  return { song, diagnostics };
}

/** Applies a GUI edit to a text: parse, edit, apply. Returns the new text and the edited element in it; null if the edit is not possible. */
export function editText(text: string, src: Src, action: EditAction): { text: string; select: Src } | null {
  const e = edit(text, parse(text).song, src, action);
  return e && { text: applyChanges(text, e.changes), select: e.select };
}
export { applyChanges, edit, keyAction, pitchName } from "./edit.ts";
export type { Edit, EditAction, TextChange } from "./edit.ts";
export { interval, transposeSong } from "./transpose.ts";
