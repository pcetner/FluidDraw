// What the page does with the names of parts and the fluids of lines: the
// commands of the properties panel and of the settings, and what those show.
// Nothing here knows the markup of the page, so the page can change its look
// and tests can run every command.

import type { Line, Part, PartType, PartTypeId } from "../core/model";
import { findLine, findPart } from "../core/model";
import type { Fluid, LettersProblem, NameStyleId, Names, PartNameProblem } from "../core/names";
import {
  MAX_AREA, MAX_FLUID_LETTER, MAX_FLUID_NAME, MAX_LETTERS, MAX_NAME, exampleName, findFluid, findNameStyle, lettersOf, lettersProblem,
  DEFAULT_NAME_STYLE, nameStyles, numberAgain, partLabel, partNameProblem, partNames, resetLetters, setArea, setFluid, setLetters, setNameStyle,
  setPartName, settle, suggestionFor, addFluid, removeFluid, setFluidColor, lineName,
} from "../core/names";
import { allTypes } from "../core/parts";
import type { Drawing } from "../core/states";
import type { App } from "./app";
import { cleanName } from "./state-actions";

/** The name of a part as the page shows it, for example "WBV-001". */
export const labelOf = (app: App, part: Pick<Part, "id" | "type">): string => partLabel(app.doc, app.names, part);

/** A change that is one undo step, and what it did to the names on the drawing. */
export interface Outcome {
  /** The number of parts that have another name now. */
  readonly names: number;
  /** True while nothing else changed. `undo` works only then. */
  current(): boolean;
  undo(): void;
}

/** The parts that have another name in `after` than in `before`, with both names. */
function renamed(before: Drawing, after: { readonly doc: Drawing["doc"] } & Names): { readonly from: string; readonly to: string }[] {
  const was = partNames(before.doc, before), is = partNames(after.doc, after);
  const out: { from: string; to: string }[] = [];
  for (const [id, name] of is) {
    const old = was.get(id);
    if (old !== undefined && old !== name) out.push({ from: old, to: name });
  }
  return out;
}

/** Commit a change of the names, as one undo step. Null if nothing changed. */
function commit(app: App, next: Partial<Pick<Drawing, "doc" | "fluids" | "naming">>): Outcome | null {
  const before = app.drawing, loads = app.loads;
  app.commitNames(next);
  const after = app.drawing;
  if (after === before) return null;
  const current = (): boolean => app.loads === loads && app.drawing === after;
  return { names: renamed(before, after).length, current, undo() { if (current() && app.canUndo) app.undo(); } };
}

/** "3 names on the drawing changed." */
export function namesChanged(count: number): string {
  return count === 0 ? "No name on the drawing changed." : `${count} ${count === 1 ? "name" : "names"} on the drawing changed.`;
}

// ------------------------------------------------------- the name of a part

export const PART_NAME_MESSAGES: Readonly<Record<PartNameProblem, (name: string) => string>> = {
  empty: () => "A part needs a name. Type a name, or press Esc to keep the old name.",
  long: () => `This name is too long. Use ${MAX_NAME} characters or fewer.`,
  taken: (name) => `Another part has the name "${name}". Each part needs its own name.`,
};

/** What the properties panel shows about the name of a part. */
export interface NameInfo {
  /** The name on the page. */
  readonly name: string;
  /** True if the user typed the name. */
  readonly typed: boolean;
  /** The name that the part gets when the typed name is removed. It can have another number than before, if another part took the old one. */
  readonly suggestion: string;
}

export function nameInfo(app: App, part: Part): NameInfo {
  const name = labelOf(app, part);
  if (part.name === undefined) return { name, typed: false, suggestion: name };
  const free = settle(setPartName(app.doc, part.id, undefined), app.names, { doc: app.doc, names: app.names });
  const again = findPart(free, part.id);
  return { name, typed: true, suggestion: again ? suggestionFor(free, again, app.names) : "" };
}

/**
 * Give a part the name that the user typed, as one undo step. Returns the
 * problem if the name is not allowed. The name that the part has changes nothing.
 */
export function renamePart(app: App, id: string, text: string): PartNameProblem | undefined {
  const part = findPart(app.doc, id);
  const name = cleanName(text);
  if (!part || name === labelOf(app, part)) return undefined;
  const problem = partNameProblem(app.doc, app.names, id, name);
  if (problem) return problem;
  app.commitNames({ doc: setPartName(app.doc, id, name) });
  return undefined;
}

/** Remove the typed name of a part, so that it has its suggested name again. */
export function useSuggestedName(app: App, id: string): void {
  app.commitNames({ doc: setPartName(app.doc, id, undefined) });
}

// ------------------------------------------------------ the fluid of a line

export interface FluidChoice {
  /** The ID of the fluid. "" is "Not set". */
  readonly id: string;
  readonly label: string;
  readonly current: boolean;
}

export function fluidChoices(app: App, line: Line): FluidChoice[] {
  return [
    { id: "", label: "Not set", current: line.fluid === undefined },
    ...app.fluids.map((fluid) => ({ id: fluid.id, label: fluid.name, current: fluid.id === line.fluid })),
  ];
}

/** "Water line", or "Line" for a line with no fluid. */
export function lineTitle(app: App, line: Line): string {
  return lineName(app.fluids, line);
}

/** A change of the fluid of lines. */
export interface FluidChange extends Outcome {
  /** What the page tells the user, for example "Water is now the fluid of 3 lines. 2 names on the drawing changed." */
  readonly text: string;
}

/**
 * Give a line a fluid, or none with "". Every line that is connected to it
 * through junctions and parts gets the fluid too. A tank stops it. It is one
 * undo step. Null if no line changed.
 */
export function chooseFluid(app: App, lineId: string, fluidId: string): FluidChange | null {
  const fluid = findFluid(app.fluids, fluidId);
  if (!findLine(app.doc, lineId) || (fluidId !== "" && !fluid)) return null;
  const { doc, changed } = setFluid(app.doc, lineId, fluid?.id, {...app.states[0]!.set,...app.state.set},app.stateId);
  const outcome = changed > 0 ? commit(app, { doc }) : null;
  if (!outcome) return null;
  const lines = `${changed} ${changed === 1 ? "line" : "lines"}`;
  const text = fluid ? `${fluid.name} is now the fluid of ${lines}.` : `${lines} ${changed === 1 ? "has" : "have"} no fluid now.`;
  return { ...outcome, text: outcome.names > 0 ? `${text} ${namesChanged(outcome.names)}` : text };
}

// --------------------------------------------------------- settings: names

export const LETTERS_MESSAGES: Readonly<Record<LettersProblem, (max: number) => string>> = {
  empty: () => "The letters cannot be empty. The old letters stay.",
  long: (max) => `These letters are too long. Use ${max} ${max === 1 ? "character" : "characters"} or fewer.`,
  space: () => "The letters cannot have a space.",
};

export interface LettersRow {
  readonly type: PartType;
  /** The letters now. */
  readonly letters: string;
  /** True if the user changed the letters of the style. */
  readonly edited: boolean;
  /** What to know about the default letters, for example "Not from ISA-5.1". Empty after an edit. */
  readonly note: string;
  /** The name of the first part of this type, for example "WBV-001". */
  readonly example: string;
}

export interface NameSettings {
  readonly styles: readonly { readonly id: NameStyleId; readonly name: string; readonly current: boolean }[];
  /** What the style is, in a few sentences. */
  readonly about: string;
  readonly rows: readonly LettersRow[];
  /** True if a row has other letters than the style. */
  readonly edited: boolean;
}

export function nameSettings(app: App): NameSettings {
  const naming = app.naming;
  const style = findNameStyle(naming.style) ?? nameStyles[0]!;
  const rows = allTypes(app.doc).map((type): LettersRow => {
    const edited = naming.letters[type.type] !== undefined;
    return { type, letters: lettersOf(naming, type.type, app.doc), edited, note: edited ? "" : style.notes[type.type] ?? "", example: exampleName(app.names, type.type, app.doc) };
  });
  return {
    // A drawing that has the present letters does not need the earlier ones.
    styles: nameStyles.filter((s) => s.id !== DEFAULT_NAME_STYLE || s.id === style.id).map((s) => ({ id: s.id, name: s.name, current: s.id === style.id })),
    about: style.about, rows, edited: rows.some((row) => row.edited),
  };
}

/** Give a part type other letters. Returns the problem if the letters are not allowed, or what changed, or null for no change. */
export function setTypeLetters(app: App, type: PartTypeId, text: string): LettersProblem | Outcome | null {
  const letters = text.trim();
  const problem = lettersProblem(letters, MAX_LETTERS);
  if (problem) return problem;
  return commit(app, { naming: setLetters(app.naming, type, letters, app.doc) });
}

/** Use another name style, with its default letters. */
export function chooseNameStyle(app: App, id: string): Outcome | null {
  const style = findNameStyle(id);
  return style ? commit(app, { naming: setNameStyle(app.naming, style.id) }) : null;
}

export function useDefaultLetters(app: App): Outcome | null {
  return commit(app, { naming: resetLetters(app.naming) });
}

// ------------------------------------------------------- settings: numbers

export interface NumberSettings {
  /** The number range of the drawing: the digit before the number. */
  readonly area: number;
  /** The ranges to choose from, as "0XX" to "9XX". */
  readonly ranges: readonly { readonly area: number; readonly label: string }[];
  /** A name in the range that is chosen in the list, for example "WBV-101". */
  readonly example: string;
  /** What a change to the range in the list does. Null if the list has the range of the drawing. */
  readonly preview: { readonly count: number; readonly first: { readonly from: string; readonly to: string } | null } | null;
}

/** The settings of the numbers. `chosen` is the range that the list shows, which can be another range than the drawing has. */
export function numberSettings(app: App, chosen: number = app.naming.area): NumberSettings {
  const next: Names = { fluids: app.fluids, naming: setArea(app.naming, chosen) };
  const hyphen = (findNameStyle(app.naming.style) ?? nameStyles[0]!).id !== "iso";
  const changes = next.naming === app.naming ? null : renamed(app.drawing, { doc: settle(app.doc, next, { doc: app.doc, names: app.names }), ...next });
  return {
    area: app.naming.area,
    ranges: Array.from({ length: MAX_AREA + 1 }, (_, area) => ({ area, label: hyphen ? `${area}XX` : `Circuit ${area}` })),
    example: exampleName(next, "ball-valve"),
    preview: changes && { count: changes.length, first: changes[0] ?? null },
  };
}

/** Use another number range, as one undo step. */
export function chooseArea(app: App, area: number): Outcome | null {
  return commit(app, { naming: setArea(app.naming, area) });
}

/** Number all parts again from 1, from left to right and top to bottom, as one undo step. A typed name stays. */
export function numberPartsAgain(app: App): Outcome | null {
  return commit(app, { doc: numberAgain(app.doc, app.names) });
}

// -------------------------------------------------------- settings: fluids

export interface FluidRow {
  readonly fluid: Fluid;
  /** The number of lines that have the fluid. */
  readonly lines: number;
}

export function fluidRows(app: App): FluidRow[] {
  return app.fluids.map((fluid) => ({ fluid, lines: app.doc.lines.filter((line) => line.fluid === fluid.id).length }));
}

export const createFluid = (app: App): Outcome | null => commit(app, { fluids: addFluid(app.fluids) });
export const deleteFluid = (app: App, id: string): Outcome | null => commit(app, { fluids: removeFluid(app.doc, app.fluids, id) });
export const chooseFluidColor = (app: App, id: string, color: string): Outcome | null => commit(app, { fluids: setFluidColor(app.fluids, id, color) });

/** Give a fluid another letter. Returns the problem, or what changed, or null for no change. */
export function setFluidLetter(app: App, id: string, text: string): LettersProblem | Outcome | null {
  const letter = text.trim();
  const problem = lettersProblem(letter, MAX_FLUID_LETTER);
  if (problem) return problem;
  if (findFluid(app.fluids, id)?.letter === letter) return null;
  return commit(app, { fluids: app.fluids.map((fluid) => (fluid.id === id ? { ...fluid, letter } : fluid)) });
}

export type FluidNameProblem = "empty" | "long" | "taken";

export const FLUID_NAME_MESSAGES: Readonly<Record<FluidNameProblem, (name: string) => string>> = {
  empty: () => "A fluid needs a name. The old name stays.",
  long: () => `This name is too long. Use ${MAX_FLUID_NAME} characters or fewer.`,
  taken: (name) => `Another fluid has the name "${name}". Each fluid needs its own name.`,
};

/** Give a fluid another name. Returns the problem, or what changed, or null for no change. */
export function setFluidName(app: App, id: string, text: string): FluidNameProblem | Outcome | null {
  const name = cleanName(text);
  if (name === "") return "empty";
  if (name.length > MAX_FLUID_NAME) return "long";
  if (app.fluids.some((fluid) => fluid.id !== id && fluid.name.toLowerCase() === name.toLowerCase())) return "taken";
  if (findFluid(app.fluids, id)?.name === name) return null;
  return commit(app, { fluids: app.fluids.map((fluid) => (fluid.id === id ? { ...fluid, name } : fluid)) });
}
