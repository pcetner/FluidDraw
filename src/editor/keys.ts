// Keyboard shortcuts. They do nothing while the focus is in a text field.

import { deleteSelection, disarm, fit, selectAll, turnSelection } from "./actions";
import type { App } from "./app";
import type { GestureRunner } from "./gesture";

function inTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement || target.isContentEditable;
}

export function installKeys(app: App, runner: GestureRunner, stage: HTMLElement): void {
  const modifier = (e: KeyboardEvent): void => {
    if (e.key !== "Alt" && e.key !== "Shift") return;
    // A pending connection reads the Alt key in canvas.ts.
    if (!runner.running && !app.pending) return;
    runner.modifiers(e.altKey, e.shiftKey);
    if (e.key === "Alt") e.preventDefault(); // or the browser menu takes the focus
  };
  window.addEventListener("keyup", modifier);

  window.addEventListener("keydown", (e) => {
    modifier(e);
    if (inTextField(e.target)) return;
    const command = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let handled = true;
    if (key === "Escape") {
      if (!runner.cancel() && !app.cancelPending()) disarm(app);
    } else if (runner.running) {
      handled = false;                       // no other command during a drag
    } else if (command && key === "z") {
      if (e.shiftKey) app.redo(); else app.undo();
    } else if (command && key === "y") {
      app.redo();
    } else if (command && key === "a") {
      selectAll(app);
    } else if (command || e.altKey) {
      handled = false;
    } else if (key === "[") {
      turnSelection(app, -90);
    } else if (key === "]") {
      turnSelection(app, 90);
    } else if (key === "Delete" || key === "Backspace") {
      deleteSelection(app);
    } else if (key === "f") {
      fit(app, stage);
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  });

  // A drag cannot finish in a window that lost the pointer.
  window.addEventListener("blur", () => { runner.cancel(); });
}
