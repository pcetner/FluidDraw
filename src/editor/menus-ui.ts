// The main menu, the right-click menu, the shortcuts window, and the two
// buttons of an empty drawing. The lists are in menu-model.ts. This file
// opens them at the right place.

import type { Part, Vec } from "../core/model";
import { partBounds } from "../core/geometry";
import { findPart } from "../core/model";
import { fit } from "./actions";
import type { App } from "./app";
import type { Chrome } from "./chrome";
import { byId, element } from "./dom";
import type { FilesUi } from "./drawings-ui";
import type { Pointer } from "./gesture";
import type { Hit } from "./hit";
import { freeCentre } from "./layout";
import type { Target } from "./menu-model";
import { SHORTCUTS, contextMenu, mainMenu, selectFor, targetOf } from "./menu-model";
import { fillMenu, openMenu, openWindow } from "./overlay-ui";
import { middleOf } from "./selection-actions";
import type { StatesUi } from "./states-ui";
import { openSettings } from "./settings-ui";
import { toPage, toScreen } from "./view";

export interface MenusUi {
  /** A right-click on the drawing. */
  context(hit: Hit, pointer: Pointer): void;
  /** The menu key: the menu of the selection, at the selected part. */
  contextForSelection(): void;
  /** The ? key. */
  shortcuts(): void;
}

export function installMenus(app: App, stage: HTMLElement, chrome: Chrome, files: FilesUi, states: StatesUi): MenusUi {
  function shortcuts(): void {
    const list = element("dl", "keys");
    for (const [what, keys] of SHORTCUTS) {
      const row = element("div");
      row.append(element("dt", "", what), element("dd", "", keys));
      list.append(row);
    }
    openWindow({ title: "Shortcuts", width: 560, body: [list] });
  }

  const brand = byId<HTMLButtonElement>("brand");
  brand.addEventListener("click", () => {
    openMenu({
      anchor: brand, side: "below", width: 230, label: "Main menu",
      fill: (node, menu) => fillMenu(node, menu, mainMenu({
        newDrawing: files.newDrawing,
        openFile: files.openFile,
        settings: () => openSettings(app),
        shortcuts,
        theme: chrome.toggleTheme,
        dark: chrome.dark(),
        names: chrome.toggleNames,
        namesShown: app.showNames,
      })),
    });
  });

  byId("empty-open").addEventListener("click", files.openFile);
  byId("empty-sample").addEventListener("click", files.openSample);

  /** The point in the window at the upper right corner of a part, with a small gap. */
  function beside(part: Part): Vec {
    const b = partBounds(part), r = stage.getBoundingClientRect();
    const at = toScreen(app.view, [b.x1, b.y0]);
    return [at[0] + r.left + 8, at[1] + r.top];
  }

  /** `quiet`: the mouse opened the menu, so no line has the focus ring yet. */
  function open(target: Target, client: Vec, page: Vec, quiet = false): void {
    selectFor(app, target);
    const label = target.kind === "empty" ? "Menu for the drawing" : `Menu for the selected ${target.kind}`;
    openMenu({
      anchor: client, side: "at", width: 236, label, quiet,
      fill: (node, menu) => fillMenu(node, menu, contextMenu(app, target, page, { fit: () => fit(app, chrome.page), tell: states.tell })),
    });
  }

  return {
    context(hit, pointer) {
      const target = targetOf(hit);
      const part = target.kind === "part" ? findPart(app.doc, target.id) : undefined;
      // The menu of a part opens beside the part, so that the part stays in view when its position changes.
      const at: Vec = part ? [Math.max(pointer.client[0], beside(part)[0]), pointer.client[1]] : pointer.client;
      open(target, at, pointer.page, true);
    },
    contextForSelection() {
      const selected = app.selected();
      const part = selected.parts[0] !== undefined ? findPart(app.doc, selected.parts[0]) : undefined;
      if (part) {
        open({ kind: "part", id: part.id }, beside(part), part.at);
        return;
      }
      const id = selected.lines[0] ?? selected.junctions[0];
      // "Add a part here" puts the part at this point, so for a line the point is on the line.
      const at = id === undefined ? null : middleOf(app.doc, id);
      const target: Target = selected.lines[0] !== undefined ? { kind: "line", id: id! } : id !== undefined ? { kind: "junction", id } : { kind: "empty" };
      const r = stage.getBoundingClientRect();
      const centre = at ? toScreen(app.view, at) : freeCentre(chrome.page.size(), chrome.page.room());
      open(target, [centre[0] + r.left, centre[1] + r.top], at ?? toPage(app.view, centre));
    },
    shortcuts,
  };
}
