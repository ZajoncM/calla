// Core public API: parse(text) → { song, diagnostics }.
import { build } from "./build.ts";
import type { Diagnostic, Song } from "./model.ts";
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
export { applyChanges, edit, keyAction, pitchName } from "./edit.ts";
export type { Edit, EditAction, TextChange } from "./edit.ts";
export { interval, transposeSong } from "./transpose.ts";
