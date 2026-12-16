// What the page does with states: the commands of the state bar, the content
// of the position card, and the comparison of two states. Nothing here knows
// the markup of the page, so the page can change its look and tests can run
// every command.

import { childState, isUse } from "../core/child";
import { childLink } from "../core/model";
import type { TypeContext, Part, PartTypeId, Position, Role } from "../core/model";
import { offersNormal } from "../core/part-types/fields";
import { setNormal } from "../core/edit";
import { partLabel } from "../core/names";
import { findPosition, normalPositionsOf, partType, positionsOf } from "../core/parts";
import type { Drawing, NameProblem, State } from "../core/states";
import {
  addState, canMoveState, compareFlowRates, compareStates, copyName, defaultState, deleteState, duplicateState, findState, followDefault,
  isDefaultState, moveState, nameProblem, nextStateName, positionOf, renameState, restoreState, setPosition, statesThatFollow,
} from "../core/states";
import type { App } from "./app";

// ------------------------------------------------------------ the state bar

/** One state as the state bar shows it. */
export interface Tab {
  readonly id: string;
  readonly name: string;
  /** 1 for the first state. The keys 1 to 9 show the states 1 to 9. */
  readonly number: number;
  readonly shown: boolean;
  readonly isDefault: boolean;
  /** "from" or "to" while the page compares two states. */
  readonly compared: "from" | "to" | null;
}

export function tabs(app: App): Tab[] {
  return app.states.map((state, index) => ({
    id: state.id,
    name: state.name,
    number: index + 1,
    shown: state.id === app.stateId,
    isDefault: index === 0,
    compared: !app.compare ? null : state.id === app.stateId ? "to" : state.id === app.compare.from ? "from" : null,
  }));
}

/** Which commands the state on the screen has. The Default State cannot be deleted or moved. */
export interface TabCommands { readonly remove: boolean; readonly left: boolean; readonly right: boolean }

export function tabCommands(app: App, id: string = app.stateId): TabCommands {
  return {
    remove: !isDefaultState(app.states, id),
    left: canMoveState(app.states, id, -1),
    right: canMoveState(app.states, id, 1),
  };
}

/** A new state. `drawing` lets the first name that the user types join the same undo step. */
export interface Added { readonly id: string; readonly name: string; readonly drawing: Drawing }

/** Add an empty state with the name "State 2" (and so on), and show it. */
export function addNewState(app: App): Added {
  const name = nextStateName(app.states);
  const id = app.ids("state");
  app.commitStates(addState(app.states, id, name));
  app.showState(id);
  return { id, name, drawing: app.drawing };
}

/** Add a copy of a state after it, and show the copy. */
export function duplicate(app: App, id: string = app.stateId): Added | undefined {
  const source = findState(app.states, id);
  if (!source) return undefined;
  const name = copyName(app.states, source.name);
  const copy = app.ids("state");
  app.commitStates(duplicateState(app.states, id, copy, name),id);
  app.showState(copy);
  return { id: copy, name, drawing: app.drawing };
}

/** A name as the page keeps it: one line, no control characters, no spaces at the ends. */
export function cleanName(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
}

export const NAME_MESSAGES: Readonly<Record<NameProblem, (name: string) => string>> = {
  empty: () => "A state needs a name. The old name stays.",
  long: () => "This name is too long. Use 200 characters or fewer.",
  taken: (name) => `Another state has the name "${name}". Each state needs its own name.`,
};

/**
 * Give a state another name. Returns the problem if the name is not allowed.
 * With `joins`, the new name is one undo step with the change that made `joins`.
 */
export function rename(app: App, id: string, text: string, joins?: Drawing): NameProblem | undefined {
  const name = cleanName(text);
  const state = findState(app.states, id);
  if (!state || state.name === name) return undefined;
  const problem = nameProblem(app.states, name, id);
  if (problem) return problem;
  app.commitDrawing({ doc: app.doc, states: renameState(app.states, id, name) }, undefined, joins);
  return undefined;
}

/** A deleted state. `undo` puts it back and shows it, while the same drawing is open. */
export interface Removed { readonly name: string; undo(): void }

/** Delete a state. The Default State comes on the screen if the deleted state was there. */
export function remove(app: App, id: string = app.stateId): Removed | undefined {
  const index = app.states.findIndex((state) => state.id === id);
  const state = app.states[index];
  if (!state || index === 0) return undefined;
  app.commitStates(deleteState(app.states, id));
  const after = app.drawing, loads = app.loads;
  return {
    name: state.name,
    undo() {
      // Another drawing can be open now, and it can use the same IDs.
      if (app.loads !== loads || findState(app.states, state.id)) return;
      // Nothing happened since: this is the undo of that step. Else the state comes back as a new step.
      if (app.drawing === after && app.canUndo) app.undo();
      else app.commitStates(restoreState(app.states, state, index, app.doc.parts, app.doc));
      app.showState(state.id);
    },
  };
}

export function move(app: App, id: string, by: -1 | 1): void {
  app.commitStates(moveState(app.states, id, by));
}

/** Show state 1, 2, 3 and so on. False if the drawing has no state with that number. */
export function showNumber(app: App, number: number): boolean {
  const state = app.states[number - 1];
  if (!state) return false;
  app.showState(state.id);
  return true;
}

// ------------------------------------------------------------- positions

/** The role of the position of each part with positions in the state on the screen, and whether that state sets it. */
export interface Shown { readonly position: string; readonly role: Role; readonly set: boolean }

export function shownPosition(states: readonly State[], stateId: string, part: Pick<Part, "id" | "type">, doc?: TypeContext): Shown | undefined {
  const placed = positionOf(states, stateId, part, doc);
  const position = placed && findPosition(part.type, placed.position, doc);
  if (!placed || !position) return undefined;
  // The mark for "set in this state" is for the states that can follow.
  return { position: position.id, role: position.role, set: placed.set && !isDefaultState(states, stateId) };
}

/** The selected parts that have positions. */
export function selectedParts(app: App): Part[] {
  return app.doc.parts.filter((part) => app.selection.has(part.id) && positionsOf(part.type, app.doc).length > 0);
}

/** A change of the Default State that also changed the states that follow it. */
export interface AlsoChanged {
  /** The names of those states. */
  readonly names: readonly string[];
  /** True while nothing else changed. `keepOld` and `undo` work only then. */
  current(): boolean;
  /** Set the old position in those states. It is one undo step together with the change. */
  keepOld(): void;
  undo(): void;
}

/**
 * Give parts a position in a state, as one undo step. Without `stateId`, the
 * state is the state on the screen. `choose` gets each part and its position
 * now. Returns what the page tells the user if the change of the Default
 * State also changed other states.
 */
export function setPositions(app: App, parts: readonly Part[], choose: (part: Part, now: string) => string, stateId: string = app.stateId): AlsoChanged | null {
  const before = app.states;
  const inDefault = isDefaultState(before, stateId);
  const kept: { part: Part; old: string; states: string[] }[] = [];
  let states = before;
  for (const part of parts) {
    const now = positionOf(before, stateId, part, app.doc);
    if (!now) continue;
    const next = choose(part, now.position);
    // In the Default State, the position that a part has already is no change.
    if (inDefault && next === now.position) continue;
    states = setPosition(states, stateId, part, next, app.doc);
    if (!inDefault || next === now.position) continue;
    const followers = statesThatFollow(before, part.id).map((state) => state.id);
    if (followers.length > 0) kept.push({ part, old: now.position, states: followers });
  }
  if (states === before) return null;
  app.commitStates(states);
  const after = app.drawing;
  if (kept.length === 0) return null;
  const affected = new Set(kept.flatMap((item) => item.states));
  const current = (): boolean => app.drawing === after;
  return {
    names: after.states.filter((state) => affected.has(state.id)).map((state) => state.name),
    current,
    keepOld() {
      if (!current()) return;
      let locked = after.states;
      for (const item of kept) for (const id of item.states) locked = setPosition(locked, id, item.part, item.old, app.doc);
      app.commitDrawing({ doc: after.doc, states: locked }, undefined, after);
    },
    undo() { if (current()) app.undo(); },
  };
}

/** The position after `now` in the list of the type. A valve goes from open to closed and back. */
export function nextPosition(type: PartTypeId, now: string, doc?: TypeContext): string {
  const all = positionsOf(type, doc);
  const index = all.findIndex((position) => position.id === now);
  return all[(index + 1) % all.length]?.id ?? now;
}

/** Move each part to its next position: the key O, and a double-click on a part. */
export function switchPositions(app: App, parts: readonly Part[] = selectedParts(app)): AlsoChanged | null {
  return setPositions(app, parts, (part, now) => nextPosition(part.type, now, app.doc));
}

/** Remove the entries of parts from the state on the screen, so that they follow the Default State again. */
export function followAgain(app: App, parts: readonly Part[] = selectedParts(app)): void {
  let states = app.states;
  for (const part of parts) states = followDefault(states, app.stateId, part.id);
  app.commitStates(states);
}

/** Set the normal position of parts, or clear it with null. */
export function setNormalPosition(app: App, parts: readonly Part[], normal: string | null): void {
  app.commit(setNormal(app.doc, parts.map((part) => part.id), normal ?? undefined));
}

/** The name of a position inside a sentence: "open". */
const word = (doc: TypeContext, type: PartTypeId, position: string): string => (findPosition(type, position, doc)?.name ?? position).toLowerCase();

// ------------------------------------------ the position in every state

/** The position of one part in one state, as a list of the states shows it. */
export interface StateRow {
  readonly id: string;
  /** The name of the state. */
  readonly name: string;
  /** True for the state on the screen. */
  readonly shown: boolean;
  readonly position: { readonly id: string; readonly label: string; readonly role: Role };
  /** True if this state sets the position. False if the state follows the Default State. The Default State always sets it. */
  readonly set: boolean;
  /** The position that a click gives the part in this state. */
  readonly next: { readonly id: string; readonly label: string };
}

/** The position of a part in every state, in the order of the states. Empty for a part with no positions. */
export function positionsInStates(app: App, part: Pick<Part, "id" | "type">): StateRow[] {
  return app.states.flatMap((state) => {
    const placed = positionOf(app.states, state.id, part, app.doc);
    const position = placed && findPosition(part.type, placed.position, app.doc);
    if (!placed || !position) return [];
    const next = findPosition(part.type, nextPosition(part.type, position.id, app.doc), app.doc) ?? position;
    return [{
      id: state.id, name: state.name, shown: state.id === app.stateId,
      position: { id: position.id, label: position.name, role: position.role },
      set: placed.set, next: { id: next.id, label: next.name },
    }];
  });
}

/** A change of the position of a part in a state that can be another state than the one on the screen. */
export interface ChangedIn {
  /** What the page tells the user, for example "WBV-002 is now closed in Drain mode." */
  readonly text: string;
  readonly also: AlsoChanged | null;
}

/**
 * Move a part to its next position in one state. The state on the screen
 * stays. Returns null if the drawing has no such state or the part has no positions.
 */
export function switchPositionIn(app: App, stateId: string, part: Part): ChangedIn | null {
  const state = findState(app.states, stateId);
  const now = positionOf(app.states, stateId, part, app.doc);
  if (!state || !now) return null;
  const next = nextPosition(part.type, now.position, app.doc);
  const also = setPositions(app, [part], () => next, stateId);
  return { text: `${partLabel(app.doc, app.names, part)} is now ${word(app.doc, part.type, next)} in ${state.name}.`, also };
}

// ------------------------------------------------------ the position card

export interface Choice {
  /** The ID of the position. Null is "not set", for the normal position only. */
  readonly id: string | null;
  readonly label: string;
  readonly role: Role | null;
  /** True if every selected part has this value. With mixed values, no choice is current. */
  readonly current: boolean;
}

/** What the position card shows for the selection. */
export interface Card {
  /** The selected parts that share the same position IDs and labels. */
  readonly parts: readonly Part[];
  /** "WBV-002", or "3 ball valves". */
  readonly title: string;
  readonly stateName: string;
  readonly positions: readonly Choice[];
  /**
   * "default": the Default State is on the screen. Else whether the state on
   * the screen sets the position of the parts, follows the Default State, or both.
   */
  readonly follow: "default" | "follows" | "set" | "mixed";
  /** The line under the buttons, or "" in the Default State. */
  readonly followText: string;
  /** The choices for the normal position, or null for a type that has none. */
  readonly normal: readonly Choice[] | null;
}

const plural = (doc: TypeContext, type: PartTypeId): string => `${partType(type, doc).name.toLowerCase()}s`;

/**
 * The card for the selection, or null if there is nothing to show: no selected
 * part has positions, or the position IDs or their labels differ.
 */
export function card(app: App): Card | null {
  const parts = selectedParts(app);
  const first = parts[0];
  if (!first) return null;
  const positions = positionsOf(first.type, app.doc);
  if (parts.some((part) => positionsOf(part.type, app.doc).length !== positions.length ||
    positions.some((p) => !positionsOf(part.type, app.doc).some((other) => other.id === p.id && other.name === p.name)))) return null;
  const states = app.states, stateId = app.stateId;
  const placed = parts.map((part) => positionOf(states, stateId, part, app.doc)!);
  const base = defaultState(states);
  const inDefault = isDefaultState(states, stateId);
  const allSet = placed.every((p) => p.set), noneSet = placed.every((p) => !p.set);
  const follow = inDefault ? "default" : allSet ? "set" : noneSet ? "follows" : "mixed";
  const normals = !parts.every(p => offersNormal(p,app.doc)) ? [] : normalPositionsOf(first.type, app.doc).filter((p) => parts.every((part) => normalPositionsOf(part.type, app.doc).some((other) => other.id === p.id && other.normal === p.normal)));
  const sameNormal = (id: string | null): boolean => parts.every((part) => (part.normal ?? null) === id);
  return {
    parts,
    title: parts.length === 1 ? partLabel(app.doc, app.names, first) : `${parts.length} ${parts.every((p) => p.type === first.type) ? plural(app.doc, first.type) : "selected parts"}`,
    stateName: app.state.name,
    positions: positionsOf(first.type, app.doc).map((position: Position) => ({
      id: position.id, label: position.name, role: position.role,
      current: placed.every((p) => p.position === position.id),
    })),
    follow,
    followText: follow === "default" ? ""
      : follow === "set" ? "Set in this state"
      : follow === "follows" ? `Follows ${base.name}`
      : "Some are set in this state",
    normal: normals.length === 0 ? null : [
      { id: null, label: "Not set", role: null, current: sameNormal(null) },
      ...normals.map((position) => ({
        id: position.id, label: position.name === position.normal ? position.name : `${position.name} (${position.normal})`, role: null, current: sameNormal(position.id),
      })),
    ],
  };
}

// --------------------------------------------------------------- compare

/**
 * Start the comparison of two states: from the Default State to the state on
 * the screen, or to the first other state. False if there is only one state.
 */
export function startCompare(app: App): boolean {
  const first = defaultState(app.states), second = app.states[1];
  if (!second || app.revisionCompare) return false;
  app.revisionPanel = false;
  app.compare = { from: first.id, before: app.compare?.before ?? app.stateId };
  if (app.stateId === first.id) app.showState(second.id);
  app.invalidate();
  return true;
}

/** Stop the comparison. The state that was on the screen before the comparison is on the screen again. */
export function endCompare(app: App): boolean {
  if (!app.compare) return false;
  const before = app.compare.before;
  app.compare = null;
  if (before !== undefined && before !== app.stateId && findState(app.states, before)) app.showState(before);
  app.invalidate();
  return true;
}

/** Choose the first state of the comparison. */
export function compareFrom(app: App, id: string): void {
  if (!app.compare || !findState(app.states, id)) return;
  app.compare = { ...app.compare, from: id };
  app.invalidate();
}

/** The first state becomes the second, and the second the first. */
export function swapCompare(app: App): void {
  if (!app.compare) return;
  const from = app.compare.from;
  app.compare = { ...app.compare, from: app.stateId };
  app.showState(from);
}

export interface Difference {
  readonly part: Part;
  /** "open → closed" */
  readonly label: string;
  /** "WBV-002: open → closed" */
  readonly text: string;
  /** The label on the drawing: "Open to closed". */
  readonly change: string;
  /** The position in the first state and in the second, as a list shows them. */
  readonly from: { readonly label: string; readonly role: Role | null };
  readonly to: { readonly label: string; readonly role: Role | null };
}

export interface Comparison {
  readonly from: State;
  readonly to: State;
  readonly differences: readonly Difference[];
  readonly rates: ReturnType<typeof compareFlowRates>;
}


/** The comparison on the screen, or null. `parts` are the parts to compare: those of the document on the screen. */
export function comparison(app: App, parts: readonly Part[] = app.editDoc.parts, doc = app.doc): Comparison | null {
  if (!app.compare) return null;
  const from = findState(app.states, app.compare.from) ?? defaultState(app.states), to = app.state;
  const byId = new Map(parts.map((part) => [part.id, part]));
  return {
    from, to,
    rates: compareFlowRates(app.states,from.id,to.id).filter(r => !app.focus || app.canvasDoc.lines.some(l => l.id === r.line)),
    differences: [...childChanges(parts, from.id, to.id, (part) => partLabel(app.doc, app.names, part)),
      ...compareStates(app.states, from.id, to.id, parts, doc).map((change) => {
      const part = byId.get(change.part)!;
      const label = `${word(doc, part.type, change.from)} → ${word(doc, part.type, change.to)}`;
      const side = (id: string): Difference["from"] => {
        const position = findPosition(part.type, id, doc);
        return { label: position?.name ?? id, role: position?.role ?? null };
      };
      const from = side(change.from), to = side(change.to);
      return { part, label, text: `${partLabel(app.doc, app.names, part)}: ${label}`, change: change.level && label.includes(" to ") ? label : `${from.label} to ${to.label.toLowerCase()}`, from, to };
    })],
  };
}

/** The child schematics that show another state of their own drawing. */
function childChanges(parts: readonly Part[], from: string, to: string, name: (part: Part) => string): Difference[] {
  return parts.filter(isUse).flatMap((use) => {
    const before = childState(use, from), after = childState(use, to);
    if (before === after) return [];
    const side = (id: string): Difference["from"] => ({ label: use[childLink].copy.states.find((s) => s.id === id)?.name ?? id, role: null });
    const a = side(before), b = side(after), label = `${a.label} → ${b.label}`;
    return [{ part: use, label, text: `${name(use)}: ${label}`, change: `${a.label} to ${b.label}`, from: a, to: b }];
  });
}
