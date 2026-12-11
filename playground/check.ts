// Automated in-browser check (e.g. Safari/WebKit): every example in every view, results in a table at the top.
import { parse } from "../src/core/index.ts";
import { NotationView, css as notationCss, loadVerovio, tones } from "../src/notation/index.ts";
import type { View } from "../src/notation/index.ts";
import { css as textCss, renderChordLyrics, renderLyrics } from "../src/text/index.ts";

const examples = import.meta.glob("../examples/*.calla", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
document.head.append(Object.assign(document.createElement("style"), { textContent: textCss + notationCss }));
const rows: string[][] = [];
const views = document.getElementById("views")!;
const errors: string[] = [];
addEventListener("error", (e) => errors.push(String(e.message)));
addEventListener("unhandledrejection", (e) => errors.push(String(e.reason)));

const t0 = performance.now();
let vrvMs = 0;
try {
  await loadVerovio();
  vrvMs = Math.round(performance.now() - t0);
} catch (e) {
  errors.push("Verovio: " + e);
}

for (const [path, text] of Object.entries(examples)) {
  const name = path.split("/").pop()!.replace(".calla", "");
  const { song } = parse(text);
  // "names": notation with chord names, lyrics and note names in noteheads; "tab": notation with tablature
  for (const view of ["text", "chordtext", "chords", "names", "tab", "leadsheet", "chart"]) {
    const box = document.createElement("div");
    box.innerHTML = `<b>${name} / ${view}</b>`;
    const el = document.createElement("div");
    box.append(el);
    views.append(box);
    const start = performance.now();
    let ok = false, detail = "";
    try {
      if (view === "text" || view === "chordtext") {
        el.innerHTML = (view === "text" ? renderLyrics : renderChordLyrics)(song);
        ok = el.querySelector(".calla-song") !== null; // the scale has no lyrics: 0 lines is valid too
        detail = `${el.querySelectorAll(".calla-line").length} lines`;
      } else {
        const opts = view === "names" ? { view: "chords" as View, lyrics: true, noteNames: true }
          : view === "tab" ? { view: "chords" as View, tab: true } : { view: view as View };
        const nv = new NotationView(el, { ...opts, editable: true, scale: 25 });
        await nv.setSong(song);
        const ids = el.querySelectorAll('[id^="src-"]').length;
        const names = [...el.querySelectorAll<SVGGraphicsElement>(".calla-name")];
        const namesOk = names.every((n) => n.getBBox().width > 0);
        ok = el.querySelector("svg") !== null && ids > 0 && namesOk;
        detail = `${ids} id${view === "names" ? `, note names: ${names.length}${namesOk ? "" : " (BAD)"}` : ""}`;
      }
    } catch (e) {
      detail = String(e);
    }
    rows.push([name, view, ok ? "OK" : "FAIL", `${Math.round(performance.now() - start)} ms`, detail]);
  }
}

const audio = typeof AudioContext !== "undefined";
const playable = tones(parse(Object.values(examples)[0]).song).length;
document.getElementById("summary")!.innerHTML = `
  <p><b>${navigator.userAgent}</b></p>
  <p>Verovio: ${vrvMs} ms · AudioContext: ${audio ? "yes" : "NO"} (${playable} tones to play) · ResizeObserver: ${"ResizeObserver" in window ? "yes" : "NO"} · PointerEvent: ${"PointerEvent" in window ? "yes" : "NO"}</p>
  <p>JS errors: ${errors.length ? errors.join("; ") : "none"}</p>
  <table>${rows.map((r) => `<tr class="${r[2] === "OK" ? "ok" : "bad"}">${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>
  <p><b>Result: ${rows.filter((r) => r[2] === "OK").length}/${rows.length} OK</b></p>`;
