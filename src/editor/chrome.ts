// The top bar, the messages, the empty-page hint, the shortcuts list and the colour theme.

import { deleteSelection, fit, turnSelection } from "./actions";
import type { App } from "./app";

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page has no element with the id "${id}".`);
  return node as T;
}

const MESSAGE_MS = 2600;
const THEME_KEY = "fluiddraw-theme";

export function installChrome(app: App, stage: HTMLElement): void {
  const undo = byId<HTMLButtonElement>("undo"), redo = byId<HTMLButtonElement>("redo");
  const turn = byId<HTMLButtonElement>("turn"), remove = byId<HTMLButtonElement>("delete");
  undo.addEventListener("click", () => app.undo());
  redo.addEventListener("click", () => app.redo());
  turn.addEventListener("click", () => turnSelection(app, 90));
  remove.addEventListener("click", () => deleteSelection(app));
  byId("fit").addEventListener("click", () => fit(app, stage));

  // Messages
  const toast = byId("toast");
  let timer = 0;
  app.message = (text) => {
    toast.textContent = text;
    toast.hidden = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { toast.hidden = true; }, MESSAGE_MS);
  };

  // Shortcuts list
  const shortcuts = byId("shortcuts"), shortcutsButton = byId<HTMLButtonElement>("shortcuts-button");
  const showShortcuts = (on: boolean): void => {
    shortcuts.hidden = !on;
    shortcutsButton.setAttribute("aria-expanded", String(on));
  };
  shortcutsButton.addEventListener("click", () => showShortcuts(shortcuts.hasAttribute("hidden")));
  byId("shortcuts-close").addEventListener("click", () => showShortcuts(false));

  // Theme: dark until the button is used. The browser keeps the choice.
  const root = document.documentElement;
  const theme = byId<HTMLButtonElement>("theme");
  const isDark = (): boolean => root.dataset.theme !== "light";
  const setTheme = (dark: boolean): void => {
    root.dataset.theme = dark ? "dark" : "light";
    const next = dark ? "light" : "dark";
    theme.textContent = dark ? "Light" : "Dark";
    theme.title = `Use ${next} colours`;
    theme.setAttribute("aria-label", `Use ${next} colours`);
  };
  let saved: string | null = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* storage is off: use dark */ }
  setTheme(saved !== "light");
  theme.addEventListener("click", () => {
    setTheme(!isDark());
    try { localStorage.setItem(THEME_KEY, isDark() ? "dark" : "light"); } catch { /* the choice lasts until a reload */ }
  });

  // Button states and the hint follow the document on every frame.
  const hint = byId("hint");
  app.draw(() => {
    undo.disabled = !app.canUndo;
    redo.disabled = !app.canRedo;
    remove.disabled = app.selection.size === 0;
    turn.disabled = app.selected().parts.length === 0;
    const empty = app.doc.parts.length + app.doc.junctions.length + app.doc.lines.length === 0;
    // A pending connection shows its hint on a page with parts too.
    hint.hidden = app.pending === null && (!empty || app.busy || app.preview !== null);
    hint.textContent = app.pending ? "Click another dot or a line to connect. Press Esc to stop."
      : app.armed ? "Click the page to place the part. Press Esc to stop."
      : "Drag a part from the right onto the page.";
    hint.classList.toggle("status", app.pending !== null);
    stage.classList.toggle("armed", app.armed !== null);
  });
}
