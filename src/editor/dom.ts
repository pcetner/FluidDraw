// Small helpers for the markup of the page.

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

/** Give the focus back to the element with the same `data-key` after `node` was filled again. */
export function keepFocus(node: Element, fill: () => void): void {
  const key = focusIn(node)?.dataset.key;
  fill();
  if (key === undefined) return;
  for (const item of node.querySelectorAll<HTMLElement>("[data-key]")) if (item.dataset.key === key) { item.focus(); return; }
}
