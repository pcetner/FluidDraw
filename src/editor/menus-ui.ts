// The main menu, the right-click menu, the shortcuts window, and the two
// buttons of an empty drawing. The lists are in menu-model.ts. This file
// opens them at the right place.

import { openSymbol } from "./open-symbol-ui";
import type { Part, Vec } from "../core/model";
import { enterChild } from "./child-actions";
import { isUse, displayChild } from "../core/child";
import { childLink } from "../core/model";
import { partBounds } from "../core/geometry";
import { findPart } from "../core/model";
import { fit } from "./actions";
import { tidyLayout } from "./layout-actions";
import type { App } from "./app";
import type { Chrome } from "./chrome";
import { byId, element } from "./dom";
import type { FilesUi } from "./drawings-ui";
import type { Pointer } from "./gesture";
import type { Hit } from "./hit";
import { freeCentre } from "./layout";
import type { Target } from "./menu-model";
import { SHORTCUTS, SYMBOL_SHORTCUTS, contextMenu, mainMenu, selectFor, targetOf } from "./menu-model";
import { fillMenu, menuLine, openMenu, openWindow } from "./overlay-ui";
import { chooseDisplay, copyTo, DISPLAY_CHOICES, endCopy } from "./value-actions";
import { lineEnds, middleOf } from "./selection-actions";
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
  const units = byId("display-units");
  units.addEventListener("click", () => openMenu({
    anchor: units, side: "above", width: 210, label: "Display units",
    fill(node, menu) {
      for (const choice of DISPLAY_CHOICES) {
        const item = menuLine(choice.label);
        item.setAttribute("role", "menuitemradio");
        item.setAttribute("aria-checked", String(app.displayUnits === choice.id));
        item.addEventListener("click", () => { chooseDisplay(app, choice.id); menu.close(true); });
        node.append(item);
      }
      node.append(element("hr"), element("p", "note", "This choice changes only the display."));
    },
  }));
  const message = byId("copy-message"), done = byId("copy-done"), target = byId("copy-target");
  done.addEventListener("click", () => endCopy(app));
  target.addEventListener("click", () => openMenu({
    anchor: target, side: "below", width: 270, label: "Choose a line to receive the data",
    fill(node, menu) {
      const run = app.copy;
      if (!run) return;
      for (const [i, line] of app.doc.lines.entries()) {
        if (line.id === run.source.id) continue;
        const ends = lineEnds(app.doc, app.names, line).map((e) => e.text);
        const item = menuLine(`Line ${i + 1} · ${ends.join(" to ")}`);
        item.disabled = run.targets.has(line.id);
        item.addEventListener("click", () => { menu.close(true); copyTo(app, line.id); });
        node.append(item);
      }
      if (!node.querySelector("button:not(:disabled)")) node.append(element("p", "note", "There are no more lines to copy to."));
    },
  }));
  let seen: App["copy"] = null;
  app.draw(() => {
    units.textContent = app.displayUnits === "as typed" ? "Units as typed" : DISPLAY_CHOICES.find((c) => c.id === app.displayUnits)!.label;
    if (seen === app.copy) return;
    const starting = !seen, hadFocus = message.contains(document.activeElement);
    seen = app.copy;
    message.hidden = !seen;
    if (seen && starting) done.focus();
    if (!seen && hadFocus) document.querySelector<HTMLElement>('[data-key="copy-line-data"]')?.focus();
  });
  function shortcuts(): void {
    function list(entries: readonly (readonly [string,string])[]) {
      const list = element("dl", "keys");
      for (const [what, keys] of entries) {
        const row = element("div");
        row.append(element("dt", "", what), element("dd", "", keys));
        list.append(row);
      }
      return list;
    }
    openWindow({ title: "Shortcuts", width: 560, body: [list(SHORTCUTS),element("h4","","Symbol editor"),list(SYMBOL_SHORTCUTS)] });
  }

  const brand = byId<HTMLButtonElement>("brand");
  brand.addEventListener("click", () => {
    openMenu({
      anchor: brand, side: "below", width: 230, label: "Main menu",
      fill: (node, menu) => fillMenu(node, menu, mainMenu({
        newDrawing: files.newDrawing,
        openFile: files.openFile,
        tidy: () => tidyLayout(app,chrome),
        arrange: () => tidyLayout(app,chrome,undefined,"arrange"),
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
    const b = partBounds(part, app.doc), r = stage.getBoundingClientRect();
    const at = toScreen(app.view, [b.x1, b.y0]);
    return [at[0] + r.left + 8, at[1] + r.top];
  }

  /** `quiet`: the mouse opened the menu, so no line has the focus ring yet. */
  function open(target: Target, client: Vec, page: Vec, quiet = false): void {
    if (app.childPath.length) return;
    selectFor(app, target);
    const use=target.kind==="part" && findPart(app.doc,target.id);
    if (use && isUse(use)) {
      const block=use[childLink].display==="block";
      openMenu({anchor:client,side:"at",width:220,label:"Child schematic",quiet,fill(node,menu){
        const open=menuLine("Open schematic"), display=menuLine(block ? "Show in place" : "Show as a block");
        open.addEventListener("click",()=>{menu.close();enterChild(app,chrome.page,use);});
        display.addEventListener("click",()=>{menu.close();app.commit(displayChild(app.doc,use,block?"in-place":"block"),[use.id]);});
        node.append(open,display);
      }});
      return;
    }
    const label = target.kind === "empty" ? "Menu for the drawing" : `Menu for the selected ${target.kind}`;
    openMenu({
      anchor: client, side: "at", width: 236, label, quiet,
      fill: (node, menu) => fillMenu(node, menu, contextMenu(app, target, page, { fit: () => fit(app, chrome.page), tell: states.tell,
        tidy: parts => tidyLayout(app,chrome,parts),
        arrange: parts => tidyLayout(app,chrome,parts,"arrange"),
        editSymbol(id) {
          const part = findPart(app.doc,id);
          if (part) void openSymbol(app,part.type,() => {
            open(target,client,page);
            document.querySelector<HTMLElement>('[data-key="edit-symbol"][role="menuitem"]')?.focus();
          });
        },
      })),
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
      const id = selected.lines[0] ?? selected.junctions[0] ?? selected.notes?.[0];
      // "Add a part here" puts the part at this point, so for a line the point is on the line.
      const at = id === undefined ? null : middleOf(app.doc, id);
      const target: Target = selected.notes?.includes(id!) ? {kind:"note",id:id!} : selected.lines[0] !== undefined ? { kind: "line", id: id! } : id !== undefined ? { kind: "junction", id } : { kind: "empty" };
      const r = stage.getBoundingClientRect();
      const centre = at ? toScreen(app.view, at) : freeCentre(chrome.page.size(), chrome.page.room());
      open(target, [centre[0] + r.left, centre[1] + r.top], at ?? toPage(app.view, centre));
    },
    shortcuts,
  };
}
