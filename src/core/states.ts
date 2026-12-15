// Named states store positions, tank levels and pipe flow rates.
// Missing entries follow the first state, the Default State.
//
// Every function takes the states and returns new states. No function changes
// its input, and each returns its input when there is nothing to change.
// Fields of a state that this version does not know stay on the state.

import type { TypeContext, Document, Part, StyleId } from "./model";
import { builtInType } from "./model";
import { equalData } from "./json";
import { levelText, readLevel } from "./levels";
import type { Level } from "./levels";
import { readFlowRate } from "./units";
import type { Fluid, Naming } from "./names";
import { findPosition, positionsOf } from "./parts";

export interface State {
  /** Permanent. A new name for the state does not change it. */
  readonly id: string;
  readonly name: string;
  /** The position of each part that has one in this state, by part ID. */
  readonly set: Readonly<Record<string, string>>;
  readonly levels?: Readonly<Record<string, Level>>;
  readonly flows?: Readonly<Record<string, string>>;
}

/** What undo and redo keep: the drawing, its states, its symbol style, its fluids and the way its parts get their names. */
export interface Drawing {
  readonly doc: Document;
  readonly states: readonly State[];
  readonly style: StyleId;
  readonly fluids: readonly Fluid[];
  readonly naming: Naming;
}

export const DEFAULT_STATE_NAME = "Default State";
export const MAX_STATE_NAME = 200;

export const newState = (id: string, name: string): State => ({ id, name, set: {} });

/** The Default State: the first state. */
export const defaultState = (states: readonly State[]): State => states[0]!;
export const findState = (states: readonly State[], id: string): State | undefined => states.find((s) => s.id === id);
export const isDefaultState = (states: readonly State[], id: string): boolean => states[0]?.id === id;

const entry = (state: State | undefined, partId: string): string | undefined =>
  state && Object.hasOwn(state.set, partId) ? state.set[partId] : undefined;

const replaceState = (states: readonly State[], next: State): readonly State[] =>
  states.map((s) => (s.id === next.id ? next : s));

/** All levels visible in this state, including levels set in the Default State. */
export function levelsIn(states: readonly State[], stateId: string): State["levels"] {
  const base = states[0]?.levels, own = findState(states,stateId)?.levels;
  if (!own || own === base) return base;
  return base ? {...base,...own} : own;
}

export function levelEntry(levels: State["levels"], partId: string): Level | undefined {
  return levels && Object.hasOwn(levels,partId) ? levels[partId] : undefined;
}

export function levelOf(states: readonly State[], stateId: string, partId: string): Level | undefined {
  const own = findState(states,stateId)?.levels, base = states[0]?.levels;
  return levelEntry(own,partId) ?? levelEntry(base,partId);
}

function pruneLevels(state: State, gone: (id: string) => boolean): State {
  if (!state.levels || !Object.keys(state.levels).some(gone)) return state;
  const {levels,...rest} = state, kept = Object.entries(levels).filter(([id]) => !gone(id));
  return kept.length ? {...rest,levels:Object.fromEntries(kept)} : rest;
}

export function setLevel(states: readonly State[], stateId: string, part: Pick<Part,"type"|"id">, value: Level | undefined, doc?: TypeContext) {
  const state = findState(states,stateId);
  if (!state || builtInType(part.type,doc) !== "tank") return states;
  if (value !== undefined) readLevel(value);
  if (equalData(levelEntry(state.levels,part.id),value)) return states;
  return replaceState(states,value === undefined ? pruneLevels(state,id => id === part.id)
    : {...state,levels:{...state.levels,[part.id]:value}});
}

export function flowEntry(flows: State["flows"], lineId: string): string | undefined {
  return flows && Object.hasOwn(flows,lineId) ? flows[lineId] : undefined;
}

export function flowRateOf(states: readonly State[], stateId: string, lineId: string): string | undefined {
  return flowEntry(findState(states,stateId)?.flows,lineId) ?? flowEntry(states[0]?.flows,lineId);
}

export function flowsIn(states: readonly State[], stateId: string): State["flows"] {
  const base = states[0]?.flows, own = findState(states,stateId)?.flows;
  if (!own || own === base) return base;
  return base ? {...base,...own} : own;
}

function pruneFlows(state: State, gone: (id: string) => boolean): State {
  if (!state.flows || !Object.keys(state.flows).some(gone)) return state;
  const {flows,...rest} = state, kept = Object.entries(flows).filter(([id]) => !gone(id));
  return kept.length ? {...rest,flows:Object.fromEntries(kept)} : rest;
}

export function setFlowRate(states: readonly State[], stateId: string, lineId: string, rate: string | undefined) {
  const state = findState(states,stateId);
  if (!state || flowEntry(state.flows,lineId) === rate) return states;
  if (rate !== undefined) readFlowRate(rate);
  return replaceState(states,rate === undefined ? pruneFlows(state,id => id === lineId)
    : {...state,flows:{...state.flows,[lineId]:rate}});
}

type StateContext = TypeContext & Partial<Pick<Document,"lines">>;

function keepLines(states: readonly State[], doc?: StateContext) {
  if (!doc?.lines || !states.some(s => s.flows)) return states;
  const ids = new Set(doc.lines.map(l => l.id));
  const next = states.map(s => pruneFlows(s,id => !ids.has(id)));
  return next.some((s,i) => s !== states[i]) ? next : states;
}

function withEntry(state: State, partId: string, position: string): State {
  return entry(state, partId) === position ? state : { ...state, set: { ...state.set, [partId]: position } };
}

function withoutEntries(state: State, gone: (partId: string) => boolean): State {
  const kept = Object.entries(state.set).filter(([partId]) => !gone(partId));
  return kept.length === Object.keys(state.set).length ? state : { ...state, set: Object.fromEntries(kept) };
}

// -------------------------------------------------------------- positions

export interface Placed {
  /** The ID of the position, for example "open". */
  readonly position: string;
  /** True if this state has its own entry for the part. False if the part follows the Default State. */
  readonly set: boolean;
}

/**
 * The position of a part in a state, and whether the state sets it. A part
 * with no entry in the Default State has the first position of its type.
 * Undefined for a part with no positions, such as a gauge.
 */
export function positionOf(states: readonly State[], stateId: string, part: Pick<Part, "id" | "type">, doc?: TypeContext): Placed | undefined {
  const first = positionsOf(part.type, doc)[0];
  if (!first) return undefined;
  const base = defaultState(states);
  const state = findState(states, stateId) ?? base;
  const own = entry(state, part.id);
  if (own !== undefined) return { position: own, set: true };
  // In the Default State itself, a missing entry is not "set", and nothing follows.
  return { position: entry(base, part.id) ?? first.id, set: false };
}

/**
 * Give a part a position in a state. The entry stays when it has the same
 * value as the Default State: that keeps the position in this state. A
 * position that the type of the part does not have changes nothing.
 */
export function setPosition(states: readonly State[], stateId: string, part: Pick<Part, "id" | "type">, position: string, doc?: TypeContext): readonly State[] {
  const state = findState(states, stateId);
  if (!state || !findPosition(part.type, position, doc)) return states;
  const next = withEntry(state, part.id, position);
  return next === state ? states : replaceState(states, next);
}

/** Remove the entry of a part from a state, so that the part follows the Default State again. Not for the Default State. */
export function followDefault(states: readonly State[], stateId: string, partId: string): readonly State[] {
  const state = findState(states, stateId);
  if (!state || isDefaultState(states, stateId)) return states;
  const next = withoutEntries(state, (id) => id === partId);
  return next === state ? states : replaceState(states, next);
}

/** The other states that follow the Default State for this part. A change of the Default State also changes them. */
export function statesThatFollow(states: readonly State[], partId: string): State[] {
  return states.slice(1).filter((state) => entry(state, partId) === undefined);
}

// ---------------------------------------------------------------- states

export type NameProblem = "empty" | "long" | "taken";

/** Why a state cannot have this name, or undefined. `except` is the state that gets the name. */
export function nameProblem(states: readonly State[], name: string, except?: string): NameProblem | undefined {
  if (name.trim() === "") return "empty";
  if (name.length > MAX_STATE_NAME) return "long";
  if (states.some((s) => s.name === name && s.id !== except)) return "taken";
  return undefined;
}

/** A name that no state has: "State 2", "State 3" and so on. */
export function nextStateName(states: readonly State[]): string {
  for (let n = states.length + 1; ; n++) {
    const name = `State ${n}`;
    if (!nameProblem(states, name)) return name;
  }
}

/** A name for a copy that no state has: "Drain mode (2)", "Drain mode (3)". */
export function copyName(states: readonly State[], name: string): string {
  const base = name.replace(/ \(\d+\)$/, "");
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const copy = base.slice(0, MAX_STATE_NAME - suffix.length).trimEnd() + suffix;
    if (!nameProblem(states, copy)) return copy;
  }
}

/** Add an empty state at the end. Every part follows the Default State in it. */
export function addState(states: readonly State[], id: string, name: string): readonly State[] {
  if (findState(states, id) || nameProblem(states, name)) return states;
  return [...states, newState(id, name)];
}

/** Add a copy of a state directly after it. The copy has the same entries. */
export function duplicateState(states: readonly State[], sourceId: string, id: string, name: string): readonly State[] {
  const index = states.findIndex((s) => s.id === sourceId);
  if (index < 0 || findState(states, id) || nameProblem(states, name)) return states;
  const copy: State = { ...states[index]!, id, name };
  return [...states.slice(0, index + 1), copy, ...states.slice(index + 1)];
}

export function renameState(states: readonly State[], id: string, name: string): readonly State[] {
  const state = findState(states, id);
  if (!state || state.name === name || nameProblem(states, name, id)) return states;
  return replaceState(states, { ...state, name });
}

/** Delete a state. The Default State stays. */
export function deleteState(states: readonly State[], id: string): readonly State[] {
  if (isDefaultState(states, id) || !findState(states, id)) return states;
  return states.filter((s) => s.id !== id);
}

/** True if the state can move one place to the left (-1) or to the right (1). The Default State stays first. */
export function canMoveState(states: readonly State[], id: string, by: -1 | 1): boolean {
  const index = states.findIndex((s) => s.id === id);
  const target = index + by;
  return index >= 1 && target >= 1 && target < states.length;
}

/** Move a state one place to the left (-1) or to the right (1). */
export function moveState(states: readonly State[], id: string, by: -1 | 1): readonly State[] {
  if (!canMoveState(states, id, by)) return states;
  const index = states.findIndex((s) => s.id === id);
  const next = [...states];
  [next[index], next[index + by]] = [next[index + by]!, next[index]!];
  return next;
}

/**
 * Put a deleted state back at a place in the list. Entries for parts that are
 * gone, or with a position that the part does not have, are left out.
 */
export function restoreState(states: readonly State[], state: State, index: number, parts: readonly Part[], doc?: StateContext): readonly State[] {
  if (findState(states, state.id)) return states;
  const byId = new Map(parts.map((part) => [part.id, part]));
  const kept = Object.entries(state.set).filter(([partId, position]) => {
    const part = byId.get(partId);
    return part !== undefined && findPosition(part.type, position, doc) !== undefined;
  });
  const name = nameProblem(states, state.name) ? copyName(states, state.name) : state.name;
  const at = Math.max(1, Math.min(states.length, index));
  const restored = pruneLevels(keepLines([state],doc)[0]!,id => builtInType(byId.get(id)?.type ?? "",doc) !== "tank");
  return [...states.slice(0, at), { ...restored, name, set: Object.fromEntries(kept) }, ...states.slice(at)];
}

// --------------------------------------------------------------- compare

export interface Change {
  readonly level?: true;
  /** The ID of the part. */
  readonly part: string;
  /** The position in the first state. */
  readonly from: string;
  /** The position in the second state. */
  readonly to: string;
}

/** The parts that have another position in state `toId` than in state `fromId`, in the order of the parts. */
export function compareStates(states: readonly State[], fromId: string, toId: string, parts: readonly Part[], doc?: TypeContext): Change[] {
  const changes: Change[] = [];
  const before = levelsIn(states,fromId), after = levelsIn(states,toId);
  for (const part of parts) {
    const from = positionOf(states, fromId, part, doc), to = positionOf(states, toId, part, doc);
    if (from && to && from.position !== to.position) changes.push({ part: part.id, from: from.position, to: to.position });
    if (before !== after && builtInType(part.type,doc) === "tank") {
      const a = levelEntry(before,part.id), b = levelEntry(after,part.id);
      if (!equalData(a,b)) changes.push({part:part.id,from:levelText(a),to:levelText(b),level:true});
    }
  }
  return changes;
}

/** Compare effective entries, including rates inherited from the first state. */
export function compareFlowRates(states: readonly State[], fromId: string, toId: string) {
  const a = flowsIn(states,fromId), b = flowsIn(states,toId);
  if (a === b) return [];
  const ids = new Set([...Object.keys(a ?? {}),...Object.keys(b ?? {})]);
  return [...ids].flatMap(line => {
    const from = flowEntry(a,line), to = flowEntry(b,line);
    return from === to ? [] : [{line,from:from ?? "Not set",to:to ?? "Not set"}];
  });
}

// ------------------------------------------------------- parts come and go

/** Remove the entries of these parts from every state. */
export function withoutParts(states: readonly State[], partIds: Iterable<string>): readonly State[] {
  const gone = new Set(partIds);
  if (gone.size === 0) return states;
  let changed = false;
  const next = states.map((state) => {
    const s = pruneLevels(withoutEntries(state, (id) => gone.has(id)),id => gone.has(id));
    if (s !== state) changed = true;
    return s;
  });
  return changed ? next : states;
}

/** Give each of these parts its first position in the Default State, if it has positions and no entry there. */
export function withNewParts(states: readonly State[], parts: readonly Part[], doc?: TypeContext): readonly State[] {
  let base = defaultState(states);
  for (const part of parts) {
    const first = positionsOf(part.type, doc)[0];
    if (first && entry(base, part.id) === undefined) base = withEntry(base, part.id, first.id);
  }
  return base === states[0] ? states : replaceState(states, base);
}

/**
 * The states after the parts of a drawing changed from `before` to `after`:
 * a part that is gone loses its entries in every state, and a new part gets
 * an entry in the Default State.
 */
export function followParts(states: readonly State[], before: readonly Part[], after: readonly Part[], doc?: StateContext): readonly State[] {
  states = keepLines(states,doc);
  if (before === after) return states;
  const was = new Set(before.map((part) => part.id)), is = new Set(after.map((part) => part.id));
  const pruned = withoutParts(states, [...was].filter((id) => !is.has(id)));
  return withNewParts(pruned, after.filter((part) => !was.has(part.id)), doc);
}

/** The first rule that the states break for these parts, in words, or undefined. */
export function statesProblem(states: readonly State[], parts: readonly Part[], doc?: StateContext): string | undefined {
  if (states.length === 0) return "there is no Default State";
  const byId = new Map(parts.map((part) => [part.id, part]));
  const ids = new Set<string>(), names = new Set<string>();
  for (const state of states) {
    if (ids.has(state.id)) return `the state ID "${state.id}" is used twice`;
    if (names.has(state.name)) return `the state name "${state.name}" is used twice`;
    if (state.name.trim() === "") return `state "${state.id}" has an empty name`;
    ids.add(state.id);
    names.add(state.name);
    if (state.levels !== undefined && (!state.levels || typeof state.levels !== "object" || Array.isArray(state.levels)))
      return `give the levels in "${state.name}" as an object with one entry per tank ID`;
    for (const [id,value] of Object.entries(state.levels ?? {})) {
      if (builtInType(byId.get(id)?.type ?? "",doc) !== "tank") return `the level for "${id}" in "${state.name}" needs a tank in the drawing`;
      try {readLevel(value);} catch (error) {return (error as Error).message;}
    }
    if (state.flows !== undefined && (!state.flows || typeof state.flows !== "object" || Array.isArray(state.flows)))
      return `give the flow rates in "${state.name}" as an object with one entry per line ID`;
    for (const [id,value] of Object.entries(state.flows ?? {})) {
      if (doc?.lines && !doc.lines.some(l => l.id === id)) return `the flow rate for "${id}" in "${state.name}" needs a pipe in the drawing`;
      try {readFlowRate(value);} catch (error) {return (error as Error).message;}
    }
    for (const [partId, position] of Object.entries(state.set)) {
      const part = byId.get(partId);
      if (!part) return `state "${state.id}" has an entry for part "${partId}", which is not in the drawing`;
      if (!findPosition(part.type, position, doc)) return `state "${state.id}" gives part "${partId}" the position "${position}", which a ${part.type} does not have`;
    }
  }
  return undefined;
}
