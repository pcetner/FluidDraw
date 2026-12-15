// Keeps the elements that did not change from one frame to the next, so the browser does its work only for the changes.

import { svg } from "./symbol";

type Attributes = Record<string, string | number>;

/** Makes `layer` hold exactly `nodes`, in this order. An element that is in its place does not move. */
export function place(layer: Element, nodes: readonly Element[]): void {
  const kept = new Set(nodes);
  // To remove a thousand elements one by one takes the browser much longer than to replace them all.
  let gone = 0;
  for (const node of layer.children) if (!kept.has(node)) gone++;
  if (gone > 200) { layer.replaceChildren(...nodes); return; }
  let at = layer.firstElementChild;
  for (const node of nodes) {
    while (at && !kept.has(at)) { const next = at.nextElementSibling; at.remove(); at = next; }
    // One element that moved to a later place must not make all the others move.
    if (at && at !== node && at.nextElementSibling === node) { at.remove(); at = node; }
    if (at === node) at = at.nextElementSibling; else layer.insertBefore(node,at);
  }
  while (at) { const next = at.nextElementSibling; at.remove(); at = next; }
}

/** Draws elements. An element with the attributes and the text of one in the last frame is that element. Only its class can change. */
export class Pen {
  private last = new Map<string, SVGElement[]>();
  private next = new Map<string, SVGElement[]>();

  /** Starts a frame. */
  start(): void { this.last = this.next; this.next = new Map(); }

  draw(name: keyof SVGElementTagNameMap, {class: names = "", ...attrs}: Attributes, text = ""): SVGElement {
    const key = name + JSON.stringify(attrs) + text;
    let node = this.last.get(key)?.shift();
    if (!node) { node = svg(name,attrs); if (text) node.textContent = text; }
    if (node.getAttribute("class") !== names) node.setAttribute("class",String(names));
    const same = this.next.get(key);
    if (same) same.push(node); else this.next.set(key,[node]);
    return node;
  }
}
