"use client";
// React hooks and components for calla: thin wrappers over calla/core, calla/text and calla/notation.
// Written without JSX so the sources run as-is under node --test.
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { parse } from "../core/index.ts";
import type { Diagnostic, Song, Src } from "../core/index.ts";
import { NotationView, play } from "../notation/index.ts";
import type { EditEvent, NotationOptions, Playback, PlayOptions } from "../notation/index.ts";
import { renderChordLyrics, renderLyrics, selectInText } from "../text/index.ts";
import type { TextOptions } from "../text/index.ts";

/** Parses the source text; parses again only when the text changes. */
export function useSong(source: string): { song: Song; diagnostics: Diagnostic[] } {
  return useMemo(() => parse(source), [source]);
}

type ViewProps = {
  song: Song;
  /** source range to highlight, e.g. the editor cursor or the note being played */
  selected?: Src | null;
  /** a click on a note, chord or syllable: its position in the source text */
  onSelect?: (src: Src) => void;
  className?: string;
};

export type TextViewProps = ViewProps & TextOptions;

function textView(render: (song: Song, opts: TextOptions) => string) {
  return function TextView({ song, selected = null, onSelect, className, ...options }: TextViewProps) {
    const ref = useRef<HTMLDivElement>(null);
    const optionsKey = JSON.stringify(options);
    const html = useMemo(() => render(song, options), [song, optionsKey]);
    useEffect(() => {
      if (ref.current) selectInText(ref.current, selected);
    }, [html, selected?.from, selected?.to]);
    const onClick = onSelect && ((e: MouseEvent) => {
      const el = (e.target as Element).closest<HTMLElement>("[data-from]");
      if (el) onSelect({ from: Number(el.dataset.from), to: Number(el.dataset.to) });
    });
    return createElement("div", { ref, className, onClick, dangerouslySetInnerHTML: { __html: html } });
  };
}

/** View 5: lyrics with chords above the syllables. Styles: `css` from calla/text. */
export const ChordLyrics = textView(renderChordLyrics);
/** View 4: lyrics only, with part labels. Styles: `css` from calla/text. */
export const Lyrics = textView(renderLyrics);

export type NotationProps = ViewProps & NotationOptions & {
  /** with `editable`: a change request; apply it with editText() from calla/core */
  onEdit?: (e: EditEvent) => void;
};

/** Notation views (`view`: "chords" | "leadsheet" | "chart"; with "chords", `chords`, `lyrics` and `tab` show or hide
 * chord names, lyrics and tablature). Needs verovio; renders nothing on the server. */
export function Notation({ song, selected = null, onSelect, onEdit, className, ...options }: NotationProps) {
  const ref = useRef<HTMLDivElement>(null);
  const view = useRef<NotationView | null>(null);
  const handlers = useRef({ onSelect, onEdit });
  handlers.current = { onSelect, onEdit };
  const optionsKey = JSON.stringify(options);
  useEffect(() => {
    const v = new NotationView(ref.current!, options);
    v.on("select", (e) => handlers.current.onSelect?.(e.src));
    v.on("edit", (e) => handlers.current.onEdit?.(e));
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
  }, [optionsKey]);
  useEffect(() => {
    void view.current?.setSong(song);
  }, [song, optionsKey]);
  useEffect(() => {
    view.current?.select(selected);
  }, [selected?.from, selected?.to, optionsKey]);
  return createElement("div", { ref, className });
}

/** Playback with Web Audio. Call `toggle` from a click (browsers start audio only after a user gesture). */
export function usePlayback(song: Song, options: Omit<PlayOptions, "onPlay"> = {}) {
  const [playing, setPlaying] = useState(false);
  /** the note sounding now, e.g. for `selected` on a view */
  const [current, setCurrent] = useState<Src | null>(null);
  const playback = useRef<Playback | null>(null);
  const stop = useCallback(() => playback.current?.stop(), []);
  useEffect(() => stop, [stop]);
  const optionsKey = JSON.stringify(options);
  const toggle = useCallback(() => {
    if (playback.current) return stop();
    setPlaying(true);
    playback.current = play(song, {
      ...options,
      onPlay: (src) => {
        setCurrent(src);
        if (src) return;
        playback.current = null;
        setPlaying(false);
      },
    });
  }, [song, optionsKey, stop]);
  return { playing, current, toggle, stop };
}
