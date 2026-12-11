# calla

[![CI](https://github.com/ZajoncM/calla/actions/workflows/ci.yml/badge.svg)](https://github.com/ZajoncM/calla/actions/workflows/ci.yml)

A song library in plain TypeScript: its own `.calla` format (a superset of LilyPond syntax), four views and an editor.
It runs in the browser, in Tauri (desktop and mobile) and in Node, with no server and no framework.

| View | Module |
|---|---|
| notation (chord names, lyrics and guitar tablature each shown or hidden; optional note names in noteheads), lead sheet, chord chart (staves only where there is a melody) | `calla/notation` (Verovio, loaded lazily) |
| lyrics with sections, with or without chords (`renderChordLyrics` / `renderLyrics`) | `calla/text` (HTML, no dependencies) |
| code editor: highlighting, errors, two-way selection | `calla/codemirror` |
| parser, model, GUI edits as text changes | `calla/core` |
| React hooks and components for all of the above | `calla/react`, `calla/react/editor` |

Format: [`docs/format.md`](docs/format.md). Examples: [`examples/`](examples). Plan and decisions: [`docs/PLAN.md`](docs/PLAN.md).

## Usage

```ts
import { parse } from "calla/core";
import { css, renderChordLyrics } from "calla/text";

const { song, diagnostics } = parse(source); // diagnostics: { from, to, severity, message }[]
el.innerHTML = renderChordLyrics(song, { transpose: 2 }); // + styles from `css`
```

Notation (needs `verovio`, about 2.5 MB gzipped, loaded on the first render):

```ts
import { NotationView, css, play } from "calla/notation";

const view = new NotationView(el, { view: "leadsheet", editable: true }); // "chords" | "leadsheet" | "chart"; with "chords": { chords, lyrics, tab } show or hide
await view.setSong(song);
view.on("select", ({ src }) => console.log(src)); // { from, to } in the source text
view.select({ from: 120, to: 125 }); // highlight the notes from this source range
const playback = play(song); // Web Audio; call from a user gesture
view.destroy();
```

Editor (needs `@codemirror/*`) and editing in the notation:

```ts
import { EditorView, basicSetup } from "codemirror";
import { applyEdit, calla, selectSrc } from "calla/codemirror";
import { edit, parse } from "calla/core";

const editor = new EditorView({ parent, doc: source, extensions: [basicSetup, calla()] });
view.on("select", (e) => selectSrc(editor, e.src, { focus: false }));
view.on("edit", (e) => {
  const text = editor.state.doc.toString();
  const change = edit(text, parse(text).song, e.src, e.action); // e.g. "up", "sharp", "dur:8", "text:Am7"
  if (change) applyEdit(editor, change); // one text change = one Ctrl+Z
});
```

A full example wiring everything together: [`playground/main.ts`](playground/main.ts).

## React

`calla/react` (React 18 or 19) wraps the views; `calla/react/editor` adds a controlled CodeMirror editor.
The source text is the only state: views and the editor are derived from it, and edits come back as new text.

```tsx
import { useState } from "react";
import { editText } from "calla/core";
import type { Src } from "calla/core";
import { ChordLyrics, Notation, usePlayback, useSong } from "calla/react";
import { CallaEditor } from "calla/react/editor";
import { basicSetup } from "codemirror";

function SongPage({ initial }: { initial: string }) {
  const [source, setSource] = useState(initial);
  const [selected, setSelected] = useState<Src | null>(null);
  const { song, diagnostics } = useSong(source);
  const playback = usePlayback(song);

  return (
    <>
      <CallaEditor value={source} onChange={setSource} selected={selected} onSelect={setSelected} extensions={[basicSetup]} />
      <button onClick={playback.toggle}>{playback.playing ? "Stop" : "Play"}</button>
      <ChordLyrics song={song} transpose={2} selected={playback.current ?? selected} onSelect={setSelected} />
      <Notation
        song={song}
        view="leadsheet"
        editable
        selected={playback.current ?? selected}
        onSelect={setSelected}
        onEdit={(e) => {
          const r = editText(source, e.src, e.action); // e.g. "up", "dur:8", "text:Am7"
          if (r) { setSource(r.text); setSelected(r.select); }
        }}
      />
    </>
  );
}
```

- Styles: add `css` from `calla/text` and `calla/notation` to the page (CSS variables such as `--calla-chord-color` change the look).
- `<ChordLyrics>` and `<Lyrics>` render on the server (SSR); `<Notation>` and `<CallaEditor>` render in the browser. Both modules are marked `"use client"`.
- `<CallaEditor>` needs `@codemirror/state` and `@codemirror/view`; `<Notation>` needs `verovio`. Apps that only show lyrics install neither.
- Full example: [`playground/react.tsx`](playground/react.tsx) (`pnpm dev`, then `/react.html`).

## Development

```sh
pnpm install
pnpm dev        # playground: http://localhost:5173 (browser check: /check.html)
pnpm test       # node --test, no test framework
pnpm typecheck
pnpm build      # dist/ (JS + .d.ts)
```

## Releasing

```sh
npm version patch   # or minor / major: bumps package.json, commits and tags
git push --follow-tags
```

Pushing the `v*` tag runs `.github/workflows/release.yml`, which publishes to npm with provenance (npm Trusted Publishing, no token) and creates a GitHub Release with generated notes.

## Licence

MIT © Miłosz Zajonc. Dependencies: Verovio LGPL-3.0 (an optional peer dependency, loaded lazily as a separate file), CodeMirror MIT.
