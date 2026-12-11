import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ChordLyrics, Lyrics, Notation, useSong } from "./index.ts";

const source = String.raw`\version "2.24.0"
\header { title = "Test" }
\part "VERSE" { \chordlyrics { [Am]Hello [F]world } }`;

test("useSong + <ChordLyrics>: server rendering, chords, transposition, selection marker", () => {
  const App = ({ transpose = 0 }) => {
    const { song, diagnostics } = useSong(source);
    return createElement(ChordLyrics, { song, transpose, className: diagnostics.length ? "bad" : "ok" });
  };
  const html = renderToString(createElement(App));
  assert.match(html, /class="ok"/);
  assert.match(html, /<span class="calla-chord"[^>]*>Am<\/span>/);
  assert.match(html, /<h2 class="calla-label"[^>]*>VERSE<\/h2>/);
  assert.match(renderToString(createElement(App, { transpose: 2 })), />Bm</);
});

test("<Lyrics> has no chords; <Notation> renders an empty container on the server", () => {
  const App = () => createElement(Lyrics, { song: useSong(source).song, header: false });
  const html = renderToString(createElement(App));
  assert.doesNotMatch(html, /calla-chord|calla-title/);
  assert.match(html, /world/);
  const notation = renderToString(createElement(() => createElement(Notation, { song: useSong(source).song, view: "leadsheet", className: "n" })));
  assert.equal(notation, '<div class="n"></div>');
});
