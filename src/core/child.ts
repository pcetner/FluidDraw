import type { Schematic } from "./file";
import { fileCoordinate, layoutPoint, write } from "./file";
import { builtInType, childLink, findPart, permanentId } from "./model";
import type { Document, Part, ParentPort, Vec } from "./model";
import { add, grow, partBounds, partPorts, sub } from "./geometry";
import { normalise, replacePart } from "./edit";
import { revisionCopy, revisions } from "./revision";
import { partNames } from "./names";
import { equalData } from "./json";

import { CHILD_TYPE, isUse, parentPorts } from "./child-geometry";
export { CHILD_TYPE, blockType, childOrigin, childType, insidePoint, isUse, parentPorts } from "./child-geometry";
export interface ChildLink {
  drawingId: string;
  revision: string;
  date: string;
  check: string;
  copy: Schematic;
  display: "block" | "in-place";
  states: Readonly<Record<string,string>>;
  layout?: {
    moves: Record<string,{before:Vec;after:Vec}>;
    routes: Record<string,{before: readonly Vec[]; after: readonly Vec[]}>;
  };
}
export type Use = Part & {readonly [childLink]: ChildLink};

export const uses = (file: Schematic) => file.doc.parts.filter(isUse);
export function childState(use: Use, state: string): string {
  const link=use[childLink];
  return Object.hasOwn(link.states,state) ? link.states[state]! : link.copy.states[0]!.id;
}

/** Duplicate a state's choices and drop choices for deleted states in the same undo step. */
export function followChildStates(doc:Document, states:Schematic["states"], source=states[0]!.id): Document {
  let changed=false;
  const parts=doc.parts.map(p=>{
    if (!isUse(p)) return p;
    const link=p[childLink], choices=Object.fromEntries(states.map(s=>[s.id,
      Object.hasOwn(link.states,s.id) ? childState(p,s.id) : childState(p,source)]));
    if (equalData(link.states,choices)) return p;
    changed=true;
    return {...p,[childLink]:{...link,states:choices}};
  });
  return changed ? {...doc,parts} : doc;
}

export function checkCode(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8,"0");
}
const codes = new WeakMap<Schematic,string>();
export function contentCode(file: Schematic): string {
  let code = codes.get(file);
  if (!code) { code = checkCode(write(file)); codes.set(file,code); }
  return code;
}
export function sourceId(file: Schematic): string {
  const first = revisions(file)[0];
  if (!first) throw new Error("Save a revision before inserting this schematic.");
  return String(first.drawingId ?? ("revision-" + checkCode(first.date + JSON.stringify(first.content))));
}

export function markParentPort(doc: Document, item: string, which: "from" | "to" | "connector", value: string): Document {
  const name = value.trim();
  if (name.length > 80 || /[\x00-\x1f]/.test(name)) throw new Error("Give the connection a name of up to 80 characters on one line.");
  function marked<T extends {parentPort?: ParentPort}>(owner: T) {
    const {parentPort,...rest} = owner;
    return name ? {...rest,parentPort:{...parentPort,id:parentPort?.id ?? permanentId(),name}} : rest;
  }
  if (which === "connector") {
    const part = findPart(doc,item);
    if (!part || builtInType(part.type,doc) !== "off-page-connector") throw new Error("Select an off-page connector.");
    return replacePart(doc,marked(part));
  }
  return {...doc,lines:doc.lines.map(line => {
    if (line.id !== item) return line;
    const end = line[which];
    if (!("point" in end)) throw new Error("Select an open line end.");
    return {...line,[which]:marked(end)};
  })};
}

export function makeUse(file: Schematic, source: Schematic, revision: string, id: string, at: Vec, name?: string): Use {
  if (revision === "now") throw new Error("Choose a saved child revision.");
  const copy = revisionCopy(source,revision), names = new Set([...partNames(file.doc,file).values()].map(n=>n.toUpperCase()));
  checkChildAncestry(file, sourceId(source), copy);
  let label = name?.trim() || copy.title.slice(0,36);
  if (!name) for (let i=2; names.has(label.toUpperCase()); i++) label = copy.title.slice(0,34) + " " + i;
  if (names.has(label.toUpperCase()) || !label || label.length>40 || /[\x00-\x1f]/.test(label)) throw new Error("Give this use a unique name of up to 40 characters.");
  const states=Object.fromEntries(file.states.map(s=>[s.id,copy.states[0]!.id]));
  return {id,type:CHILD_TYPE,at,angle:0,name:label,[childLink]:{copy,drawingId:sourceId(source),revision,date:revisions(source).find(r=>r.label===revision)!.date,check:contentCode(copy),display:"block",states}};
}

export function checkChildAncestry(parent: Schematic, drawingId: string, copy: Schematic) {
  const ancestors = new Set(revisions(parent).length ? [sourceId(parent)] : []);
  function visit(id: string, drawing: Schematic) {
    if (ancestors.has(id)) throw new Error("A drawing cannot be inserted into itself, including through another drawing.");
    ancestors.add(id);
    for (const use of uses(drawing)) visit(use[childLink].drawingId, use[childLink].copy);
    ancestors.delete(id);
  }
  visit(drawingId, copy);
}

export function setChildState(doc: Document, use: Use, parent: string, state: string): Document {
  const link = use[childLink];
  if (!link.copy.states.some(s => s.id === state)) throw new Error("Choose a state in the child revision.");
  return replacePart(doc,{...use,[childLink]:{...link,states:{...link.states,[parent]:state}}});
}

export function displayChild(doc: Document, use: Use, display: ChildLink["display"]): Document {
  const link = use[childLink];
  if (display === link.display) return doc;
  const {layout,...base} = link;
  const moves: NonNullable<ChildLink["layout"]>["moves"] = Object.create(null);
  const routes: NonNullable<ChildLink["layout"]>["routes"] = Object.create(null);
  function movedPoint(p: Vec): Vec {
    const at: Vec = [fileCoordinate(p[0]), fileCoordinate(p[1])];
    if (!layoutPoint(at)) throw new Error("The child layout would move a part or bend outside the drawing limits.");
    return at;
  }
  const next = {...use,[childLink]:{...base,display,...(display==="in-place" && {layout:{moves,routes}})}};
  const outline = grow(partBounds(next,doc),20);
  const parts = doc.parts.map(p => {
    if (p.id === use.id) return next;
    if (display === "block") {
      const move=layout && Object.hasOwn(layout.moves,p.id) && layout.moves[p.id];
      if (!move) return p;
      return {...p,at:equalData(p.at,move.after) ? move.before : movedPoint(add(move.before,sub(p.at,move.after)))};
    }
    const b = partBounds(p,doc);
    if (b.x0>=outline.x1 || b.x1<=outline.x0 || b.y0>=outline.y1 || b.y1<=outline.y0) return p;
    const choices: Vec[] = [[outline.x0-b.x1,0],[outline.x1-b.x0,0],[0,outline.y0-b.y1],[0,outline.y1-b.y0]];
    const delta = choices.sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))[0]!;
    const at=movedPoint(add(p.at,delta));
    moves[p.id]={before:p.at,after:at};
    return {...p,at};
  });
  const lines=doc.lines.map(line=>{
    if (!line.bends.length || !("part" in line.from) || !("part" in line.to)) return line;
    const from=moves[line.from.part], to=moves[line.to.part];
    if (!from || !to) return line;
    const delta=sub(from.after,from.before);
    return equalData(delta,sub(to.after,to.before)) ? {...line,bends:line.bends.map(p=>movedPoint(add(p,delta)))} : line;
  });
  const nextDoc = normalise({...doc,parts,lines});
  return {...nextDoc,lines:nextDoc.lines.map((line,i) => {
    const before = doc.lines[i]!;
    if (display === "in-place" && !equalData(before.bends,line.bends)) routes[line.id]={before:before.bends,after:line.bends};
    const saved = layout && Object.hasOwn(layout.routes,line.id) && layout.routes[line.id];
    return saved && equalData(saved.after,before.bends) ? {...line,bends:saved.before} : line;
  })};
}
export function portChanges(before: Schematic, after: Schematic): string[] {
  const next = parentPorts(after.doc);
  return parentPorts(before.doc).flatMap(p => {
    const q = next.find(q => p.id === q.id);
    return !q ? ["Removed port "+p.name+"."] : q.name!==p.name ? ["Renamed port "+p.name+" to "+q.name+"."] : [];
  });
}
export function updateChild(doc: Document, use: Use, source: Schematic, revision: string): Document {
  const old = use[childLink];
  if (old.drawingId !== sourceId(source) || revision === "now") throw new Error("Choose a saved revision of the same drawing.");
  const copy = revisionCopy(source,revision), ids = new Set(parentPorts(copy.doc).map(p=>p.id));
  const ports = partPorts(use,doc);
  const lines = doc.lines.map(line => {
    function end(which: "from" | "to") {
      const e = line[which];
      return "part" in e && e.part === use.id && !ids.has(e.port) ? {point:ports.find(p=>p.name===e.port)!.at} : e;
    }
    return {...line,from:end("from"),to:end("to")};
  });
  let result = displayChild({...doc,lines},use,"block");
  const block = findPart(result,use.id)! as Use;
  const updated = {...block,[childLink]:{...block[childLink],copy,revision,date:revisions(source).find(r=>r.label===revision)!.date,check:contentCode(copy),
    states:Object.fromEntries(Object.entries(old.states).filter(([,s])=>copy.states.some(state=>state.id===s)))}};
  result = replacePart(result,updated);
  return normalise(displayChild(result,updated,old.display));
}


