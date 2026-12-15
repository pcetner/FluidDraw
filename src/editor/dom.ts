// Small helpers for the markup of the page.

import { estimateWidth } from "../core/labels";

// Measure drawing labels and note text in the font of the page.
let pen: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
export function textWidth(text: string, size: number, weight: 400 | 600 = 400): number {
  if (pen === undefined) {
    pen = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    if (pen) void document.fonts?.ready.then(() => widths.clear());
  }
  if (!pen) return estimateWidth(text, size);
  const key = `${weight} ${text}`;
  let em = widths.get(key);
  if (em === undefined) {
    pen.font = `${weight} 100px ${getComputedStyle(document.documentElement).getPropertyValue("--sans") || "sans-serif"}`;
    em = pen.measureText(text).width / 100;
    widths.set(key, em);
  }
  return em * size;
}

export function byId<T extends Element = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page has no element with the id "${id}".`);
  return node as unknown as T;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function button(className: string, text = "", help = ""): HTMLButtonElement {
  const node = element("button", className, text);
  node.type = "button";
  if (help) node.title = help;
  return node;
}

/** True if the keyboard writes into this element, so a shortcut must not fire. */
export function inTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement || target.isContentEditable;
}

/** The element that has the keyboard focus, if it is inside `node`. */
export function focusIn(node: Element): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && node.contains(active) ? active : null;
}

/** A change on blur can request a redraw while the pointer is still down.
 * Keep the pressed control in the document until its click has run. */
export function afterPanelClick(roots: HTMLElement[], render: () => void): () => void {
  let pressed = false, pending = false;
  const press = () => {
    if (pressed) return;
    pressed = true;
    const gesture = new AbortController();
    const release = () => {
      gesture.abort();
      pressed = false;
      if (pending) { pending = false; requestAnimationFrame(update); }
    };
    for (const event of ["pointerup","pointercancel","click","blur"])
      window.addEventListener(event, release, {capture:event !== "blur", signal:gesture.signal});
  };
  for (const root of roots) root.addEventListener("pointerdown", press, true);
  function update() {
    if (pressed) pending = true;
    else render();
  }
  return update;
}

/** Keep the browser's chosen Tab or click destination through a panel redraw. */
export function keepFocus(root: Element, render: () => void): void {
  const active = focusIn(root);
  if (!active) { render(); return; }
  const selector = "input,textarea,select,button,summary,a[href],[tabindex]";
  const label = (el: HTMLElement) => el.dataset.key || el.id || [el.tagName, el.getAttribute("aria-label") ?? el.title,
    el.matches("button,summary,a") ? el.textContent : ""].join("|");
  const key = label(active);
  const matches = () => [...root.querySelectorAll<HTMLElement>(selector)].filter(el => label(el) === key);
  const index = matches().indexOf(active);
  const field = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
  const start = field?.selectionStart, end = field?.selectionEnd, direction = field?.selectionDirection;
  render();
  if (document.activeElement !== document.body) return;
  const next = matches()[index];
  next?.focus({preventScroll:true});
  if (start != null && end != null && (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement))
    next.setSelectionRange(start,end,direction ?? "none");
}
