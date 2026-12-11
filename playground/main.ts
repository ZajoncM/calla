// Development playground: editor on the left, views on the right; code and preview update live, selection syncs both ways.
import { EditorView, basicSetup } from "codemirror";
import { applyEdit, calla, selectSrc } from "../src/codemirror/index.ts";
import { edit, parse } from "../src/core/index.ts";
import type { Song, Src } from "../src/core/index.ts";
import { NotationView, css as notationCss, play, promptAt } from "../src/notation/index.ts";
import type { Playback, View } from "../src/notation/index.ts";
import { css as textCss, renderChordLyrics, renderLyrics, selectInText } from "../src/text/index.ts";

const examples = import.meta.glob("../examples/*.calla", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const out = $("out"), bar = $("bar"), diags = $("diags"), example = $<HTMLSelectElement>("example");
document.head.append(Object.assign(document.createElement("style"), { textContent: textCss + notationCss }));

const VIEWS: [string, string][] = [
  ["chords", "1. Notation"], ["text", "2. Lyrics"], ["leadsheet", "3. Lead sheet"], ["chart", "4. Chart"],
];
let view = "text", textChords = true, transpose = 0, show = { chords: true, lyrics: false, tab: false }, song: Song | undefined, playback: Playback | undefined;
let notation: (NotationView & { view?: string }) | undefined;

for (const [k, label] of VIEWS) bar.append(button(label, () => { view = k; render(); }, k));
const tr = Object.assign(document.createElement("input"), { type: "number", value: "0", title: "transpose (semitones)", style: "width:4em" });
tr.oninput = () => { transpose = Number(tr.value) || 0; render(); };
// view 1: chord names, lyrics and tablature shown or hidden
const toggles = (["chords", "lyrics", "tab"] as const).map((k) => {
  const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: show[k] });
  box.onchange = () => { show = { ...show, [k]: box.checked }; render(); };
  const label = document.createElement("label");
  label.append(box, { chords: " Chords", lyrics: " Lyrics", tab: " Tab" }[k]);
  return label;
});
// view 2: chords above the lyrics shown or hidden
const textToggle = document.createElement("label");
textToggle.append(Object.assign(document.createElement("input"), {
  type: "checkbox", checked: textChords, onchange: (e: Event) => { textChords = (e.target as HTMLInputElement).checked; render(); },
}), " Chords");
bar.append(tr, button("▶ / ■", togglePlay), ...toggles, textToggle);

for (const path of Object.keys(examples)) example.append(new Option(path.split("/").pop()!, path));
example.value = Object.keys(examples).find((p) => p.includes("song-structure")) ?? Object.keys(examples)[0];

const editor = new EditorView({
  parent: $("src"),
  doc: examples[example.value],
  extensions: [
    basicSetup,
    calla(),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) update();
      else if (u.selectionSet) highlight();
    }),
  ],
});
example.onchange = () => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: examples[example.value] } });
update();

function update() {
  const r = parse(editor.state.doc.toString());
  song = r.song;
  diags.replaceChildren(...r.diagnostics.map((d) => {
    const line = editor.state.doc.lineAt(Math.min(d.from, editor.state.doc.length));
    const li = Object.assign(document.createElement("li"), { className: d.severity, textContent: `${line.number}:${d.from - line.from + 1} ${d.message}` });
    li.onclick = () => selectSrc(editor, d);
    return li;
  }));
  render();
}

/** Editor cursor → highlight in the current view. */
function highlight() {
  const { from, to } = editor.state.selection.main;
  if (notation) notation.select({ from, to });
  else selectInText(out, { from, to });
}

function render() {
  if (!song) return;
  for (const b of bar.querySelectorAll<HTMLButtonElement>("button[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === view));
  textToggle.hidden = view !== "text";
  for (const t of toggles) t.hidden = view !== "chords";
  if (view === "text") {
    notation?.destroy();
    notation = undefined;
    out.innerHTML = (textChords ? renderChordLyrics : renderLyrics)(song, { transpose });
    highlight();
    return;
  }
  const key = `${view}/${transpose}/${view === "chords" ? JSON.stringify(show) : ""}`;
  if (notation?.view !== key) {
    notation?.destroy();
    out.innerHTML = "";
    notation = Object.assign(new NotationView(out, { view: view as View, editable: true, transpose, ...(view === "chords" ? show : {}) }), { view: key });
    notation.on("select", (e) => selectSrc(editor, e.src, { focus: false }));
    notation.on("edit", (e) => applyGui(e.src, e.action));
  }
  void notation.setSong(song).then(highlight);
}

out.addEventListener("click", (e) => {
  const el = (e.target as Element).closest("[data-from]");
  if (el instanceof HTMLElement) selectSrc(editor, { from: +el.dataset.from!, to: +el.dataset.to! });
});
// Lyrics with chords: double-clicking a chord renames it.
out.addEventListener("dblclick", async (e) => {
  const el = (e.target as Element).closest(".calla-chord");
  if (!(el instanceof HTMLElement) || notation || transpose) return; // zob. applyGui
  const value = await promptAt(out, el, el.textContent ?? "");
  if (value !== null) applyGui({ from: +el.dataset.from!, to: +el.dataset.to! }, `text:${value}`);
});

/** GUI edit → text change in the editor (one Ctrl+Z undo step). */
function applyGui(src: Src, action: Parameters<typeof edit>[3]) {
  // when transposed, the view shows different names than the source: typed text would land in the source wrong
  if (!song || (transpose && action.startsWith("text:"))) return;
  const e = edit(editor.state.doc.toString(), song, src, action);
  if (!e) return;
  applyEdit(editor, e);
  notation?.select(e.select);
}

function togglePlay() {
  if (playback) return playback.stop();
  if (!song) return;
  playback = play(song, { transpose, onPlay: (s: Src | null) => notation?.select(s) });
  void playback.done.then(() => (playback = undefined));
}

function button(label: string, onclick: () => void, viewKey?: string) {
  const b = Object.assign(document.createElement("button"), { textContent: label, onclick });
  if (viewKey) b.dataset.view = viewKey;
  return b;
}
