// Notation views (1, 2, 3, 6) in the browser: Verovio loaded lazily, SVG ids = source positions.
import { keyAction } from "../core/index.ts";
import type { EditAction, Song, Src } from "../core/index.ts";
import { STAFFLESS, parseId, toMei } from "./mei.ts";
import type { MeiOptions } from "./mei.ts";

export { parseId, toMei, VIEWS } from "./mei.ts";
export type { MeiOptions, View } from "./mei.ts";
export { play, tones } from "./player.ts";
export type { PlayOptions, Playback } from "./player.ts";

/** The part of Verovio's toolkit we use; declared here so our types do not need verovio installed. */
export type Toolkit = {
  setOptions(options: Record<string, unknown>): void;
  loadData(data: string): boolean;
  getPageCount(): number;
  renderToSVG(page?: number): string;
};
let toolkit: Promise<Toolkit> | undefined;

/** Verovio (about 2.5 MB gzipped) loads on first use, once per page. */
export function loadVerovio(): Promise<Toolkit> {
  toolkit ??= Promise.all([import("verovio/wasm"), import("verovio/esm")]).then(
    async ([wasm, esm]) => new esm.VerovioToolkit(await wasm.default()),
  );
  return toolkit;
}

export type NotationOptions = MeiOptions & {
  /** note names inside noteheads (default in the "lyrics" view) */
  noteNames?: boolean;
  /** Verovio scale in percent (default 40) */
  scale?: number;
  /** extra Verovio options, e.g. { spacingSystem: 8 } */
  verovio?: Record<string, unknown>;
  /** editing: keyboard, double-click on a chord/syllable, long press on touch → "edit" event */
  editable?: boolean;
};
export type SelectEvent = { src: Src; id: string; element: Element };
/** A change request; the app applies it with edit(text, song, src, action) from the core. */
export type EditEvent = { src: Src; action: EditAction };

/** Touch toolbar buttons for a note. */
const TOOLBAR: [string, EditAction][] = [
  ["▲", "up"], ["▼", "down"], ["♯", "sharp"], ["♭", "flat"], ["8va", "octaveUp"], ["8vb", "octaveDown"],
  ["1", "dur:1"], ["½", "dur:2"], ["¼", "dur:4"], ["⅛", "dur:8"], ["1/16", "dur:16"], ["•", "dot"],
];
/** Elements edited as text (chord name, syllable). */
const TEXTUAL = "g.harm, g.syl";

const NS = "http://www.w3.org/2000/svg";

export class NotationView {
  #el: HTMLElement;
  #opts: NotationOptions;
  #song?: Song;
  #selected: Src | null = null;
  #listeners = new Set<(e: SelectEvent) => void>();
  #editListeners = new Set<(e: EditEvent) => void>();
  #toolbar?: HTMLElement;
  #press?: { timer: ReturnType<typeof setTimeout>; x: number; y: number };
  #resize: ResizeObserver;
  #width = 0;
  #destroyed = false;

  constructor(el: HTMLElement, opts: NotationOptions = {}) {
    this.#el = el;
    this.#opts = opts;
    el.addEventListener("click", this.#onClick);
    if (opts.editable) {
      el.tabIndex = 0;
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      el.addEventListener("keydown", this.#onKey);
      el.addEventListener("dblclick", this.#onDblClick);
      el.addEventListener("pointerdown", this.#onPointerDown);
      el.addEventListener("pointermove", this.#onPointerMove);
      el.addEventListener("pointerup", this.#cancelPress);
      el.addEventListener("pointercancel", this.#cancelPress);
    }
    this.#resize = new ResizeObserver(() => {
      if (this.#song && Math.abs(el.clientWidth - this.#width) > 20) void this.render();
    });
    this.#resize.observe(el);
  }

  async setSong(song: Song): Promise<void> {
    this.#song = song;
    await this.render();
  }

  async setOptions(opts: NotationOptions): Promise<void> {
    this.#opts = opts;
    await this.render();
  }

  async render(): Promise<void> {
    const song = this.#song;
    if (!song) return;
    const tk = await loadVerovio();
    if (song !== this.#song || this.#destroyed) return; // a newer version or destroy() came in the meantime
    const o = this.#opts, names = o.noteNames ?? o.view === "lyrics";
    const scale = o.scale ?? (names ? 60 : 40);
    this.#width = this.#el.clientWidth;
    tk.setOptions({
      scale, pageWidth: Math.max(600, ((this.#width - 24) * 100) / scale), pageHeight: 60000, adjustPageHeight: true,
      // chart: line breaks as encoded (each part, every N bars), page breaks automatic
      breaks: o.view === "chart" ? "line" : "auto", footer: "none", svgAdditionalAttribute: ["note@label"],
      spacingStaff: 8, // notes staff and tablature close together, like in guitar tabs (Verovio's default is 12)
      ...o.verovio,
    });
    tk.loadData(toMei(song, o));
    let svg = "";
    for (let p = 1; p <= tk.getPageCount(); p++) svg += tk.renderToSVG(p);
    this.#el.innerHTML = svg;
    // chart: systems of parts without a melody lose their staff lines (each part starts its own system)
    for (const m of this.#el.querySelectorAll(`g.measure[id^="${STAFFLESS}"]`)) m.closest("g.system")?.classList.add(STAFFLESS);
    if (this.#toolbar) this.#el.append(this.#toolbar);
    if (names) this.#noteNames();
    this.select(this.#selected);
  }

  /** select: a click on a note, chord or syllable (source position); edit: a change request. Returns an unsubscribe function. */
  on(type: "select", fn: (e: SelectEvent) => void): () => void;
  on(type: "edit", fn: (e: EditEvent) => void): () => void;
  on(type: "select" | "edit", fn: ((e: SelectEvent) => void) | ((e: EditEvent) => void)): () => void {
    const set = (type === "select" ? this.#listeners : this.#editListeners) as Set<typeof fn>;
    set.add(fn);
    return () => set.delete(fn);
  }

  /** Highlights elements from a source range (e.g. the editor cursor); null clears. */
  select(src: Src | null): void {
    this.#selected = src;
    for (const el of this.#el.querySelectorAll(".calla-selected")) el.classList.remove("calla-selected");
    if (!src) return;
    for (const el of this.#el.querySelectorAll('[id^="src-"]')) {
      const s = parseId(el.id);
      if (s && s.from < Math.max(src.to, src.from + 1) && s.to > src.from) el.classList.add("calla-selected");
    }
  }

  destroy(): void {
    this.#destroyed = true;
    this.#resize.disconnect();
    this.#cancelPress();
    this.#el.removeEventListener("click", this.#onClick);
    this.#el.removeEventListener("keydown", this.#onKey);
    this.#el.removeEventListener("dblclick", this.#onDblClick);
    this.#el.removeEventListener("pointerdown", this.#onPointerDown);
    this.#el.removeEventListener("pointermove", this.#onPointerMove);
    this.#el.removeEventListener("pointerup", this.#cancelPress);
    this.#el.removeEventListener("pointercancel", this.#cancelPress);
    this.#editListeners.clear();
    this.#el.innerHTML = "";
    this.#listeners.clear();
  }

  #onClick = (e: MouseEvent) => {
    if (this.#toolbar?.contains(e.target as Node)) return;
    const element = (e.target as Element).closest('[id^="src-"]');
    const src = element && parseId(element.id);
    if (!src) return this.#closeToolbar();
    this.#selected = src;
    for (const fn of this.#listeners) fn({ src, id: element.id, element });
  };

  #emit(action: EditAction, src = this.#selected) {
    if (src) for (const fn of this.#editListeners) fn({ src, action });
  }

  #onKey = (e: KeyboardEvent) => {
    if (!this.#selected || (e.target as Element).closest("input")) return;
    if (e.key === "Escape") return this.#closeToolbar();
    const action = keyAction(e);
    if (!action) return;
    e.preventDefault();
    this.#emit(action);
  };

  #onDblClick = (e: MouseEvent) => {
    const element = (e.target as Element).closest(TEXTUAL);
    if (element) void this.#editText(element);
  };

  /** A text field over a chord or syllable; Enter confirms, Esc cancels. */
  async #editText(element: Element) {
    const src = parseId(element.id);
    if (!src) return;
    const current = (element.textContent ?? "").trim().replace(/♭/g, "b").replace(/♯/g, "#");
    const value = await promptAt(this.#el, element, current);
    if (value !== null && value !== current) this.#emit(`text:${value}`, src);
  }

  // Touch: a long press (500 ms) opens the note toolbar or the chord/syllable text field.
  #onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || this.#toolbar?.contains(e.target as Node)) return;
    const target = (e.target as Element).closest('[id^="src-"]');
    if (!target) return;
    this.#cancelPress();
    this.#press = {
      x: e.clientX, y: e.clientY,
      timer: setTimeout(() => {
        this.#press = undefined;
        const src = parseId(target.id)!;
        this.#selected = src;
        for (const fn of this.#listeners) fn({ src, id: target.id, element: target });
        if (target.matches(TEXTUAL)) void this.#editText(target);
        else this.#openToolbar(target);
      }, 500),
    };
  };
  #onPointerMove = (e: PointerEvent) => {
    if (this.#press && Math.hypot(e.clientX - this.#press.x, e.clientY - this.#press.y) > 10) this.#cancelPress();
  };
  #cancelPress = () => {
    if (this.#press) clearTimeout(this.#press.timer);
    this.#press = undefined;
  };

  #openToolbar(target: Element) {
    this.#closeToolbar();
    const bar = document.createElement("div");
    bar.className = "calla-toolbar";
    for (const [label, action] of TOOLBAR) {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: label, title: action });
      b.onclick = () => this.#emit(action);
      bar.append(b);
    }
    const close = Object.assign(document.createElement("button"), { type: "button", textContent: "✕", onclick: () => this.#closeToolbar() });
    bar.append(close);
    place(this.#el, target, bar, "below");
    this.#toolbar = bar;
  }
  #closeToolbar() {
    this.#toolbar?.remove();
    this.#toolbar = undefined;
  }

  /** Note name written inside the notehead (for beginners). */
  #noteNames() {
    for (const g of this.#el.querySelectorAll<SVGGElement>("g.note[data-label]")) {
      const head = g.querySelector<SVGGraphicsElement>(".notehead");
      if (!head) continue;
      const b = head.getBBox();
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      const bg = document.createElementNS(NS, "ellipse");
      const text = document.createElementNS(NS, "text");
      for (const [k, v] of Object.entries({ cx, cy, rx: b.width * 0.62, ry: b.height * 0.62, class: "calla-name-bg" })) bg.setAttribute(k, String(v));
      for (const [k, v] of Object.entries({ x: cx, y: cy, class: "calla-name", "text-anchor": "middle", "dominant-baseline": "central", "font-size": b.height * 0.8 }))
        text.setAttribute(k, String(v));
      text.textContent = g.dataset.label!;
      head.append(bg, text);
    }
  }
}

/** Positions an element (field, toolbar) above or below a given SVG/HTML element in the container. */
function place(container: HTMLElement, target: Element, el: HTMLElement, where: "over" | "below") {
  const c = container.getBoundingClientRect(), r = target.getBoundingClientRect();
  el.style.position = "absolute";
  el.style.left = `${Math.max(0, r.left - c.left + container.scrollLeft - 4)}px`;
  el.style.top = `${(where === "over" ? r.top - 4 : r.bottom + 6) - c.top + container.scrollTop}px`;
  container.append(el);
}

/** A text field in place of an element; the promise resolves to the typed text or null (Esc, click outside). */
export function promptAt(container: HTMLElement, target: Element, value: string): Promise<string | null> {
  const input = Object.assign(document.createElement("input"), { value, className: "calla-input" });
  place(container, target, input, "over");
  input.style.minWidth = `${Math.max(4, value.length + 2)}ch`;
  input.focus();
  input.select();
  return new Promise((resolve) => {
    const done = (v: string | null) => {
      input.onblur = null;
      input.remove();
      resolve(v);
    };
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Enter") done(input.value);
      if (e.key === "Escape") done(null);
    };
    input.onblur = () => done(null);
  });
}

/** Default styles: highlight and note names; colours via CSS variables. */
export const css = `
.calla-selected, .calla-selected * { fill: var(--calla-selected, #1a73e8); color: var(--calla-selected, #1a73e8); }
g.harm text { font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; }
.calla-staffless g.staff > path, .calla-staffless g.ledgerLines, .calla-staffless g.clef, .calla-staffless g.keySig, .calla-staffless g.meterSig { display: none; }
.calla-name-bg { fill: var(--calla-name-bg, #fff); stroke: currentColor; stroke-width: 14; }
.calla-name { fill: var(--calla-name-color, #000); font-family: system-ui, sans-serif; font-weight: 700; }
[id^="src-"] { cursor: pointer; }
.calla-input { font: inherit; padding: 2px 4px; z-index: 2; }
.calla-toolbar { display: flex; flex-wrap: wrap; gap: 2px; padding: 4px; z-index: 2; background: var(--calla-toolbar-bg, #fff);
  border: 1px solid #ccc; border-radius: 6px; box-shadow: 0 2px 8px #0002; max-width: 92vw; }
.calla-toolbar button { min-width: 40px; min-height: 40px; font-size: 18px; }
`;
