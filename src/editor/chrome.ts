// The top bar, the messages, the empty-page hint, the shortcuts list and the colour theme.

import { deleteSelection, fit, turnSelection } from "./actions";
import type { App } from "./app";

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page has no element with the id "${id}".`);
  return node as T;
}

const MESSAGE_MS = 2600;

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

  // Theme: follows the system until the button is used.
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const theme = byId<HTMLButtonElement>("theme");
  const isDark = (): boolean => (root.dataset.theme ? root.dataset.theme === "dark" : system.matches);
  const labelTheme = (): void => {
    const next = isDark() ? "light" : "dark";
    theme.textContent = next === "dark" ? "Dark" : "Light";
    theme.title = `Use ${next} colours`;
    theme.setAttribute("aria-label", `Use ${next} colours`);
  };
  theme.addEventListener("click", () => { root.dataset.theme = isDark() ? "light" : "dark"; labelTheme(); });
  system.addEventListener("change", labelTheme);
  labelTheme();

  // Button states and the hint follow the document on every frame.
  const hint = byId("hint");
  app.draw(() => {
    undo.disabled = !app.canUndo;
    redo.disabled = !app.canRedo;
    remove.disabled = app.selection.size === 0;
    turn.disabled = app.selected().parts.length === 0;
    const empty = app.doc.parts.length + app.doc.junctions.length + app.doc.lines.length === 0;
    hint.hidden = !empty || app.busy || app.preview !== null;
    hint.textContent = app.armed ? "Click the page to place the part. Press Esc to stop." : "Drag a part from the right onto the page.";
    stage.classList.toggle("armed", app.armed !== null);
  });
}
