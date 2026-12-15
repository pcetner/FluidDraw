// Keyboard shortcuts. They do nothing while the focus is in a text field.

import { copyParts, pasteParts } from "./part-clipboard";
import { deleteSelection, disarm, fit, selectAll, turnSelection } from "./actions";
import type { App } from "./app";
import type { Chrome } from "./chrome";
import { inTextField } from "./dom";
import type { GestureRunner } from "./gesture";
import { escStep } from "./layout";
import type { LibraryUi } from "./library-ui";
import type { MenusUi } from "./menus-ui";
import { closeMenu, closeWindow, menuIsOpen, windowIsOpen } from "./overlay-ui";
import type { StatesUi } from "./states-ui";
import { endCopy, startCopy } from "./value-actions";

export interface KeyHost {
  readonly chrome: Chrome;
  readonly states: StatesUi;
  readonly library: LibraryUi;
  readonly menus: MenusUi;
}

export function installKeys(app: App, runner: GestureRunner, host: KeyHost): void {
  const { chrome, states, library, menus } = host;
  let parts: ReturnType<typeof copyParts>, pasteOffset = 30;
  const modifier = (e: KeyboardEvent): void => {
    if (e.key !== "Alt" && e.key !== "Shift") return;
    // A pending connection reads the Alt key in canvas.ts.
    if (!runner.running && !app.pending) return;
    runner.modifiers(e.altKey, e.shiftKey);
    if (e.key === "Alt") e.preventDefault(); // or the browser menu takes the focus
  };
  window.addEventListener("keyup", modifier);

  /** Esc closes one thing at a time. */
  function escape(): void {
    if (app.copy && !menuIsOpen() && !windowIsOpen()) { endCopy(app); return; }
    const step = escStep({
      drag: runner.running, menu: menuIsOpen(), window: windowIsOpen(), connection: app.pending !== null,
      armed: app.armed !== null, compare: app.compare !== null, selection: app.selection.size > 0,
    });
    switch (step) {
      case "drag": runner.cancel(); break;
      case "menu": closeMenu(true); break;
      case "window": closeWindow(); break;
      case "connection": app.cancelPending(); break;
      case "armed": disarm(app); break;
      case "compare": states.endCompare(); break;
      case "selection": app.select([]); break;
      case null: disarm(app); break;
    }
  }

  window.addEventListener("keydown", (e) => {
    if (inTextField(e.target) || inTextField(document.activeElement)) return;
    modifier(e);
    const command = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let handled = true;
    if (key === "Escape") {
      escape();
    } else if (menuIsOpen() || windowIsOpen()) {
      handled = false;                       // the keys belong to the menu or to the window
    } else if (runner.running) {
      handled = false;                       // no other command during a drag
    } else if (e.altKey && !command && !e.shiftKey && ["ArrowRight","ArrowLeft","ArrowUp","ArrowDown"].includes(key)) {
      states.step(key === "ArrowRight" || key === "ArrowDown" ? 1 : -1);
    } else if (app.childPath.length && !(key==="f" && !command)) {
      handled=false;
    } else if (command && e.shiftKey && key === "c") {
      handled = startCopy(app);
    } else if (command && key === "z") {
      if (e.shiftKey) app.redo(); else app.undo();
    } else if (command && key === "y") {
      app.redo();
    } else if (app.copy) {
      handled = false;
    } else if (command && !e.shiftKey && key === "c") {
      parts = copyParts(app);
      pasteOffset = 30;
      if (parts) app.message(parts.parts.length === 1 ? "Copied one part." : "Copied "+parts.parts.length+" parts.");
      handled = !!parts;
    } else if (command && !e.shiftKey && key === "v" && parts) {
      if (pasteParts(app,parts,pasteOffset)) pasteOffset += 30;
    } else if (command && key === "a") {
      selectAll(app);
    } else if (command && key === "\\") {
      chrome.toggleBars();
    } else if (command || e.altKey) {
      handled = false;
    } else if (key === "ContextMenu" || (key === "F10" && e.shiftKey)) {
      menus.contextForSelection();
    } else if (key === "[") {
      turnSelection(app, -90);
    } else if (key === "]") {
      turnSelection(app, 90);
    } else if (key === "Delete" || key === "Backspace") {
      deleteSelection(app);
    } else if (key === "f") {
      fit(app, chrome.page);
    } else if (key === "o") {
      states.switchSelection();
    } else if (key === "p") {
      library.toggle();
    } else if (key === "w") {
      if (!app.revisionCompare) chrome.toggleFlow();
    } else if (key === "?") {
      menus.shortcuts();
    } else if (key === "F2") {
      states.renameShown();
    } else if (key >= "1" && key <= "9" && key.length === 1) {
      states.showNumber(Number(key));
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  });

  // A drag cannot finish in a window that lost the pointer.
  window.addEventListener("blur", () => { runner.cancel(); });
}
