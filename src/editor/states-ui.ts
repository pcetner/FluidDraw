// The states bar at the bottom of the page: one tab for each state, the menu
// of a state, the plus button and Compare. While the page compares two
// states, the bar has the two states to choose. This file only joins the
// markup of the page to the commands in state-actions.ts and to the menu in
// menu-model.ts, so another look needs changes here only.

import { partBounds } from "../core/geometry";
import type { Drawing } from "../core/states";
import { compareStates, findState } from "../core/states";
import type { App } from "./app";
import type { Chrome, Notice } from "./chrome";
import { button, byId, element, focusIn } from "./dom";
import { iconButton } from "./icons";
import type { StateHost } from "./menu-model";
import { stateMenu } from "./menu-model";
import { closeMenu, fillMenu, openMenu } from "./overlay-ui";
import type { AlsoChanged } from "./state-actions";
import {
  NAME_MESSAGES, addNewState, cleanName, compareFrom, comparison, endCompare, rename, selectedParts, showNumber, startCompare,
  swapCompare, switchPositions, tabs,
} from "./state-actions";
import { svg } from "./symbol";

const UNDO_MS = 15_000;
/** The longest name that the name field takes. The file allows more. */
const NAME_LENGTH = 60;

/** What the keyboard, the drawing area and the panels do with states. */
export interface StatesUi {
  /** Move the selected parts to their next position: the key O. */
  switchSelection(): void;
  /** Move one part to its next position: a double-click on the part. */
  switchPart(id: string): void;
  /** Show state 1 to 9: the keys 1 to 9. */
  showNumber(number: number): void;
  /** Show the next state (1) or the state before (-1): Alt and an arrow key. */
  step(by: 1 | -1): void;
  /** Put a text field in place of the tab of the state on the screen: F2. */
  renameShown(): void;
  /** End the comparison: Esc. False if the page did not compare. */
  endCompare(): boolean;
  /** Tell the user that a change of the Default State also changed other states. */
  tell(change: AlsoChanged | null): void;
}

export function installStates(app: App, chrome: Chrome): StatesUi {
  // ------------------------------------------------------------ messages

  let also: { readonly change: AlsoChanged; readonly notice: Notice } | null = null;
  // The message about the states that follow is about the last change only.
  app.watch(() => {
    if (also && !also.change.current()) { also.notice.close(); also = null; }
  });

  let deleted: Notice[] = [];
  /** Messages about the drawing that was open before say nothing about the next one. */
  function closeMessages(): void {
    also?.notice.close();
    for (const notice of deleted) notice.close();
    also = null;
    deleted = [];
  }

  function tell(change: AlsoChanged | null): void {
    if (!change) return;
    also?.notice.close();
    const notice = chrome.notice(`Also changes in: ${change.names.join(", ")}.`, {
      ms: UNDO_MS,
      actions: [
        { label: "Undo", run: () => change.undo() },
        { label: "Keep old position there", run: () => change.keepOld() },
      ],
    });
    also = { change, notice };
  }

  // -------------------------------------------------------------- the bar

  const bar = byId("states");
  const normal = element("div", "states-row"), comparing = element("div", "states-row");
  const tabList = element("div", "tabs");
  tabList.setAttribute("role", "tablist");
  const label = element("span", "second", "System state");
  label.id = "system-state-label";
  tabList.setAttribute("aria-labelledby", label.id);
  const addButton = iconButton("plus", "Add a system state");
  const compareButton = button("tab", "Compare", "Compare two system states");
  normal.append(label, tabList, addButton, element("i", "bar"), compareButton);

  const fromSelect = element("select", "field"), toSelect = element("select", "field");
  fromSelect.title = "The first state of the comparison";
  fromSelect.setAttribute("aria-label", "From state");
  toSelect.title = "The second state. The drawing shows this state.";
  toSelect.setAttribute("aria-label", "To state");
  const swapButton = iconButton("swap", "Swap the two states");
  const doneButton = button("btn", "Done", "Stop the comparison (Esc)");
  comparing.append(element("span", "second", "From"), fromSelect, swapButton, element("span", "second", "To"), toSelect, element("i", "bar"), doneButton);
  comparing.hidden = true;
  bar.append(normal, comparing);

  /** The state whose tab is a text field now. `joins`: the new name is one undo step with the new state. */
  let renaming: { readonly id: string; readonly joins?: Drawing } | null = null;
  let tabsKey = "";

  function startRename(id: string, joins?: Drawing): void {
    closeMenu();
    if (app.compare) return;
    renaming = joins ? { id, joins } : { id };
    drawTabs();
  }

  function nameField(id: string, name: string): HTMLInputElement {
    const field = element("input", "field state-name");
    field.type = "text";
    field.maxLength = NAME_LENGTH;
    field.spellcheck = false;
    field.autocomplete = "off";
    field.value = name;
    field.title = "The name of the state. Enter saves it, Esc restores it.";
    field.setAttribute("aria-label", `New name for the state ${name}`);
    const joins = renaming?.joins, loads = app.loads;
    let done = false;
    const finish = (save: boolean, focus: boolean): void => {
      if (done) return;
      done = true;
      renaming = null;
      if (save && loads === app.loads) {
        const problem = rename(app, id, field.value, joins);
        if (problem) app.message(NAME_MESSAGES[problem](cleanName(field.value)));
      }
      tabsKey = "";
      drawTabs();
      // After Enter or Esc, the keyboard stays on the tab.
      if (focus) tabList.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
      app.invalidate();
    };
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true, true); }
      if (e.key === "Escape") { e.preventDefault(); finish(false, true); }
    });
    field.addEventListener("blur", () => finish(true, false));
    return field;
  }

  const host: StateHost = {
    rename: (id) => startRename(id),
    deleted: (removed) => {
      deleted.push(chrome.notice(`Deleted the state "${removed.name}".`, { ms: UNDO_MS, action: { label: "Undo", run: () => removed.undo() } }));
    },
    say: (text) => app.message(text),
  };

  function openStateMenu(id: string, anchor: HTMLElement): void {
    const name = findState(app.states, id)?.name ?? "";
    openMenu({
      anchor, side: "above", width: 220, label: `Menu for the state ${name}`,
      fill: (node, menu) => fillMenu(node, menu, stateMenu(app, id, host)),
    });
  }

  function drawTabs(): void {
    const all = tabs(app);
    if (renaming && !findState(app.states, renaming.id)) renaming = null;
    const key = JSON.stringify([all, renaming?.id ?? null, app.loads]);
    if (key === tabsKey) return;
    const shownBefore = tabList.querySelector<HTMLElement>('[aria-selected="true"]')?.dataset.id;
    const focus = focusIn(tabList);
    const hadMore = focus?.classList.contains("icon") === true;
    tabsKey = key;
    let field: HTMLInputElement | null = null;
    tabList.replaceChildren(...all.flatMap((tab): HTMLElement[] => {
      if (renaming?.id === tab.id) return [(field = nameField(tab.id, tab.name))];
      const node = button(tab.shown ? "tab on" : "tab", tab.name);
      node.dataset.id = tab.id;
      node.setAttribute("role", "tab");
      node.setAttribute("aria-selected", String(tab.shown));
      // The arrow keys move between the tabs, so only the open tab is a stop of the Tab key.
      node.tabIndex = tab.shown ? 0 : -1;
      const key = tab.number <= 9 ? ` (key ${tab.number})` : "";
      node.title = tab.shown ? `This state is on the screen${key}. Double-click or press F2 to change its name.` : `Show the state "${tab.name}"${key}`;
      node.addEventListener("click", () => app.showState(tab.id));
      node.addEventListener("dblclick", () => { app.showState(tab.id); startRename(tab.id); });
      // A right-click shows the state and opens its menu.
      node.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        app.showState(tab.id);
        drawTabs();
        const more = tabList.querySelector<HTMLElement>(".icon");
        if (more) openStateMenu(tab.id, more);
      });
      node.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        step(e.key === "ArrowRight" ? 1 : -1);
      });
      if (!tab.shown) return [node];
      const more = iconButton("more", `Menu for the state ${tab.name}: rename, duplicate, move, delete`);
      more.setAttribute("aria-label", `Menu for the state ${tab.name}`);
      more.setAttribute("aria-haspopup", "menu");
      more.setAttribute("aria-expanded", "false");
      more.addEventListener("click", () => openStateMenu(tab.id, more));
      return [node, more];
    }));
    if (field) { (field as HTMLInputElement).focus(); (field as HTMLInputElement).select(); }
    const shown = tabList.querySelector<HTMLElement>('[aria-selected="true"]');
    // The focus was on a tab or on the menu button: it goes with the state on the screen, as in every list of tabs.
    if (focus && !field) (hadMore ? tabList.querySelector<HTMLElement>(".icon") : shown)?.focus();
    if (shown && shown.dataset.id !== shownBefore) shown.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function step(by: 1 | -1): void {
    const index = app.states.findIndex((state) => state.id === app.stateId);
    const next = app.states[index + by];
    if (next) app.showState(next.id);
  }

  addButton.addEventListener("click", () => {
    const added = addNewState(app);
    startRename(added.id, added.drawing);
  });
  compareButton.addEventListener("click", () => {
    if (!startCompare(app)) app.message("Add a second system state with the plus button to compare two system states.");
  });
  // The wheel moves a long row of tabs sideways.
  tabList.addEventListener("wheel", (e) => {
    if (tabList.scrollWidth <= tabList.clientWidth || e.ctrlKey) return;
    e.preventDefault();
    tabList.scrollLeft += e.deltaY || e.deltaX;
  }, { passive: false });

  // ------------------------------------------------------------- compare

  // After a choice, the keys of the page work again at once, for example Esc.
  fromSelect.addEventListener("change", () => { compareFrom(app, fromSelect.value); fromSelect.blur(); });
  toSelect.addEventListener("change", () => { app.showState(toSelect.value); toSelect.blur(); });
  swapButton.addEventListener("click", () => swapCompare(app));
  doneButton.addEventListener("click", () => { endCompare(app); });
  let compareKey = "";

  function drawBar(): void {
    if (app.revisionCompare) { normal.hidden = true; comparing.hidden = true; return; }
    const caption = app.childPath.length ? "State of the child" : "System state";
    if (label.textContent !== caption) label.textContent = caption;
    bar.setAttribute("aria-label", caption);
    const model = comparison(app);
    // The button that had the focus must not keep it when its row goes away.
    const row = model ? normal : comparing;
    if (!row.hidden && focusIn(row)) focusIn(row)!.blur();
    normal.hidden = model !== null;
    comparing.hidden = model === null;
    if (!model) { compareKey = ""; drawTabs(); return; }
    renaming = null;
    tabsKey = "";
    const key = JSON.stringify([app.states.map((s) => [s.id, s.name]), model.from.id, model.to.id]);
    if (key === compareKey) return;
    compareKey = key;
    for (const [select, chosen] of [[fromSelect, model.from.id], [toSelect, model.to.id]] as const) {
      // The list of a select that has the focus stays as it is, or the browser closes it.
      if (document.activeElement !== select || select.options.length !== app.states.length) {
        select.replaceChildren(...app.states.map((state) => {
          const option = element("option", "", state.name);
          option.value = state.id;
          return option;
        }));
      }
      select.value = chosen;
    }
  }

  // ------------------------------------------- a ring at each changed part

  const flashes = byId<SVGGElement>("flashes");
  let last = { loads: app.loads, stateId: app.stateId };

  /** When another state comes on the screen, a ring shows for a moment at each part that has another position now. */
  function drawFlashes(): void {
    const before = last;
    last = { loads: app.loads, stateId: app.stateId };
    if (before.loads !== app.loads) { flashes.replaceChildren(); return; }
    // The comparison has its own labels.
    if (before.stateId === app.stateId || app.compare || !findState(app.states, before.stateId)) return;
    const px = 1 / app.view.scale;
    const byPart = new Map(app.doc.parts.map((part) => [part.id, part]));
    flashes.replaceChildren(...compareStates(app.states, before.stateId, app.stateId, app.doc.parts, app.doc).map((change) => {
      const b = partBounds(byPart.get(change.part)!, app.doc);
      const ring = svg("circle", {
        cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, r: Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 + 8 * px, class: "flash-ring",
      });
      ring.addEventListener("animationend", () => ring.remove());
      return ring;
    }));
  }

  let loads = app.loads;
  app.draw(() => {
    if (loads !== app.loads) { loads = app.loads; renaming = null; closeMessages(); }
    drawBar();
    drawFlashes();
  });

  return {
    switchSelection() {
      const parts = selectedParts(app);
      if (parts.length === 0) { app.message("Select a part with positions first. Press O to change its position."); return; }
      tell(switchPositions(app, parts));
    },
    switchPart(id) {
      const part = selectedParts(app).find((p) => p.id === id);
      if (part) tell(switchPositions(app, [part]));
    },
    showNumber(number) {
      if (!showNumber(app, number)) app.message(`This drawing has no state ${number}.`);
    },
    step,
    renameShown() { startRename(app.stateId); },
    endCompare: () => endCompare(app),
    tell,
  };
}
