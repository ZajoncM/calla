import assert from "node:assert/strict";
import { test } from "node:test";
import { StringStream } from "@codemirror/language";
import { callaDiagnostics, callaParser } from "./index.ts";

/** Tokens as "text:style" (no whitespace and no unstyled tokens). */
function tokens(text: string): string[] {
  const state = callaParser.startState!(2);
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const s = new StringStream(line, 2, 2);
    while (!s.eol()) {
      const style = callaParser.token(s, state);
      if (style) out.push(`${s.current()}:${style}`);
      s.start = s.pos;
    }
  }
  return out;
}

test("highlighting depends on the block: notes, chords, lyrics, lyrics with chords", () => {
  const t = tokens(String.raw`global = { \key bes \major }
\part "A" {
  \chords { g4.:m7 f8/a } % comment
  \melody \relative c' { bes4. c8~ c2 | }
  \lyrics { Ooo -- ooo }
  \chordlyrics { [Gm7]First | [F/A]line }
}`);
  for (const tok of ["global:def", "\\key:keyword", '"A":string', ":m7:typeName", "% comment:comment", "bes:variableName",
    "4.:number", "~:operator", "|:separator", "--:operator", "[Gm7]:atom", "[F/A]:atom"])
    assert.ok(t.includes(tok), `missing ${tok} in ${t.join(" ")}`);
  assert.ok(!t.some((x) => x.startsWith("First") || x.startsWith("Ooo")), "lyrics are not styled as notes");
});

test("\\lyricsto with a variable does not switch the next block to lyrics mode", () => {
  const t = tokens(String.raw`\score { << \new Lyrics \lyricsto "m" \words >> \layout { } }
x = { c4 }`);
  assert.ok(t.includes("c:variableName"));
});

test("linter diagnostics: at least 1 character, within the document", () => {
  const text = String.raw`\part "A" { \melody { c4 d | } \like "X" `;
  const d = callaDiagnostics(text);
  assert.ok(d.length > 0);
  for (const x of d) assert.ok(x.from < x.to && x.to <= text.length, JSON.stringify(x));
  assert.ok(d.some((x) => x.severity === "error"));
});
