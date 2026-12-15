import type { Part, TypeContext } from "../core/model";
import { equalData } from "../core/json";
import { isSectionBox, unfold } from "../core/section";
import { isUse } from "../core/child";
import { fileCoordinate, layoutPoint } from "../core/file";
import { MAX_NAME, nameKey, partNames } from "../core/names";
import type { State } from "../core/states";
import { levelEntry, setLevel, setPosition } from "../core/states";
import type { App } from "./app";

export interface PartCopy {
  parts: readonly Part[];
  states: readonly State[];
  types: TypeContext;
  drawing: number;
}

export function copyParts(app: App): PartCopy | undefined {
  const parts = app.canvasDoc.parts.filter(p => app.selection.has(p.id) && !isUse(p) && !isSectionBox(p));
  if (!parts.length || parts.length !== app.selection.size) return undefined;
  return {parts,states:app.states,types:app.doc.library ? {library:app.doc.library} : {},drawing:app.loads};
}

export function pasteParts(app: App, copy: PartCopy, offset: number) {
  if (app.revisionCompare || app.childFocus || app.childPath.length) {app.readOnlyMessage(); return false;}
  const prepared: Part[] = [], taken = new Set([...partNames(app.doc,app.names).values()].map(nameKey));
  for (const p of copy.parts) {
    const ownType = (doc: TypeContext) => doc.library?.types.find(t => t.id === p.type);
    if (!equalData(ownType(copy.types),ownType(app.doc))) {
      app.message("The drawing needs the same definition of "+p.type+" to paste this part.");
      return false;
    }
    const at = [fileCoordinate(p.at[0]+offset),fileCoordinate(p.at[1]+offset)];
    if (!layoutPoint(at)) {app.message("The copy would be outside the drawing limits."); return false;}
    const {name,number,parentPort,...rest} = p;
    let label = name;
    for (let n = 2; label && taken.has(nameKey(label)); n++) {
      const suffix = " ("+n+")";
      label = name!.replace(/ \(\d+\)$/,"").slice(0,MAX_NAME-suffix.length).trimEnd()+suffix;
    }
    if (label) taken.add(nameKey(label));
    prepared.push({...rest,...(label && {name:label}),at});
  }
  let states = app.states;
  const copies = prepared.map(p => {
    const part = {...p,id:app.ids("part")};
    for (const [i,state] of app.states.entries()) {
      const old = i === 0 ? copy.states[0] : copy.states.find(s => copy.drawing === app.loads ? s.id === state.id : s.name === state.name);
      if (!old) continue;
      const value = levelEntry(old.levels,p.id);
      if (value !== undefined) states = setLevel(states,state.id,part,value,app.doc);
      if (Object.hasOwn(old.set,p.id)) states = setPosition(states,state.id,part,old.set[p.id]!,app.doc);
    }
    return part;
  });
  const view = app.canvasDoc;
  app.commitDrawing({doc:unfold({...view,parts:[...view.parts,...copies]},app.doc),states},copies.map(p => p.id));
  return true;
}
