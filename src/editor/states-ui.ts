// The state bar, the position card next to a selected part, and the panel
// that compares two states. This file only joins the markup of the page to the
// commands in state-actions.ts, so another look needs changes here only.

import type { Part } from "../core/model";
import { findPart } from "../core/model";
import { partBounds } from "../core/geometry";
import type { Drawing } from "../core/states";
import { compareStates, findState } from "../core/states";
import type { App } from "./app";
import type { Chrome, Notice } from "./chrome";
import type { GestureRunner } from "./gesture";
import type { AlsoChanged, Box, Card, Choice } from "./state-actions";
import {
  NAME_MESSAGES, addNewState, card, centreOn, cleanName, compareFrom, comparison, duplicate, endCompare, followAgain, move,
  partBox, placeCard, remove, rename, selectedParts, setNormalPosition, setPositions, showNumber, startCompare, swapCompare,
  switchPositions, tabCommands, tabs,
} from "./state-actions";
import { svg } from "./symbol";
import { toScreen } from "./view";

function byId<T extends Element>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page has no element with the id "${id}".`);
  return node as unknown as T;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const UNDO_MS = 15_000;
/** The card keeps this many screen pixels around a part free, for its port dots. */
const PORT_ROOM = 12;
/** The longest name that the name field takes. The file allows more. */
const NAME_LENGTH = 60;

/** What the keyboard and the drawing area do with states. */
export interface StatesUi {
  /** Move the selected parts to their next position: the key O. */
  switchSelection(): void;
  /** Move one part to its next position: a double-click on the part. */
  switchPart(id: string): void;
  /** Show state 1 to 9: the keys 1 to 9. */
  showNumber(number: number): void;
  /** End the comparison: Esc. False if the page did not compare. */
  endCompare(): boolean;
}

export function installStates(app: App, runner: GestureRunner, stage: HTMLElement, chrome: Chrome): StatesUi {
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

  /** Tell the user that a change of the Default State also changed other states. */
  function tell(change: AlsoChanged | null): void {
    if (!change) return;
    const notice = chrome.notice(`Also changes in: ${change.names.join(", ")}.`, {
      ms: UNDO_MS,
      actions: [
        { label: "Undo", run: () => change.undo() },
        { label: "Keep old position there", run: () => change.keepOld() },
      ],
    });
    also = { change, notice };
  }

  // -------------------------------------------------------- the state bar

  const tabList = byId<HTMLElement>("state-tabs");
  const renameButton = byId<HTMLButtonElement>("state-rename"), duplicateButton = byId<HTMLButtonElement>("state-duplicate");
  const leftButton = byId<HTMLButtonElement>("state-left"), rightButton = byId<HTMLButtonElement>("state-right");
  const deleteButton = byId<HTMLButtonElement>("state-delete"), compareButton = byId<HTMLButtonElement>("compare-button");
  /** The state whose tab is a text field now. `joins`: the new name is one undo step with the new state. */
  let renaming: { readonly id: string; readonly joins?: Drawing } | null = null;
  let tabsKey = "";

  function startRename(id: string, joins?: Drawing): void {
    renaming = joins ? { id, joins } : { id };
    drawTabs();
  }

  function nameField(id: string, name: string): HTMLInputElement {
    const field = element("input", "rename state-name");
    field.type = "text";
    field.maxLength = NAME_LENGTH;
    field.spellcheck = false;
    field.autocomplete = "off";
    field.value = name;
    field.title = "The name of the state. Enter saves it, Esc restores it.";
    field.setAttribute("aria-label", `New name for the state ${name}`);
    const joins = renaming?.joins, loads = app.loads;
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      renaming = null;
      if (save && loads === app.loads) {
        const problem = rename(app, id, field.value, joins);
        if (problem) app.message(NAME_MESSAGES[problem](cleanName(field.value)));
      }
      tabsKey = "";
      app.invalidate();
    };
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    field.addEventListener("blur", () => finish(true));
    return field;
  }

  function drawTabs(): void {
    const all = tabs(app);
    if (renaming && !findState(app.states, renaming.id)) renaming = null;
    const key = JSON.stringify([all, renaming?.id ?? null, app.loads]);
    if (key === tabsKey) return;
    const shownBefore = tabList.querySelector<HTMLElement>('[aria-selected="true"]')?.dataset.id;
    const hadFocus = document.activeElement instanceof HTMLElement && tabList.contains(document.activeElement)
      ? document.activeElement.dataset.id : undefined;
    tabsKey = key;
    let field: HTMLInputElement | null = null;
    tabList.replaceChildren(...all.map((tab) => {
      if (renaming?.id === tab.id) return (field = nameField(tab.id, tab.name));
      const button = element("button", "state-tab", tab.name);
      button.type = "button";
      button.dataset.id = tab.id;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(tab.shown));
      const key = tab.number <= 9 ? ` (key ${tab.number})` : "";
      button.title = tab.shown ? `This state is on the screen${key}. Double-click to change its name.` : `Show the state "${tab.name}"${key}`;
      if (tab.compared) button.append(element("small", "", tab.compared));
      button.addEventListener("click", () => app.showState(tab.id));
      button.addEventListener("dblclick", () => { app.showState(tab.id); startRename(tab.id); });
      // A right-click chooses the state for the buttons beside the tabs.
      button.addEventListener("contextmenu", (e) => { e.preventDefault(); app.showState(tab.id); });
      return button;
    }));
    if (field) { (field as HTMLInputElement).focus(); (field as HTMLInputElement).select(); }
    const shown = tabList.querySelector<HTMLElement>('[aria-selected="true"]');
    // The focus was on a tab: it goes with the state on the screen, as in every list of tabs.
    if (hadFocus !== undefined && !field) shown?.focus();
    if (shown && shown.dataset.id !== shownBefore) shown.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  byId("state-add").addEventListener("click", () => {
    const added = addNewState(app);
    startRename(added.id, added.drawing);
  });
  renameButton.addEventListener("click", () => startRename(app.stateId));
  duplicateButton.addEventListener("click", () => {
    const copy = duplicate(app);
    if (copy) app.message(`Made "${copy.name}", a copy of the state.`);
  });
  leftButton.addEventListener("click", () => move(app, app.stateId, -1));
  rightButton.addEventListener("click", () => move(app, app.stateId, 1));
  deleteButton.addEventListener("click", () => {
    const removed = remove(app);
    if (!removed) return;
    deleted.push(chrome.notice(`Deleted the state "${removed.name}".`, { ms: UNDO_MS, action: { label: "Undo", run: () => removed.undo() } }));
  });
  compareButton.addEventListener("click", () => {
    if (endCompare(app)) return;
    if (!startCompare(app)) app.message("There is only one state. Add a second state with +, then compare the two.");
  });

  function drawBar(): void {
    drawTabs();
    const commands = tabCommands(app), name = app.state.name;
    deleteButton.disabled = !commands.remove;
    leftButton.disabled = !commands.left;
    rightButton.disabled = !commands.right;
    const fixed = commands.remove ? "" : " The first state stays first, and it cannot be deleted.";
    renameButton.title = `Change the name of the state "${name}"`;
    duplicateButton.title = `Make a copy of the state "${name}"`;
    leftButton.title = `Move the state "${name}" one place to the left.${fixed}`;
    rightButton.title = `Move the state "${name}" one place to the right.${fixed}`;
    deleteButton.title = commands.remove ? `Delete the state "${name}". You can undo it.` : "The first state cannot be deleted.";
    compareButton.setAttribute("aria-pressed", String(app.compare !== null));
    compareButton.title = app.compare ? "Stop the comparison (Esc)" : "Compare two states: see which parts change";
  }

  // ----------------------------------------------------- the position card

  const cardNode = byId<HTMLElement>("position-card");
  const cardTitle = byId<HTMLElement>("position-title"), cardState = byId<HTMLElement>("position-state");
  const cardChoices = byId<HTMLElement>("position-choices");
  const cardFollow = byId<HTMLElement>("position-follow"), cardFollowText = byId<HTMLElement>("position-follow-text");
  const cardFollowButton = byId<HTMLButtonElement>("position-follow-button");
  const cardNormal = byId<HTMLElement>("position-normal"), cardNormalChoices = byId<HTMLElement>("position-normal-choices");
  let cardKey = "";
  let cardParts: readonly Part[] = [];

  function choiceButton(choice: Choice, help: string, run: () => void): HTMLButtonElement {
    const button = element("button", "choice");
    button.type = "button";
    button.dataset.key = `${help} ${choice.id}`;
    button.setAttribute("aria-pressed", String(choice.current));
    button.title = choice.current ? `${help}: ${choice.label}` : `${help}: change to ${choice.label}`;
    if (choice.role) button.append(element("span", `swatch ${choice.role}`));
    button.append(choice.label);
    button.addEventListener("click", run);
    return button;
  }

  cardFollowButton.addEventListener("click", () => followAgain(app, cardParts));

  function fillCard(model: Card): void {
    cardParts = model.parts;
    const { parts: _parts, ...shown } = model;
    const key = JSON.stringify([shown, model.parts.map((part) => part.id)]);
    if (key === cardKey) return;
    cardKey = key;
    const focus = document.activeElement instanceof HTMLElement && cardNode.contains(document.activeElement)
      ? document.activeElement.dataset.key : undefined;
    cardTitle.textContent = model.title;
    cardState.textContent = `Position in ${model.stateName}`;
    cardChoices.replaceChildren(...model.positions.map((choice) =>
      choiceButton(choice, "Position", () => tell(setPositions(app, cardParts, () => choice.id!)))));
    cardFollow.hidden = model.follow === "default";
    cardFollowText.textContent = model.followText;
    cardFollowButton.hidden = model.follow === "follows" || model.follow === "default";
    cardFollowButton.textContent = `Follow ${app.states[0]!.name}`;
    cardNormal.hidden = model.normal === null;
    cardNormalChoices.replaceChildren(...(model.normal ?? []).map((choice) =>
      choiceButton(choice, "Normal position", () => setNormalPosition(app, cardParts, choice.id))));
    if (focus !== undefined) {
      for (const node of cardNode.querySelectorAll<HTMLElement>("[data-key]")) if (node.dataset.key === focus) node.focus();
    }
  }

  /** The box of an element that lies over the drawing area, in stage pixels. Null if it is hidden. */
  function boxOf(id: string, frame: DOMRect): Box | null {
    const node = document.getElementById(id);
    if (!node || node.hidden) return null;
    const r = node.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    return { x: r.left - frame.left, y: r.top - frame.top, w: r.width, h: r.height };
  }

  function drawCard(): void {
    // No card during a drag, a pending connection or the placing of a part.
    const model = runner.running || app.busy || app.pending || app.armed || app.preview ? null : card(app);
    if (!model) {
      // A button of the card must not keep the focus when the card goes away.
      if (document.activeElement instanceof HTMLElement && cardNode.contains(document.activeElement)) document.activeElement.blur();
      cardNode.hidden = true;
      cardKey = "";
      return;
    }
    fillCard(model);
    cardNode.hidden = false;
    const frame = stage.getBoundingClientRect();
    const scale = app.view.scale;
    const onScreen = (part: Part): Box => {
      const box = partBox(part);
      const at = toScreen(app.view, [box.x, box.y]);
      return { x: at[0] - PORT_ROOM, y: at[1] - PORT_ROOM, w: box.w * scale + 2 * PORT_ROOM, h: box.h * scale + 2 * PORT_ROOM };
    };
    const chosen = new Set(model.parts.map((part) => part.id));
    const boxes = model.parts.map(onScreen);
    // The card also keeps clear of the panels and of the other parts, where it can.
    const avoid = [
      ...["shortcuts", "compare", "problems", "hint", "toasts"].map((id) => boxOf(id, frame)).filter((box): box is Box => box !== null),
      ...app.doc.parts.filter((part) => !chosen.has(part.id)).map(onScreen),
    ];
    const at = placeCard({ w: cardNode.offsetWidth, h: cardNode.offsetHeight }, { w: frame.width, h: frame.height }, boxes, avoid);
    // No free place next to a part on the screen: the card waits. The key O still works.
    cardNode.style.visibility = at ? "visible" : "hidden";
    if (at) { cardNode.style.left = `${Math.round(at[0])}px`; cardNode.style.top = `${Math.round(at[1])}px`; }
  }

  // ------------------------------------------------------------- compare

  const comparePanel = byId<HTMLElement>("compare");
  const fromSelect = byId<HTMLSelectElement>("compare-from"), toSelect = byId<HTMLSelectElement>("compare-to");
  const compareSummary = byId<HTMLElement>("compare-summary"), compareList = byId<HTMLElement>("compare-list");
  let compareKey = "";

  fromSelect.addEventListener("change", () => compareFrom(app, fromSelect.value));
  toSelect.addEventListener("change", () => app.showState(toSelect.value));
  byId("compare-swap").addEventListener("click", () => swapCompare(app));
  byId("compare-done").addEventListener("click", () => endCompare(app));

  function drawCompare(): void {
    const model = comparison(app);
    comparePanel.hidden = model === null;
    if (!model) { compareKey = ""; return; }
    const key = JSON.stringify([app.states.map((s) => [s.id, s.name]), model.from.id, model.to.id, model.differences.map((d) => [d.part.id, d.text])]);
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
    const count = model.differences.length;
    compareSummary.textContent = count === 0 ? "These two states are the same."
      : `${count} ${count === 1 ? "part changes" : "parts change"} from ${model.from.name} to ${model.to.name}.`;
    compareList.hidden = count === 0;
    compareList.replaceChildren(...model.differences.map((difference) => {
      const row = element("li");
      const button = element("button", "", difference.text);
      button.type = "button";
      button.title = "Show this part in the middle of the drawing area and select it";
      button.addEventListener("click", () => {
        const part = findPart(app.doc, difference.part.id);
        if (!part) return;
        const b = partBounds(part);
        centreOn(app, [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], { w: stage.clientWidth, h: stage.clientHeight });
        app.select([part.id]);
      });
      row.append(button);
      return row;
    }));
  }

  // ------------------------------------------- a ring at each changed part

  const flashes = byId<SVGGElement>("flashes");
  let last = { loads: app.loads, stateId: app.stateId };

  /** When another state comes on the screen, a ring shows for a moment at each part that has another position now. */
  function drawFlashes(): void {
    const before = last;
    last = { loads: app.loads, stateId: app.stateId };
    if (before.loads !== app.loads) { flashes.replaceChildren(); return; }
    // The comparison has its own rings.
    if (before.stateId === app.stateId || app.compare || !findState(app.states, before.stateId)) return;
    const px = 1 / app.view.scale;
    const byPart = new Map(app.doc.parts.map((part) => [part.id, part]));
    flashes.replaceChildren(...compareStates(app.states, before.stateId, app.stateId, app.doc.parts).map((change) => {
      const b = partBounds(byPart.get(change.part)!);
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
    drawCompare();
    drawCard();
    drawFlashes();
  });

  return {
    switchSelection() {
      const parts = selectedParts(app);
      if (parts.length === 0) { app.message("Select a valve or a pump first. Then O changes its position."); return; }
      tell(switchPositions(app, parts));
    },
    switchPart(id) {
      const part = selectedParts(app).find((p) => p.id === id);
      if (part) tell(switchPositions(app, [part]));
    },
    showNumber(number) {
      if (!showNumber(app, number)) app.message(`This drawing has no state ${number}.`);
    },
    endCompare: () => endCompare(app),
  };
}
