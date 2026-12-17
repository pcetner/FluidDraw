import { keyText } from "./options";
// The menus as data: what each menu lists, and what each line does. The page
// draws a menu from these lists (overlay-ui.ts). Nothing here knows the
// markup, so tests can read a menu and run its commands.

import { canPaste, copySelection, duplicateSection, paste } from "./clipboard";
import { collapseSections, makeSection, selectedOutline, selectedSection, ungroup } from "./section-actions";
import type { PartTypeId, Role, Section, Vec } from "../core/model";
import { groupsOf, typesIn } from "../core/parts";
import { deleteSelection, flipSelection, selectAll, turnSelection } from "./actions";
import type { App } from "./app";
import type { Hit } from "./hit";
import type { IconName } from "./icons";
import { addPartAt, autoRoute, hasOwnRoute, mergePipes, mergePlan, nameChoices, setNameSide } from "./selection-actions";
import type { AlsoChanged, Removed } from "./state-actions";
import { levelsIn } from "../core/states";
import { isUse, childState } from "../core/child";
import { childLink } from "../core/model";
import type { Drawing } from "../core/states";
import { card, duplicate, move, remove, setPositions, tabCommands } from "./state-actions";
import { startCopy } from "./value-actions";

/** One line of a menu that does something. */
export interface Item {
  readonly kind: "item";
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName;
  /** The shortcut, shown at the right edge. */
  readonly keys?: string;
  readonly disabled?: boolean;
  /** Why the line is there or why it is off, as a tooltip. */
  readonly help?: string;
  readonly run?: () => void;
  /** A second list that opens in place of the menu. */
  readonly items?: readonly Entry[];
}

/** A row of buttons of which one is pressed, such as Open and Closed. */
export interface Choices {
  readonly kind: "choices";
  readonly label: string;
  readonly choices: readonly { readonly id: string; readonly label: string; readonly role: Role | null; readonly current: boolean; readonly run: () => void }[];
}

export type Entry = Item | Choices
  | { readonly kind: "separator" }
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "note"; readonly text: string };

const separator: Entry = { kind: "separator" };

/** The lines of a menu that do something, with the lines of the second lists. */
export function items(entries: readonly Entry[]): Item[] {
  return entries.flatMap((entry) => (entry.kind === "item" ? [entry, ...items(entry.items ?? [])] : []));
}

// --------------------------------------------------------- right-click menu

/** What a right-click is on. */
export type Target =
  | { readonly kind: "part" | "line" | "junction" | "note"; readonly id: string }
  | { readonly kind: "empty" };

/** A port belongs to its part, and a loose end to its line. */
export function targetOf(hit: Hit): Target {
  switch (hit.kind) {
    case "port": return { kind: "part", id: hit.part };
    case "loose": return { kind: "line", id: hit.line };
    case "note": case "part": case "line": case "junction": return { kind: hit.kind, id: hit.id };
    case "empty": return { kind: "empty" };
  }
}

/**
 * The selection that the menu acts on. A right-click on an item that is not
 * selected selects only that item. A right-click on a selected item keeps the
 * selection, and a right-click on the empty drawing clears it.
 */
export function selectFor(app: App, target: Target): void {
  app.cancelPending();
  if (target.kind === "empty") app.select([]);
  else if (!app.selection.has(target.id)) app.select([target.id]);
}

/** What the page does for the right-click menu. */
export interface ContextHost {
  tidy?(parts: readonly string[]): void;
  arrange?(parts: readonly string[]): void;
  editSymbol?(part: string): void;
  /** Show the whole drawing. */
  fit(): void;
  /** Tell the user that a change of the Default State also changed other states. */
  tell(change: AlsoChanged | null): void;
}

/** One line for each part type, under the names of the groups. A choice puts the part at `at`. */
function partItems(app: App, at: Vec): Entry[] {
  return groupsOf(app.doc).flatMap((group): Entry[] => [
    { kind: "heading", text: group.name },
    ...typesIn(group.id, app.doc).map((type): Entry => ({
      kind: "item", id: `add-${type.type}`, label: type.name, run: () => { addPartAt(app, type.type as PartTypeId, at); },
    })),
  ]);
}

/** Commands shared by the sub-schematic, its outline and its parts. */
export function sectionCommands(app: App, owner: Section): Item[] {
  const commands: Item[] = [];
  if (app.focus === null) commands.push({kind:"item",id:"edit-section",label:"Edit in new tab",run:() => app.editSection?.(owner.id)});
  commands.push({kind:"item",id:"toggle-section",label:owner.collapsed ? "Open sub-schematic" : "Collapse sub-schematic",
    run:() => collapseSections(app,!owner.collapsed,owner.id)});
  return commands;
}

/**
 * The right-click menu for the selection that `selectFor` made. The position
 * comes first, because a change of position is the most common action. `at`
 * is the place of the click on the page, where a new part goes.
 */
export function contextMenu(app: App, target: Target, at: Vec, host: ContextHost): Entry[] {
  const selected = app.selected();
  const tidy: Entry[] = selected.parts.length && host.tidy ? [{kind:"item", id:"tidy", label:"Tidy the layout", run:() => host.tidy!(selected.parts)}] : [];
  if (selected.parts.length && host.arrange) tidy.push({kind:"item",id:"arrange",label:"Arrange again from the start",run:() => host.arrange!(selected.parts)});
  const remove: Entry = { kind: "item", id: "delete", label: "Delete", icon: "trash", keys: keyText("delete"), run: () => deleteSelection(app) };
  const route = (): Entry => {
    const own = hasOwnRoute(app.canvasDoc, selected.lines);
    return {
      kind: "item", id: "auto-route", label: "Automatic route", icon: "line", disabled: !own,
      help: own ? "Remove the corners that you made. FluidDraw finds the route again." : "This line already has the automatic route.",
      run: () => { autoRoute(app, selected.lines); },
    };
  };
  const merge = (): Entry => {
    const can = !!mergePlan(app, selected.lines);
    return {
      kind: "item", id: "merge-pipes", label: "Merge with the pipe beside it", icon: "line", disabled: !can,
      help: can ? "Make one pipe of the part where the two pipes run along each other." : "No pipe from the same junction runs close beside this pipe.",
      run: () => { mergePipes(app, selected.lines); },
    };
  };
  const note = selectedOutline(app);
  const section = selectedSection(app);
  if (section) return [...sectionCommands(app,section),
    {kind:"item",id:"copy-section",label:"Copy sub-schematic", keys:keyText("copy-parts"),run:() => { copySelection(app); }},
    {kind:"item",id:"duplicate-section",label:"Duplicate sub-schematic",keys:keyText("duplicate-section"),run:() => { duplicateSection(app); }},
    {kind:"item",id:"ungroup",label:"Ungroup",run:() => ungroup(app,section)},remove];
  const owner = app.doc.sections?.find(s => target.kind === "note" && s.outline === target.id || target.kind === "part" && s.members.includes(target.id));
  const commands: Entry[] = owner ? sectionCommands(app,owner) : selected.parts.length || note ? [{kind:"item",id:"make-section",keys:keyText("make-section"),
    label:note ? "Make sub-schematic from this outline" : "Make sub-schematic",run:() => makeSection(app)}] : [];
  switch (target.kind) {
    case "part": {
      const entries: Entry[] = [];
      const model = card(app);
      if (model) {
        entries.push({
          kind: "choices", label: `Position in ${model.stateName}`,
          choices: model.positions.map((choice) => ({
            id: choice.id!, label: choice.label, role: choice.role, current: choice.current,
            run: () => host.tell(setPositions(app, model.parts, () => choice.id!)),
          })),
        }, separator);
      }
      entries.push(
        { kind: "item", id: "turn-right", label: "Turn right", icon: "turnr", keys: keyText("turn-right"), run: () => turnSelection(app, 90) },
        { kind: "item", id: "turn-left", label: "Turn left", icon: "turnl", keys: keyText("turn-left"), run: () => turnSelection(app, -90) },
        { kind: "item", id: "flip-horizontal", label: "Flip left to right", icon: "mirrorX", keys: keyText("flip-horizontal"), run: () => flipSelection(app, "horizontal") },
        { kind: "item", id: "flip-vertical", label: "Flip top to bottom", icon: "mirrorY", keys: keyText("flip-vertical"), run: () => flipSelection(app, "vertical") },
      );
      const sides = nameChoices(app);
      if (sides.length) entries.push({kind:"item",id:"name-position",label:"Name position",items:sides.map(s => ({
        kind:"item" as const,id:"name-"+s.id,label:s.id === "automatic" ? "Automatic" : s.label,disabled:s.current,help:s.help,
        run:() => setNameSide(app,s.id)}))});
      if (selected.lines.length > 0) entries.push(route());
      if (host.editSymbol && app.selection.size === 1) entries.push({ kind:"item", id:"edit-symbol", label:"Edit symbol", icon:"pen", run:()=>host.editSymbol!(target.id) });
      entries.push(...commands,...tidy, separator, remove);
      return entries;
    }
    case "line":
      return [
        ...(app.selection.size === 1 ? [{ kind: "item", id: "copy-line-data", label: "Copy line data", icon: "copy", keys: keyText("copy-line-data"), run: () => { startCopy(app); } } as const] : []),
        route(),
        merge(),
        { kind: "item", id: "add-part", label: "Add a part here", icon: "plus", help: "Put a part into this line", items: partItems(app, at) },
        ...tidy, separator, remove,
      ];
    case "note": case "junction":
      return [...commands,...tidy, remove];
    case "empty": {
      const empty = app.doc.parts.length + app.doc.junctions.length + app.doc.lines.length + (app.doc.notes?.length ?? 0) === 0;
      return [
        { kind: "item", id: "add-part", label: "Add a part here", icon: "plus", items: partItems(app, at) },
        separator,
        ...(canPaste(app) ? [{kind:"item",id:"paste",label:"Paste",keys:keyText("paste-parts"),run:() => { paste(app); }} as const] : []),
        { kind: "item", id: "select-all", label: "Select all", icon: "select", keys: keyText("select-all"), disabled: empty, run: () => selectAll(app) },
        { kind: "item", id: "fit", label: "Fit the drawing", icon: "search", keys: keyText("fit"), run: () => host.fit() },
      ];
    }
  }
}

// --------------------------------------------------------------- state menu

/** What the page does for the menu of a state. */
export interface StateHost {
  /** Put a text field in place of the tab. */
  rename(id: string): void;
  /** Tell the user, with a way back. */
  deleted(removed: Removed): void;
  say(text: string): void;
}

function hasTimedLevel(drawing: Pick<Drawing,"states"|"doc">, state: string): boolean {
  return Object.values(levelsIn(drawing.states,state) ?? {}).some(v => typeof v === "object") ||
    drawing.doc.parts.some(p => isUse(p) && p[childLink].display === "in-place" && hasTimedLevel(p[childLink].copy,childState(p,state)));
}

/** The menu of one state. The Default State cannot move and cannot be deleted. */
export function stateMenu(app: App, id: string, host: StateHost): Entry[] {
  const commands = tabCommands(app, id);
  const entries: Entry[] = [
    { kind: "item", id: "rename", label: "Rename", icon: "pen", keys: keyText("rename"), run: () => host.rename(id) },
    {
      kind: "item", id: "duplicate", label: "Duplicate", icon: "copy",
      run: () => { const copy = duplicate(app, id); if (copy) host.say(`Made "${copy.name}", a copy of the state.`); },
    },
  ];
  if (id === app.stateId && hasTimedLevel(app,id))
    entries.push({kind:"item",id:"replay-levels",label:"Play the tank levels again",run:() => {app.levelReplay++; app.invalidate();}});
  if (!commands.remove) {
    const name = app.states[0]!.name;
    return [...entries, separator, { kind: "note", text: `The other states follow ${name}, so it stays first and cannot be deleted.` }];
  }
  return [
    ...entries,
    { kind: "item", id: "move-left", label: "Move left", icon: "left", disabled: !commands.left, run: () => move(app, id, -1) },
    { kind: "item", id: "move-right", label: "Move right", icon: "right", disabled: !commands.right, run: () => move(app, id, 1) },
    separator,
    { kind: "item", id: "delete", label: "Delete", icon: "trash", run: () => { const removed = remove(app, id); if (removed) host.deleted(removed); } },
  ];
}

// ---------------------------------------------------------------- main menu

export interface MainHost {
  sections?(collapsed: boolean): void;
  tidy?(): void;
  arrange?(): void;
  newDrawing(): void;
  openFile(): void;
  checkDrawing(): void;
  settings(): void;
  shortcuts(): void;
  /** Change between the dark and the light colours. */
  theme(): void;
  /** True while the page has the dark colours. */
  readonly dark: boolean;
  /** Hide the names of the parts on the drawing, or show them again. */
  names(): void;
  /** True while the drawing shows the names of the parts. */
  readonly namesShown: boolean;
  /** Show the license and where the drawings are stored. */
  about(): void;
}

export function mainMenu(host: MainHost): Entry[] {
  return [
    { kind: "item", id: "new", label: "New drawing", icon: "file", run: () => host.newDrawing() },
    { kind: "item", id: "open", label: "Open file", icon: "open", keys: keyText("open"), run: () => host.openFile() },
    { kind: "item", id: "check-drawing", label: "Check drawing", run: () => host.checkDrawing() },
    ...(host.sections ? [{kind:"item",id:"collapse-all",label:"Collapse all sub-schematics",run:() => host.sections!(true)},
      {kind:"item",id:"open-all",label:"Open all sub-schematics",run:() => host.sections!(false)}] as const : []),
    ...(host.tidy ? [{kind:"item", id:"tidy", label:"Tidy the layout", run:host.tidy} as const] : []),
    ...(host.arrange ? [{kind:"item", id:"arrange", label:"Arrange again from the start", run:host.arrange} as const] : []),
    separator,
    { kind: "item", id: "settings", label: "Drawing settings", icon: "gear", run: () => host.settings() },
    { kind: "item", id: "shortcuts", label: "Shortcuts", icon: "keys", keys: keyText("shortcuts"), run: () => host.shortcuts() },
    {
      kind: "item", id: "names", label: host.namesShown ? "Hide the part names" : "Show the part names", icon: "text",
      help: host.namesShown ? "Hide the names of the parts on the drawing. The panels still show them." : "Show the name of each part beside its symbol.",
      run: () => host.names(),
    },
    { kind: "item", id: "theme", label: host.dark ? "Light theme" : "Dark theme", icon: "theme", run: () => host.theme() },
    separator,
    { kind: "item", id: "about", label: "About and license", run: () => host.about() },
  ];
}
