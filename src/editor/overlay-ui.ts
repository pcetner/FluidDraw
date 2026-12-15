// Menus and windows: the things that open over the page and close again.
// One menu and one window can be open at a time. A menu moves with the arrow
// keys, closes with Esc, and gives the focus back to the button that opened it.

import type { Role, Vec } from "../core/model";
import { button, byId, element, focusIn } from "./dom";
import { icon, iconButton } from "./icons";
import type { Side } from "./layout";
import { placeMenu } from "./layout";
import type { Entry } from "./menu-model";

// -------------------------------------------------------- shared controls

export interface SegChoice { readonly id: string; readonly label: string; readonly role?: Role | null; readonly current: boolean; readonly help?: string }

/** A row of buttons of which one is pressed. `key` makes the buttons findable after the row is drawn again. */
export function seg(label: string, choices: readonly SegChoice[], pick: (id: string) => void, key = label): HTMLDivElement {
  const row = element("div", "seg");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", label);
  for (const choice of choices) {
    const node = button("", "", choice.help ?? "");
    node.dataset.key = `${key} ${choice.id}`;
    node.setAttribute("aria-pressed", String(choice.current));
    if (choice.role) node.append(element("i", `sw ${choice.role}`));
    node.append(choice.label);
    node.addEventListener("click", () => pick(choice.id));
    row.append(node);
  }
  return row;
}

// ------------------------------------------------------------------ menus

export interface MenuOptions {
  /** The button that opens the menu, or the place of the pointer in the window. */
  readonly anchor: HTMLElement | Vec;
  /** The element that the menu is placed against, if it is not the button. */
  readonly under?: HTMLElement;
  readonly side: Side;
  readonly width: number;
  /** The name of the menu for a screen reader. */
  readonly label: string;
  /**
   * True for a menu that the mouse opened at the pointer. The menu itself
   * gets the keyboard focus, and no line has the focus ring until the first
   * arrow key: a ring would look like a choice that the user made.
   */
  readonly quiet?: boolean;
  /** Put the content into the menu. It runs again on `refresh`. */
  fill(node: HTMLElement, menu: Menu): void;
}

export interface Menu {
  readonly node: HTMLElement;
  /** Close the menu. With `focus`, the button that opened it gets the focus back. */
  close(focus?: boolean): void;
  /** Draw the content again, for example after the list behind it changed. */
  refresh(): void;
  /** Move the focus to the first line. */
  focusFirst(): void;
}

let openMenuState: { menu: Menu; anchor: HTMLElement | Vec } | null = null;

export const menuIsOpen = (): boolean => openMenuState !== null;

/** Close the open menu. Returns true if a menu was open. */
export function closeMenu(focus = false): boolean {
  if (!openMenuState) return false;
  openMenuState.menu.close(focus);
  return true;
}

/** The lines of a menu that can have the focus. */
const stops = (node: HTMLElement): HTMLElement[] =>
  [...node.querySelectorAll<HTMLElement>('button:not(:disabled), input, a[href], [role="dialog"] select:not(:disabled), [role="dialog"] [tabindex="0"]')].filter((item) => item.offsetParent !== null);

/** The row of a line: lines with the same row are side by side, and the arrow keys left and right move between them. */
const rowOf = (item: HTMLElement): HTMLElement => item.closest<HTMLElement>("[data-row], .seg") ?? item;

function moveFocus(node: HTMLElement, key: string): boolean {
  const all = stops(node);
  if (all.length === 0) return false;
  const now = focusIn(node);
  const index = now ? all.indexOf(now) : -1;
  if (key === "Home") { all[0]!.focus(); return true; }
  if (key === "End") { all[all.length - 1]!.focus(); return true; }
  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (!now) return false;
    const row = all.filter((item) => rowOf(item) === rowOf(now));
    if (row.length < 2) return false;
    const at = row.indexOf(now) + (key === "ArrowRight" ? 1 : -1);
    row[(at + row.length) % row.length]!.focus();
    return true;
  }
  if (key !== "ArrowDown" && key !== "ArrowUp") return false;
  // Down and up go to the first line of the next or the previous row.
  const firsts = all.filter((item, i) => i === 0 || rowOf(all[i - 1]!) !== rowOf(item));
  const current = now ? firsts.findIndex((item) => rowOf(item) === rowOf(now)) : -1;
  const next = index === -1 ? (key === "ArrowDown" ? 0 : firsts.length - 1)
    : (current + (key === "ArrowDown" ? 1 : -1) + firsts.length) % firsts.length;
  // In a row of choices, the pressed one gets the focus.
  const target = firsts[next]!;
  const pressed = all.find((item) => rowOf(item) === rowOf(target) && item.getAttribute("aria-pressed") === "true");
  (pressed ?? target).focus();
  return true;
}

/**
 * Open a menu. A second call for the button of the open menu closes it, so
 * the button works as a switch. Returns null in that case.
 */
export function openMenu(options: MenuOptions): Menu | null {
  const same = openMenuState !== null && options.anchor instanceof HTMLElement && openMenuState.anchor === options.anchor;
  closeMenu(same);
  if (same) return null;
  const layer = byId("layer");
  const anchor = options.anchor;
  const opener = anchor instanceof HTMLElement ? anchor : null;
  const node = element("div", "float menu");
  node.setAttribute("role", "menu");
  node.setAttribute("aria-label", options.label);
  node.style.width = `${options.width}px`;

  const place = (): void => {
    const box = (options.under ?? opener)?.getBoundingClientRect() ?? null;
    const from = box ? { x: box.left, y: box.top, w: box.width, h: box.height } : { x: (anchor as Vec)[0], y: (anchor as Vec)[1], w: 0, h: 0 };
    const at = placeMenu(from, { w: node.offsetWidth, h: node.offsetHeight }, { w: window.innerWidth, h: window.innerHeight }, options.side);
    node.style.left = `${at[0]}px`;
    node.style.top = `${at[1]}px`;
  };

  let closed = false;
  const menu: Menu = {
    node,
    close(focus = false) {
      if (closed) return;
      closed = true;
      openMenuState = null;
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onResize);
      opener?.setAttribute("aria-expanded", "false");
      const held = focusIn(node), had = held !== null;
      // A text field saves its text when it loses the focus. Not every browser says so when the field is removed.
      held?.blur();
      node.remove();
      if (opener && (focus || had) && opener.isConnected) opener.focus();
    },
    refresh() {
      if (closed) return;
      const key = focusIn(node)?.dataset.key;
      const scroll = node.scrollTop;
      node.replaceChildren();
      options.fill(node, menu);
      node.scrollTop = scroll;
      place();
      if (key !== undefined) {
        const again = [...node.querySelectorAll<HTMLElement>("[data-key]")].find((item) => item.dataset.key === key);
        (again ?? stops(node)[0])?.focus();
      }
    },
    focusFirst() {
      const all = stops(node);
      (all.find((item) => item.getAttribute("aria-pressed") === "true" || item.getAttribute("aria-current") === "true" || item.getAttribute("aria-checked") === "true") ?? all[0])?.focus();
    },
  };
  const outside = (e: PointerEvent): void => {
    if (!(e.target instanceof Node)) return;
    if (node.contains(e.target)) return;
    // A press on the button of the menu closes it in the click of the button.
    if (opener?.contains(e.target)) return;
    menu.close();
  };
  const onResize = (): void => menu.close();

  node.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); menu.close(true); return; }
    // A text field in the menu keeps its own keys.
    if (e.target instanceof HTMLInputElement) return;
    if (moveFocus(node, e.key)) { e.preventDefault(); e.stopPropagation(); }
  });
  node.addEventListener("contextmenu", (e) => e.preventDefault());

  options.fill(node, menu);
  layer.append(node);
  place();
  opener?.setAttribute("aria-expanded", "true");
  openMenuState = { menu, anchor };
  document.addEventListener("pointerdown", outside, true);
  window.addEventListener("resize", onResize);
  window.addEventListener("blur", onResize);
  if (options.quiet) { node.tabIndex = -1; node.focus(); } else menu.focusFirst();
  return menu;
}

/** One line of a menu: an icon, a label, and the shortcut at the right edge. */
export function menuLine(label: string, options: { icon?: Parameters<typeof icon>[0]; keys?: string; help?: string; key?: string } = {}): HTMLButtonElement {
  const node = button("", "", options.help ?? "");
  node.setAttribute("role", "menuitem");
  node.dataset.key = options.key ?? label;
  if (options.icon) node.append(icon(options.icon));
  node.append(element("span", "", label));
  if (options.keys) node.append(element("kbd", "", options.keys));
  return node;
}

/** Fill a menu from a list of menu-model.ts. A choice runs its command and closes the menu. */
export function fillMenu(node: HTMLElement, menu: Menu, entries: readonly Entry[], back?: () => void): void {
  if (back) {
    const line = menuLine("Back", { icon: "left" });
    line.addEventListener("click", back);
    node.append(line, element("hr"));
  }
  for (const entry of entries) {
    switch (entry.kind) {
      case "separator": node.append(element("hr")); break;
      case "heading": node.append(element("p", "menu-heading", entry.text)); break;
      case "note": node.append(element("p", "note", entry.text)); break;
      case "choices": {
        const box = element("div", "menu-choices");
        box.append(seg(entry.label, entry.choices.map((choice) => ({ ...choice, help: `${entry.label}: ${choice.label}` })), (id) => {
          menu.close(true);
          entry.choices.find((choice) => choice.id === id)?.run();
        }));
        node.append(box);
        break;
      }
      case "item": {
        const line = menuLine(entry.label, { icon: entry.icon, keys: entry.keys, help: entry.help, key: entry.id });
        line.disabled = entry.disabled === true;
        if (entry.items) {
          line.append(icon("right", true));
          line.setAttribute("aria-haspopup", "menu");
          line.addEventListener("click", () => {
            const again = (): void => { node.replaceChildren(); fillMenu(node, menu, entries, back); menu.focusFirst(); };
            node.replaceChildren();
            fillMenu(node, menu, entry.items!, again);
            // The second list can be longer: keep the menu inside the window.
            const box = node.getBoundingClientRect();
            const over = box.bottom - (window.innerHeight - 10);
            if (over > 0) node.style.top = `${Math.max(10, box.top - over)}px`;
            stops(node)[1]?.focus();
          });
        } else {
          line.addEventListener("click", () => { menu.close(true); entry.run?.(); });
        }
        node.append(line);
        break;
      }
    }
  }
}

// ---------------------------------------------------------------- windows

export interface WindowOptions {
  /** A window inside a full-page modal keeps the underlying drawing settings open. */
  readonly parent?: HTMLElement;
  readonly title: string;
  /** The widest that the window gets, in pixels. */
  readonly width: number;
  readonly body: readonly Node[];
  readonly footer?: readonly Node[];
  /** Runs after the window closed. */
  readonly closed?: () => void;
}

export interface Win { readonly node: HTMLElement; close(): void }

let openWin: Win | null = null;

export const windowIsOpen = (): boolean => openWin !== null;

/** Close the open window. Returns true if a window was open. */
export function closeWindow(): boolean {
  if (!openWin) return false;
  openWin.close();
  return true;
}

/** Open a window in the middle of the page. The page behind it is dim and does not take clicks. */
export function openWindow(options: WindowOptions): Win {
  closeMenu();
  const previous = options.parent ? openWin : null;
  if (!options.parent) closeWindow();
  const active = document.activeElement;
  const before = active instanceof HTMLElement || active instanceof SVGElement ? active : null;
  const shade = element("div", "shade");
  const node = element("div", "float window");
  node.setAttribute("role", "dialog");
  node.setAttribute("aria-modal", "true");
  node.setAttribute("aria-label", options.title);
  node.style.setProperty("--w", `${options.width}px`);
  const header = element("header");
  const close = iconButton("close", "Close (Esc)");
  header.append(element("h3", "", options.title), close);
  const body = element("div", "body");
  body.append(...options.body);
  node.append(header, body);
  if (options.footer) {
    const footer = element("footer");
    footer.append(...options.footer);
    node.append(footer);
  }
  shade.append(node);
  let closed = false;
  const win: Win = {
    node,
    close() {
      if (closed) return;
      closed = true;
      openWin = previous;
      shade.remove();
      if (before?.isConnected) before.focus();
      options.closed?.();
    },
  };
  close.addEventListener("click", () => win.close());
  shade.addEventListener("pointerdown", (e) => { if (e.target === shade) win.close(); });
  // The focus stays in the window.
  node.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const all = stops(node);
    const first = all[0], last = all[all.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && (document.activeElement === first || document.activeElement === node)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  (options.parent ?? byId("layer")).append(shade);
  openWin = win;
  // The main button of the window gets the focus. A window without buttons gets the focus itself, and Tab goes to its first control.
  node.tabIndex = -1;
  (options.footer ? stops(node).at(-1) ?? node : node).focus();
  return win;
}
