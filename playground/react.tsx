// The React playground: the same as main.ts, built from calla/react components.
// Also an example of wiring the pieces into an app: one source text in state, everything else derived from it.
import { basicSetup } from "codemirror";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { editText } from "../src/core/index.ts";
import type { Src } from "../src/core/index.ts";
import { css as notationCss } from "../src/notation/index.ts";
import type { EditEvent, View } from "../src/notation/index.ts";
import { CallaEditor } from "../src/react/editor.ts";
import { ChordLyrics, Lyrics, Notation, usePlayback, useSong } from "../src/react/index.ts";
import { css as textCss } from "../src/text/index.ts";

const examples = import.meta.glob("../examples/*.calla", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const VIEWS: [View | "text", string][] = [
  ["chords", "1. Notation"], ["text", "2. Lyrics"], ["leadsheet", "3. Lead sheet"], ["chart", "4. Chart"],
];

function App() {
  const [path, setPath] = useState(Object.keys(examples).find((p) => p.includes("song-structure")) ?? Object.keys(examples)[0]);
  const [source, setSource] = useState(examples[path]);
  const [view, setView] = useState<(typeof VIEWS)[number][0]>("text");
  const [textChords, setTextChords] = useState(true); // view 2: chords above the lyrics
  const [transpose, setTranspose] = useState(0);
  const [show, setShow] = useState({ chords: true, lyrics: false, tab: false }); // view 1: chord names, lyrics, tablature
  const [selected, setSelected] = useState<Src | null>(null);
  const { song, diagnostics } = useSong(source);
  const playback = usePlayback(song, { transpose });
  const highlight = playback.current ?? selected;

  const onEdit = (e: EditEvent) => {
    if (transpose && e.action.startsWith("text:")) return; // the view shows transposed names, the source does not
    const r = editText(source, e.src, e.action);
    if (r) {
      setSource(r.text);
      setSelected(r.select);
    }
  };
  const common = { song, transpose, selected: highlight, onSelect: setSelected };

  return (
    <>
      <div className="left">
        <select value={path} onChange={(e) => { setPath(e.target.value); setSource(examples[e.target.value]); setSelected(null); }}>
          {Object.keys(examples).map((p) => <option key={p} value={p}>{p.split("/").pop()}</option>)}
        </select>
        <CallaEditor className="src" value={source} onChange={setSource} selected={selected} onSelect={setSelected} extensions={[basicSetup]} />
        <ul className="diags">
          {diagnostics.map((d, i) => (
            <li key={i} className={d.severity} onClick={() => setSelected({ from: d.from, to: d.to })}>
              {source.slice(0, d.from).split("\n").length}: {d.message}
            </li>
          ))}
        </ul>
      </div>
      <div className="right">
        <div className="bar">
          {VIEWS.map(([k, label]) => <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>{label}</button>)}
          <input type="number" value={transpose} title="transpose (semitones)" style={{ width: "4em" }} onChange={(e) => setTranspose(Number(e.target.value) || 0)} />
          <button onClick={playback.toggle}>{playback.playing ? "■" : "▶"}</button>
          {view === "chords" && (["chords", "lyrics", "tab"] as const).map((k) => (
            <label key={k}><input type="checkbox" checked={show[k]} onChange={(e) => setShow({ ...show, [k]: e.target.checked })} /> {{ chords: "Chords", lyrics: "Lyrics", tab: "Tab" }[k]}</label>
          ))}
          {view === "text" && <label><input type="checkbox" checked={textChords} onChange={(e) => setTextChords(e.target.checked)} /> Chords</label>}
        </div>
        <div className="out">
          {view === "text" ? (textChords ? <ChordLyrics {...common} /> : <Lyrics {...common} />)
            : <Notation {...common} view={view} {...(view === "chords" ? show : {})} editable onEdit={onEdit} />}
        </div>
      </div>
    </>
  );
}

document.head.append(Object.assign(document.createElement("style"), { textContent: textCss + notationCss }));
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
