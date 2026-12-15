import type { CloseUp, Document, End, Line, OwnType, Part, Port, Rect, Section, SectionBox, Side, Vec } from "./model";
import { closeUp } from "./close-up";
import { followExtras } from "./section-extras";
import { cleanOffsets, extendOffsets, offsetView } from "./section-offsets";
import { partNames, type Names } from "./names";
import { endKey, portKey, sameEnd } from "./connect";
import { routesFor } from "./route";
import { equalData } from "./json";
import { findPart, isPortEnd } from "./model";
import { add, grow, partBounds, partPorts, rectOf, keepCorners, repairLine, same, sameRoute, snapPoint, sub } from "./geometry";
import { drawingTextWidth, noteBounds } from "./notes";

export interface Boundary { line: Line; which: "from" | "to"; side: Side; order: number }
export interface SectionLayout {
  section: Section;
  footprint: Rect;
  boundary: Boundary[];
  box: SectionBox;
  ports: Port[];
}

export const contains = (outer: Rect, inner: Rect) =>
  outer.x0 <= inner.x0 && outer.y0 <= inner.y0 && outer.x1 >= inner.x1 && outer.y1 >= inner.y1;

export function partsInOutline(doc: Document, outline: string) {
  const n = doc.notes?.find(n => n.id === outline && n.kind === "rectangle");
  return n ? doc.parts.filter(p => contains(noteBounds(n),partBounds(p,doc))).map(p => p.id) : [];
}

export function extraMemberIds(doc: Pick<Document,"notes" | "junctions" | "lines">) {
  const ids = new Set(doc.notes?.map(n => n.id));
  for (const j of doc.junctions) ids.add(j.id);
  for (const l of doc.lines) if ("point" in l.from || "point" in l.to) ids.add(l.id);
  return ids;
}

const layouts = new WeakMap<Document,ReturnType<typeof analyze>>();

export function sectionLayout(doc: Document) {
  let result = layouts.get(doc);
  if (!result) { result = analyze(doc); layouts.set(doc,result); }
  return result;
}

export function portName(section: Section, id: string) {
  return section.portNames && Object.hasOwn(section.portNames,id) ? section.portNames[id] : undefined;
}

function crossing(route: Vec[], r: Rect, reverse: boolean): Pick<Boundary,"side" | "order"> {
  for (let i = 1; i < route.length; i++) {
    const index = reverse ? route.length-1-i : i;
    const p = route[index]!, q = route[index+(reverse ? 1 : -1)]!;
    if (q[1] === p[1] && p[1] >= r.y0 && p[1] <= r.y1) {
      if (q[0] >= r.x0 && p[0] < r.x0) return {side:"left",order:p[1]};
      if (q[0] <= r.x1 && p[0] > r.x1) return {side:"right",order:p[1]};
    } else if (q[0] === p[0] && p[0] >= r.x0 && p[0] <= r.x1) {
      if (q[1] >= r.y0 && p[1] < r.y0) return {side:"top",order:p[0]};
      if (q[1] <= r.y1 && p[1] > r.y1) return {side:"bottom",order:p[0]};
    }
  }
  const [x,y] = route[reverse ? 0 : route.length-1] ?? [r.x0,r.y0];
  const left = Math.abs(x-r.x0), right = Math.abs(x-r.x1), top = Math.abs(y-r.y0), bottom = Math.abs(y-r.y1);
  const nearest = Math.min(left,right,top,bottom);
  if (nearest === left || nearest === right) return {side:nearest === left ? "left" : "right",order:y};
  return {side:nearest === top ? "top" : "bottom",order:x};
}

const up20 = (n: number) => Math.ceil(n / 20) * 20;
export const portSpacing = (span: number,count: number) => count < 2 ? span : Math.max(20,Math.floor((span-20)/(20*count))*20);
function sizeBox(section: Section, r: Rect, center: Vec, boundary: Boundary[]) {
  const sides = {top:[],bottom:[],left:[],right:[]} as Record<Side,Boundary[]>;
  for (const b of boundary) sides[b.side].push(b);
  const captions = (row: Boundary[]) => section.portNames ? Math.max(0,...row.map(b => drawingTextWidth(portName(section,b.line.id) ?? "",10))) : 0;
  const top = captions(sides.top), bottom = captions(sides.bottom);
  const rowWidth = (count: number,caption: number) => 20 + count * Math.max(20,up20(caption + 6));
  const minWidth = Math.max(rowWidth(sides.top.length,top),rowWidth(sides.bottom.length,bottom));
  const minHeight = Math.max(20 * (1 + Math.max(sides.left.length,sides.right.length)),top || bottom ? (top && bottom ? 80 : 60) : 20);
  const sideText = Math.max(captions(sides.left),captions(sides.right));
  const titleWidth = drawingTextWidth(section.name,14)+32 + (sideText ? 2*(sideText+12) : 0);
  const width = Math.max(minWidth, section.box?.width ?? Math.min(Math.max(20,Math.floor((r.x1-r.x0)/20)*20),up20(titleWidth)));
  const height = Math.max(minHeight, section.box?.height ?? Math.min(60,Math.max(20,Math.floor((r.y1-r.y0)/20)*20)));
  const at = section.box?.at ?? center;
  const ports: Port[] = [];
  for (const side of ["left","right","top","bottom"] as const) {
    const list = sides[side].sort((a,b) => a.order-b.order || a.line.id.localeCompare(b.line.id));
    const sign = side === "left" || side === "top" ? -1 : 1, horizontal = side === "left" || side === "right";
    const pitch = portSpacing(horizontal ? height : width,list.length);
    for (const [i,b] of list.entries()) {
      const offset = (2*i-list.length+1)*pitch/2;
      ports.push({name:b.line.id, displayName:portName(section,b.line.id) ?? b.line.id,
        at:horizontal ? [sign*width/2,offset] : [offset,sign*height/2],direction:horizontal ? [sign,0] : [0,sign]});
    }
  }
  return {box:{at,width,height},ports};
}

// A pipe ID stands for its loose ends until we classify the pipe itself.
const endItem = (end: End,line: Line) => "part" in end ? end.part : "junction" in end ? end.junction : line.id;

/** Infer membership without routing the boundary pipes. */
export function sectionContents(doc: Document) {
  const owner = new Map<string,string>();
  const footprints = new Map<string,{section:Section; footprint:Rect; center:Vec; boundary:Boundary[]}>();
  for (const section of doc.sections ?? []) {
    const points: Vec[] = [];
    for (const id of section.extraMembers ?? []) owner.set(id,section.id);
    for (const id of section.members) {
      owner.set(id,section.id);
      const p = findPart(doc,id);
      if (p) { const b = partBounds(p,doc); points.push([b.x0,b.y0],[b.x1,b.y1]); }
    }
    const note = doc.notes?.find(n => n.id === section.outline);
    if (note) owner.set(note.id,section.id);
    const members = rectOf(points), footprint = note ? noteBounds(note) : grow(members,10);
    const center = snapPoint([(members.x0+members.x1)/2,(members.y0+members.y1)/2]);
    footprints.set(section.id,{section,footprint,center,boundary:[]});
  }
  const adjacent = new Map<string,string[]>();
  function link(id:string,end:string) {
    const ends = adjacent.get(id);
    if (ends) ends.push(end); else adjacent.set(id,[end]);
  }
  if (doc.junctions.length) for (const line of doc.lines) {
    const {from,to} = line;
    if ("junction" in from) link(from.junction,endItem(to,line));
    if ("junction" in to) link(to.junction,endItem(from,line));
  }
  // A saved junction ends a group. Never count the branches on its other side.
  const seen = new Set<string>();
  for (const start of adjacent.keys()) {
    if (owner.has(start) || seen.has(start)) continue;
    const stack = [start], group: string[] = [], terminals = new Set<string | undefined>();
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id); group.push(id);
      for (const end of adjacent.get(id) ?? []) {
        if (adjacent.has(end) && !owner.has(end)) stack.push(end);
        else terminals.add(owner.get(end));
      }
    }
    const [only] = terminals;
    if (only && terminals.size === 1) for (const id of group) owner.set(id,only);
  }
  // Joined junctions in the footprint belong to the section when two or more pipes lead into the section and no more lead out of it,
  // for example when one supply pipe has a branch for each of three pumps.
  const at = new Map(doc.junctions.map(j => [j.id,j.at]));
  for (const {section,footprint:r} of footprints.values()) {
    const open = new Set([...adjacent.keys()].filter(id => {
      const p = at.get(id);
      return !owner.has(id) && p && p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1;
    }));
    for (const start of open) {
      const stack = [start], group = new Set<string>();
      let within = 0, outside = 0;
      while (stack.length) {
        const id = stack.pop()!;
        if (group.has(id)) continue;
        group.add(id); open.delete(id);
        for (const next of adjacent.get(id)!) {
          if (group.has(next) || open.has(next)) stack.push(next);
          else if (owner.get(next) === section.id) within++;
          else outside++;
        }
      }
      if (within > 1 && within >= outside) for (const id of group) owner.set(id,section.id);
    }
  }
  for (const note of doc.notes ?? []) {
    if (owner.has(note.id)) continue;
    for (const info of footprints.values()) if (contains(info.footprint,noteBounds(note))) {
      owner.set(note.id,info.section.id); break;
    }
  }
  return {owner,footprints};
}

function analyze(doc: Document) {
  const {owner,footprints} = sectionContents(doc), sections = new Map<string,SectionLayout>();
  const boundary = new Map<Line,[string | undefined,string | undefined]>();
  for (const line of doc.lines) {
    const a = owner.get(endItem(line.from,line)), b = owner.get(endItem(line.to,line));
    if (a === b) { if (a) owner.set(line.id,a); }
    else { owner.delete(line.id); boundary.set(line,[a,b]); }
  }
  const routes = routesFor(doc,boundary);
  for (const [line,[a,b]] of boundary) {
    const route = routes.get(line)!;
    if (a) {
      const info = footprints.get(a)!;
      info.boundary.push({line,which:"from",...crossing(route,info.footprint,false)});
    }
    if (b) {
      const info = footprints.get(b)!;
      info.boundary.push({line,which:"to",...crossing(route,info.footprint,true)});
    }
  }
  for (const [id,info] of footprints) sections.set(id,{...info,...sizeBox(info.section,info.footprint,info.center,info.boundary)});
  return {owner,sections};
}

const source = Symbol("section view");
type View = Document & {readonly [source]?: Document};
export const sectionSource = (view: Document) => (view as View)[source];
const cache = new WeakMap<Document,{raw:Document; view:Document}>();
const boxType = (id: string) => "section:" + id;
export const isSectionBox = (part: Part) => part.type === boxType(part.id);

export function fold(doc: Document): Document {
  if (sectionSource(doc) || !doc.sections?.some(s => s.collapsed)) return doc;
  const cached = cache.get(doc);
  if (cached) return cached.view;
  const raw = boxesOnly(doc);
  let offsets = doc.closeUp ?? initial.get(doc);
  if (!offsets) {
    offsets = offsetsFor(doc,undefined,raw);
    initial.set(doc,offsets);
  }
  const view = offsetView(raw,offsets);
  cache.set(doc,{raw,view});
  return view;
}

function boxesOnly(doc: Document): Document {
  const {owner,sections} = sectionLayout(doc);
  const hidden = (id: string) => sections.get(owner.get(id)!)?.section.collapsed;
  const parts = doc.parts.filter(p => !hidden(p.id)), types: OwnType[] = [];
  const ends = new Map<string,{from?:End; to?:End}>();
  const bends = new Map<string,readonly Vec[]>();
  for (const {section,box,ports,boundary} of sections.values()) {
    if (!section.collapsed) continue;
    const w = box.width/2, h = box.height/2, id = boxType(section.id);
    types.push({id,name:section.name,letters:"S",group:"own",ports,paths:[],bounds:{x0:-w,y0:-h,x1:w,y1:h},
      shapes:[{kind:"polygon",points:[[-w,-h],[w,-h],[w,h],[-w,h]],fill:"panel"}]});
    parts.push({id:section.id,type:id,angle:0,at:box.at});
    for (const {line,which} of boundary) {
      let pair = ends.get(line.id);
      if (!pair) { pair = {}; ends.set(line.id,pair); }
      pair[which] = {part:section.id,port:line.id};
      if (section.bends && Object.hasOwn(section.bends,line.id)) bends.set(line.id,section.bends[line.id]!);
    }
  }
  const view: View = {...doc,[source]:doc,parts,junctions:doc.junctions.filter(j => !hidden(j.id)),
    ...(doc.notes && {notes:doc.notes.filter(n => !hidden(n.id))}),
    library:{types:[...doc.library?.types ?? [],...types],symbols:doc.library?.symbols ?? []},
    lines:doc.lines.filter(l => !hidden(l.id)).map(l => ends.has(l.id) ? {...l,...ends.get(l.id),bends:bends.get(l.id) ?? []} : l)};
  return view;
}

export function collapsedChanged(a: readonly Section[] = [], b: readonly Section[] = []) {
  if (a === b) return false;
  const ids = new Set(a.filter(s => s.collapsed).map(s => s.id));
  for (const s of b) if (s.collapsed && !ids.delete(s.id)) return true;
  return ids.size !== 0;
}

function offsetsFor(doc: Document, names?: Names, raw = boxesOnly(doc)) {
  const regions = [...sectionLayout(doc).sections.values()].filter(i => i.section.collapsed).map(i => i.footprint);
  return closeUp(raw,regions,names && partNames(doc,names));
}

// A legacy file gets a view on opening, but stays byte-for-byte unchanged
// on disk. Its first edit promotes these offsets into the document.
const initial = new WeakMap<Document,CloseUp>();
export function prepareSections(doc: Document, names: Names) {
  if (!doc.closeUp && doc.sections?.some(s => s.collapsed) && !initial.has(doc))
    initial.set(doc,offsetsFor(doc,names));
}

export function withSections(doc: Document, sections: readonly Section[], names?: Names): Document {
  const {sections: old,closeUp: saved,...rest} = doc;
  if (!sections.length) return rest;
  if (!sections.some(s => s.collapsed)) return {...rest,sections};
  const next = {...rest,sections};
  const prior = !collapsedChanged(old,sections) && (saved ?? initial.get(doc));
  if (prior) return {...next,closeUp:prior};
  const result = {...next,closeUp:offsetsFor(next,names)};
  layouts.set(result,sectionLayout(next));
  return result;
}

/** The visible outline follows the translated members or its rectangle note. */
export function visibleFootprint(view: Document, info: SectionLayout): Rect {
  if (!sectionSource(view) || info.section.collapsed) return info.footprint;
  const note = view.notes?.find(n => n.id === info.section.outline);
  if (note) return noteBounds(note);
  const points: Vec[] = [];
  for (const id of info.section.members) {
    const p = findPart(view,id);
    if (p) { const b = partBounds(p,view); points.push([b.x0,b.y0],[b.x1,b.y1]); }
  }
  return points.length ? grow(rectOf(points),10) : info.footprint;
}

/** Drop references to items that were removed during an ordinary edit. */
export function cleanSections(doc: Document, before?: Document): Document {
  const saved = before && initial.get(before);
  if (doc !== before && !doc.closeUp && saved && !collapsedChanged(doc.sections,before?.sections)) doc = {...doc,closeUp:saved};
  if (before) doc = followExtras(doc,before,d => sectionLayout(d).owner);
  if (!doc.sections?.length) {
    if (!doc.closeUp) return doc;
    const {closeUp:_offsets,...rest} = doc;
    return rest;
  }
  const parts = new Set(doc.parts.map(p => p.id)), notes = new Set(doc.notes?.filter(n => n.kind === "rectangle").map(n => n.id));
  const available = doc.sections.some(s => s.extraMembers) ? extraMemberIds(doc) : undefined;
  let changed = false;
  const sections = doc.sections.flatMap(s => {
    const members = s.members.filter(id => parts.has(id));
    const extras = s.extraMembers?.filter(id => available!.has(id));
    if (members.length === s.members.length && (!s.outline || notes.has(s.outline)) &&
      (!s.extraMembers || extras?.length && extras.length === s.extraMembers.length)) return [s];
    changed = true;
    if (!members.length) return [];
    const {outline,extraMembers:_extra,...rest} = s;
    return [{...rest,members,...(extras?.length && {extraMembers:extras}),...(outline && notes.has(outline) && {outline})}];
  });
  const result = changed || doc.closeUp && !sections.some(s => s.collapsed) ? withSections(doc,sections) : doc;
  if (!sections.some(s => s.portNames || s.bends)) return cleanOffsets(result);
  const info = sectionLayout(result);
  let portsChanged = false;
  const updated = sections.map(s => {
    if (!s.portNames && !s.bends) return s;
    const boundary = info.sections.get(s.id)!.boundary, keys = new Set(boundary.map(b => b.line.id));
    // The name of a port stays when its pipe is removed. It waits under the key of the port for the next pipe there.
    const inside = (b: Boundary) => isPortEnd(b.line[b.which]) ? endKey(b.line[b.which]) : undefined;
    const ports = new Set(s.members.flatMap(id => partPorts(findPart(result,id)!,result).map(p => portKey(id,p.name))));
    const used = new Set(boundary.map(inside));
    const stale = [...Object.keys(s.portNames ?? {}),...Object.keys(s.bends ?? {})]
      .filter(id => !keys.has(id) && (!ports.has(id) || used.has(id)));
    if (!stale.length) return s;
    portsChanged = true;
    const portNames = {...s.portNames}, bends = {...s.bends};
    const previous = before && sectionLayout(before).sections.get(s.id)?.boundary;
    for (const id of new Set(stale)) {
      const old = previous?.find(b => b.line.id === id);
      const port = old ? inside(old) : id;
      const matches = boundary.filter(b => old ? sameEnd(b.line[b.which],old.line[old.which]) : inside(b) === id);
      const name = Object.hasOwn(portNames,id) ? portNames[id] : undefined;
      delete portNames[id]; delete bends[id];
      if (name === undefined) continue;
      if (matches.length === 1 && !Object.hasOwn(portNames,matches[0]!.line.id)) portNames[matches[0]!.line.id] = name;
      else if (!matches.length && port && ports.has(port)) portNames[port] = name;
    }
    return {...s,...(s.portNames && {portNames}),...(s.bends && {bends})};
  });
  return cleanOffsets(portsChanged ? withSections(result,updated) : result);
}

export function joinDroppedParts(doc: Document, before: Document, ids: readonly string[]): Document {
  if (!doc.sections?.some(s => s.outline && !s.collapsed)) return doc;
  const assigned = new Set(doc.sections.flatMap(s => s.members));
  const added = new Map<string,string[]>();
  for (const id of ids) {
    const part = findPart(doc,id), old = findPart(before,id);
    if (!part || assigned.has(id) || old && same(old.at,part.at)) continue;
    for (const s of doc.sections) {
      const note = !s.collapsed && doc.notes?.find(n => n.id === s.outline);
      if (!note || !contains(noteBounds(note),partBounds(part,doc))) continue;
      added.set(s.id,[...added.get(s.id) ?? [],id]); break;
    }
  }
  return added.size ? withSections(doc,doc.sections.map(s => added.has(s.id) ? {...s,members:[...s.members,...added.get(s.id)!]} : s)) : doc;
}

export function unfold(view: Document, doc: Document): Document {
  const before = fold(doc);
  if (view === before) return doc;
  if (!sectionSource(before)) return view;
  const raw = cache.get(doc)!.raw;
  const saved = doc.closeUp ?? initial.get(doc);
  if (saved) {
    const closeUp = extendOffsets(view,before,saved);
    view = {...offsetView(view,closeUp,raw),closeUp};
  }
  const {owner,sections} = sectionLayout(doc);
  const hidden = (id: string) => sections.get(owner.get(id)!)?.section.collapsed;
  const boxes = new Map(view.parts.filter(isSectionBox).map(p => [p.id,p]));
  const delta = new Map<string,Vec>(), renamed = new Map<string,Record<string,string>>(), routes = new Map<string,Record<string,readonly Vec[]>>();
  for (const [id,part] of boxes) delta.set(id,snapPoint(sub(part.at,sections.get(id)!.box.at)));
  function merge<T extends {id:string}>(old: readonly T[], visible: readonly T[], move: (item: T,d: Vec) => T): T[] {
    const ids = new Set(visible.map(i => i.id)), oldIds = new Set(old.map(i => i.id));
    let index = 0;
    const kept: T[] = [];
    for (const item of old) {
      const id = owner.get(item.id), d = id && delta.get(id);
      if (hidden(item.id)) { if (d) kept.push(same(d,[0,0]) ? item : move(item,d)); }
      else if (ids.has(item.id)) {
        while (index < visible.length && !oldIds.has(visible[index]!.id)) kept.push(visible[index++]!);
        kept.push(visible[index++]!);
      }
    }
    return [...kept,...visible.slice(index)];
  }
  const moved = <T extends {at:Vec}>(item: T,d: Vec) => ({...item,at:add(item.at,d)});
  const movePoint = (e: End,d: Vec): End => "point" in e ? {...e,point:add(e.point,d)} : e;
  const originals = new Map(doc.lines.map(l => [l.id,l]));
  const beforeLines = new Map(raw.lines.map(l => [l.id,l]));
  const fixedBoundary = new Set<string>();
  const sameTopology = (a: End,b: End) => a === b || sameEnd(a,b) || "point" in a && "point" in b;
  const visible = view.lines.map(l => {
    const original = originals.get(l.id);
    let boundary = false;
    const innerBends: Vec[][] = [];
    const restore = (end: End, which: "from" | "to"): End => {
      if (!("part" in end) || !boxes.has(end.part)) return end;
      const info = sections.get(end.part)!, old = originals.get(end.port)!;
      boundary = true;
      const name = portName(info.section,end.port);
      if (name !== undefined) { const names = renamed.get(end.part) ?? {}; names[l.id] = name; renamed.set(end.part,names); }
      const prior = beforeLines.get(end.port)!;
      const previous = info.section.bends && Object.hasOwn(info.section.bends,end.port) ? info.section.bends[end.port] : undefined;
      const saved = l.id === end.port && sameRoute(prior.bends,l.bends) ? previous : l.bends.length ? l.bends : undefined;
      if (saved) { const bends = routes.get(end.part) ?? {}; bends[l.id] = saved; routes.set(end.part,bends); }
      const start = "point" in old.from ? info.section.extraMembers?.includes(old.id) :
        owner.get(endItem(old.from,old)) === end.part;
      const inside: Vec[] = [];
      for (const p of start ? old.bends : [...old.bends].reverse()) {
        const r = info.footprint;
        if (p[0] < r.x0 || p[0] > r.x1 || p[1] < r.y0 || p[1] > r.y1) break;
        inside.push(p);
      }
      innerBends[which === "from" ? 0 : 1] = which === "from" ? inside : inside.reverse();
      return movePoint(start ? old.from : old.to,delta.get(end.part)!);
    };
    const from = restore(l.from,"from"), to = restore(l.to,"to");
    if (!boundary) return l;
    const bends = original && sameTopology(original.from,from) && sameTopology(original.to,to) ? original.bends :
      [...innerBends[0] ?? [],...innerBends[1] ?? []];
    if (bends.length) fixedBoundary.add(l.id);
    return {...l,from,to,bends};
  });
  const {[source]:_source,library,...fields} = view as View;
  let actualLibrary = doc.library;
  if (!equalData(library,before.library)) {
    const generated = new Set([...sections.keys()].map(boxType));
    actualLibrary = library && {...library,types:library.types.filter(t => !generated.has(t.id)),symbols:library.symbols.filter(s => !generated.has(s.type))};
  }
  const next = {...fields,...(actualLibrary && {library:actualLibrary}),
    parts:merge(doc.parts,view.parts.filter(p => !isSectionBox(p)),moved),junctions:merge(doc.junctions,view.junctions,moved),
    ...((view.notes || doc.notes) && {notes:merge(doc.notes ?? [],view.notes ?? [],moved)}),
    lines:merge(doc.lines,visible,(l,d) => ({...l,from:movePoint(l.from,d),to:movePoint(l.to,d),bends:l.bends.map(p => add(p,d))}))};
  if (fixedBoundary.size) {
    const movedEnds = new Map<string,Vec>();
    for (const item of [...next.parts,...next.junctions]) {
      const old = findPart(doc,item.id) ?? doc.junctions.find(j => j.id === item.id);
      if (old && (!same(old.at,item.at) || "angle" in old && "angle" in item && old.angle !== item.angle))
        movedEnds.set(item.id,sub(item.at,old.at));
    }
    const offset = (end: End, was: End) => "part" in end ? movedEnds.get(end.part) : "junction" in end ?
      movedEnds.get(end.junction) : "point" in was && !same(end.point,was.point) ? sub(end.point,was.point) : undefined;
    next.lines = next.lines.map(l => {
      if (!fixedBoundary.has(l.id)) return l;
      const old = originals.get(l.id);
      if (!old || !sameTopology(old.from,l.from) || !sameTopology(old.to,l.to)) return repairLine(next,l);
      const a = offset(l.from,old.from), b = offset(l.to,old.to);
      if (!a && !b) return l;
      const shifted = a && b && same(a,b) ? {...l,bends:l.bends.map(p => add(p,a))} : l;
      return repairLine(next,shifted === l ? keepCorners(doc,old,next,l) : shifted);
    });
  }
  return cleanSections(withSections(next,(doc.sections ?? []).flatMap(s => {
    if (!s.collapsed) return [s];
    const d = delta.get(s.id);
    if (!d) return [];
    const {portNames,bends,...rest} = s, box = sections.get(s.id)!.box;
    const names = (portNames || renamed.has(s.id)) && {...portNames,...renamed.get(s.id)}, paths = routes.get(s.id) ?? (bends && {});
    if (same(d,[0,0]) && equalData(portNames,names) && equalData(bends,paths)) return [s];
    return [{...rest,...(names && {portNames:names}),...(paths && {bends:paths}),
      ...(!same(d,[0,0]) && {box:{...box,at:add(box.at,d)}})}];
  })),doc);
}
