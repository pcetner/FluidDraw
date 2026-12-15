// Keyboard shortcuts. They do nothing while the focus is in a text field.

import { makeSection } from "./section-actions";
import { copySelection, duplicateSection, paste } from "./clipboard";
import { deleteSelection, disarm, fit, flipSelection, selectAll, turnSelection } from "./actions";
import { chord, commandFor } from "./commands";
import type { Command } from "./commands";
import type { FilesUi } from "./drawings-ui";
import type { installChildren } from "./child-ui";
import { options } from "./options";
import { openOptions } from "./options-ui";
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
  readonly files: FilesUi;
  readonly children: ReturnType<typeof installChildren>;
  revision(): void;
  readonly chrome: Chrome;
  readonly states: StatesUi;
  readonly library: LibraryUi;
  readonly menus: MenusUi;
}

type DrawingId = Extract<Command,{scope:"drawing"}>["id"];
type Handler = () => void | boolean;

export function drawingHandlers(app: App, host: KeyHost, cancel: Handler): Record<DrawingId,Handler> {
  const {chrome,states,library,menus,files,children} = host;
  return {
    cancel, options:openOptions, shortcuts:menus.shortcuts, find:children.find, fit:() => fit(app,chrome.page),
    library:library.toggle, flow:chrome.toggleFlow, bars:chrome.toggleBars,
    open:files.openFile, download:files.download, revision:host.revision, child:children.openSelected,
    undo:() => app.undo(), redo:() => app.redo(), "select-all":() => selectAll(app), delete:() => deleteSelection(app),
    "turn-left":() => turnSelection(app,-90), "turn-right":() => turnSelection(app,90),
    "flip-horizontal":() => flipSelection(app,"horizontal"), "flip-vertical":() => flipSelection(app,"vertical"),
    context:menus.contextForSelection, "copy-line-data":() => startCopy(app),
    "copy-parts":() => copySelection(app),
    "make-section":() => makeSection(app),
    "duplicate-section":() => duplicateSection(app),
    "paste-parts":() => paste(app),
    switch:states.switchSelection, rename:states.renameShown,
    "next-state":() => states.step(1), "previous-state":() => states.step(-1),
    "state-1":() => states.showNumber(1),
    "state-2":() => states.showNumber(2),
    "state-3":() => states.showNumber(3),
    "state-4":() => states.showNumber(4),
    "state-5":() => states.showNumber(5),
    "state-6":() => states.showNumber(6),
    "state-7":() => states.showNumber(7),
    "state-8":() => states.showNumber(8),
    "state-9":() => states.showNumber(9),
    "follow-Left":() => children.follow([-1,0]), "follow-Right":() => children.follow([1,0]),
    "follow-Up":() => children.follow([0,-1]), "follow-Down":() => children.follow([0,1]),
  };
}

export function installKeys(app: App, runner: GestureRunner, host: KeyHost): void {
  const handlers = drawingHandlers(app,host,() => { if (!host.children.cancelPlacement()) escape(); });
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
      case "compare": host.states.endCompare(); break;
      case "selection": app.select([]); break;
      case null: disarm(app); break;
    }
  }

  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
    const field = inTextField(e.target) || inTextField(document.activeElement);
    if (!field) modifier(e);
    if (e.key === "Escape" && !field && (windowIsOpen() || menuIsOpen())) {
      escape();
      e.preventDefault(); return;
    }
    const c = commandFor("drawing",chord(e),options.get().bindings);
    if (!c || c.scope !== "drawing") return;
    const id = c.id, modified = e.ctrlKey || e.metaKey;
    if (field && modified && id === "options" && !windowIsOpen() && !menuIsOpen()) {
      e.preventDefault(); openOptions(); return;
    }
    if (field || windowIsOpen() || menuIsOpen()) {
      // A modified Find shortcut also selects the text in the open Find field.
      if (modified && id === "find" && (!windowIsOpen() || document.body.classList.contains("find-open"))) {
        e.preventDefault(); host.children.find();
      } else if (modified && (id === "open" || id === "download" || id === "find")) e.preventDefault();
      return;
    }
    if ((runner.running && id !== "cancel") || document.body.classList.contains("loading")) return;
    if ((e.key === "Enter" || e.key === " ") && e.target instanceof Element && e.target.closest("button,summary,a,svg text")) return;
    if (e.repeat && ["open","download","revision"].includes(id)) { e.preventDefault(); return; }
    if (app.childPath.length && !c.when.child || app.copy && !c.when.copying || app.revisionCompare && !c.when.review) return;
    if (handlers[id]() !== false) e.preventDefault();
  });

  // A drag cannot finish in a window that lost the pointer.
  window.addEventListener("blur", () => { runner.cancel(); });
}
