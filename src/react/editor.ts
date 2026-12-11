"use client";
// <CallaEditor>: a controlled CodeMirror editor for .calla text. Needs @codemirror/state and @codemirror/view.
import { Annotation } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createElement, useEffect, useRef } from "react";
import { calla } from "../codemirror/index.ts";
import type { Src } from "../core/index.ts";

export type CallaEditorProps = {
  value: string;
  onChange?: (value: string) => void;
  /** source range to select, e.g. a clicked note; the editor scrolls to it without taking focus */
  selected?: Src | null;
  /** the cursor or selection moved (by the user) */
  onSelect?: (src: Src) => void;
  /** extra CodeMirror extensions, e.g. basicSetup from "codemirror"; read once, on mount */
  extensions?: Extension[];
  className?: string;
};

/** Marks transactions that come from props, so they are not reported back through onChange/onSelect. */
const fromProps = Annotation.define<boolean>();

export function CallaEditor({ value, onChange, selected = null, onSelect, extensions = [], className }: CallaEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onSelect });
  handlers.current = { onChange, onSelect };

  useEffect(() => {
    const v = new EditorView({
      parent: ref.current!,
      doc: value,
      extensions: [
        extensions,
        calla(),
        EditorView.updateListener.of((u) => {
          if (u.transactions.some((tr) => tr.annotation(fromProps))) return;
          if (u.docChanged) handlers.current.onChange?.(u.state.doc.toString());
          if (u.selectionSet) {
            const { from, to } = u.state.selection.main;
            handlers.current.onSelect?.({ from, to });
          }
        }),
      ],
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
  }, []);

  // A new value from outside (e.g. an edit in the notation): apply only the changed middle part,
  // so the cursor stays put and the change is one undo step.
  useEffect(() => {
    const v = view.current;
    const old = v?.state.doc.toString();
    if (!v || old === undefined || old === value) return;
    let start = 0;
    while (start < old.length && start < value.length && old[start] === value[start]) start++;
    let end = 0;
    while (end < old.length - start && end < value.length - start && old[old.length - 1 - end] === value[value.length - 1 - end]) end++;
    v.dispatch({ changes: { from: start, to: old.length - end, insert: value.slice(start, value.length - end) }, annotations: fromProps.of(true) });
  }, [value]);

  useEffect(() => {
    const v = view.current;
    if (!v || !selected) return;
    const { from, to } = v.state.selection.main;
    if (from === selected.from && to === selected.to) return;
    const max = v.state.doc.length;
    v.dispatch({
      selection: { anchor: Math.min(selected.from, max), head: Math.min(selected.to, max) },
      scrollIntoView: true,
      annotations: fromProps.of(true),
    });
  }, [selected?.from, selected?.to]);

  return createElement("div", { ref, className });
}
