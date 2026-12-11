# Stage 0: engraving engine spike, alphaTab 1.9.0 vs Verovio 6.4.1

The same 4 examples written by hand: as alphaTex for alphaTab, as MEI for Verovio.
Tested in Chrome. **Safari/WebKit was not tested** (the library has `playground/check.html` for that).

## Results

| Criterion | alphaTab | Verovio |
|---|---|---|
| 1. Notation with chords, repeats | ✅ | ✅ |
| 2. Notation + tablature | ✅ richer: tuning, guitar effects, chord diagrams | ✅ basic (`tabGrp`, fret/string) |
| 3. Notation with lyrics | ✅ syllables without hyphens | ✅ hyphens between syllables (`wordpos`/`con`) |
| 3. Note names in noteheads | ❌ none; an overlay from `boundsLookup` lands in the wrong places, needs more work | ❌ none, but an overlay works right away (~20 lines, the SVG has `g.note` with `data-pname`) |
| 6. Sections (INTRO, VERSE 1) | ✅ as text, no box | ✅ boxed, as in the reference (`reh` + `rend box`) |
| 6. Slashes, `%` | ✅ (`{slashed}`, `\simile`) | ✅ (`head.shape="slash"`, `mRpt` with numbering) |
| 6. Superscript chords (Gm⁷) | ❌ plain text | ✅ (`rend sup`) |
| Click on a note → source position | a `Note`/`Beat` object; mapping through our own `Map` (the `Score` must be built through the API, alphaTex loses positions) | ✅ directly: we set `xml:id` ourselves (e.g. `src-69`), so a click gives the position at once |
| Selection / highlight | an overlay from `boundsLookup` (works for beats); per the docs, CSS "is not guaranteed" | ✅ plain CSS on semantic SVG (`.note`, `.harm`, `.reh`, `.verse`…) |
| Styling | `RenderingResources` (colours, fonts) | CSS + toolkit options |
| Playback | ✅ built in: synth, soundfont, cursor | ❌ none; MIDI export (`renderToMIDI`) to an external synth |
| Render time (dev, Chrome) | 150–400 ms per example (async, in a worker) | 3–27 ms (sync) |
| Size (gzip) | JS 305 kB + Bravura woff2 font 313 kB + soundfont ~1 MB | 2.47 MB (WASM with fonts inside) |
| Input format | alphaTex (text) or the `Score` object API | MEI (XML): sections, chords, lyrics and tablature map 1:1 |
| Licence | MPL-2.0 | LGPL-3.0 (keep it as a separate, replaceable chunk) |
| Pitfalls | the default instrument is guitar, so notation is shifted by an octave; adds an "f" dynamic by default | none found |

## Recommendation

**Verovio as the main engraving engine** for views 1, 2, 3 and 6:
- Semantic SVG with our own ids is exactly what the editor needs: click → text position, with highlighting and styling in plain CSS.
- Rendering in a few ms allows refreshing the preview on every keystroke.
- MEI covers our whole model (boxed sections, superscript chords, syllables, tablature, `%`).
- Note names in noteheads took an overlay of a dozen lines, which speaks well for its customisability.

**To solve separately:**
- **Playback:** MIDI from Verovio (`renderToMIDI`) + a light synth. Choosing the synth is a separate, small decision. (Later decision: our own Web Audio synth playing straight from the model.)
- **Advanced guitar tablature** (bends, slides, chord diagrams): if ever needed, alphaTab can be a second, optional engine just for the tablature view. The adapter in `notation/` allows this.
- **2.5 MB size:** load it lazily, only in notation views. In Tauri the file is local, so this is not a problem.
- **Safari/WebKit** (iOS): to check.
