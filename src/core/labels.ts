// Place names and position changes on the first clear side of a part.
// A crowded name can slide, move farther out or wrap. During a drag,
// return to an earlier place only when it is clear with room to spare.
// Nothing here knows the markup of the page, so tests can run it.

import type { Document, LabelSide, Part, Rect, StyleId, Vec } from "./model";
import { grow, inRect, partBounds, partPorts, rectOf, rectsOverlap } from "./geometry";
import { lineRoute } from "./route";
import { layoutGroups, noteCoversName, shiftBox } from "./layout-groups";
import { drawingTextWidth, textRows } from "./notes";
import { labelShapes } from "./label-shapes";
import { isUse } from "./child-geometry";
import { portIsFree } from "./connect";
import { partType } from "./parts";

export type { LabelSide };
export type LabelKind = "name" | "change";

/** A text to place. */
export interface Wanted {
  readonly part: Part;
  readonly kind: LabelKind;
  readonly text: string;
  /** The width and the height of the text, in page units. */
  readonly width: number;
  readonly height: number;
  readonly measure?: typeof estimateWidth;
}

/** A text at its place. */
export interface Label {
  /** The ID of the part. */
  readonly part: string;
  readonly kind: LabelKind | "capacity";
  readonly text: string;
  readonly side: LabelSide;
  /** A wrapped name keeps its original text for editing and searching. */
  readonly lines?: readonly [string,string];
  /** The box of the text, in page units. */
  readonly box: Rect;
}

/** Centered sides keep their old keys. Other places remember the exact candidate. */
export type LabelMemory = Map<string, LabelSide | number>;
export const memoryKey = (part: string, kind: LabelKind): string => `${kind} ${part}`;

/** The sides in the order in which a text tries them. */
const ORDER: Readonly<Record<LabelKind, readonly LabelSide[]>> = {
  name: ["below", "above", "right", "left"],
  change: ["above", "below", "right", "left"],
};

/** The free strip between a body and its text, in page units. */
export const LABEL_GAP = 4;
/** A line or a port is this far from a text that is clear of it. */
const CLEAR = 2;
/** A text goes back to an earlier side when that side is clear by this much more. */
const RETURN_ROOM = 6;
/** The length of line that leaves a port straight, which a text keeps free. */
const PORT_REACH = 10;

/** A name in a crowded row moves from its center by this distance at most. */
const APART = 18;

/** An estimate of the width of a text, for a page that cannot measure it. */
export const estimateWidth = (text: string, size: number): number => text.length * size * 0.64;

export const LINE_HEIGHT = 1.2;
export const nameSize = (scale: number, factor = 1): number => factor * Math.min(14, Math.max(11, 11.5 / scale));

export function wantedNames(doc: Document, names: ReadonlyMap<string, string> | null | undefined,
  size: number, measure = estimateWidth): Wanted[] {
  return doc.parts.flatMap((part) => {
    const text = names?.get(part.id);
    return text ? [{part, kind: "name", text, width: measure(text, size), height: size * LINE_HEIGHT, measure}] : [];
  });
}

/** The box of a text of this size on one side of a body. */
export function sideBox(body: Rect, side: LabelSide, width: number, height: number, gap = LABEL_GAP): Rect {
  const cx = (body.x0 + body.x1) / 2, cy = (body.y0 + body.y1) / 2;
  switch (side) {
    case "below": return { x0: cx - width / 2, y0: body.y1 + gap, x1: cx + width / 2, y1: body.y1 + gap + height };
    case "above": return { x0: cx - width / 2, y0: body.y0 - gap - height, x1: cx + width / 2, y1: body.y0 - gap };
    case "right": return { x0: body.x1 + gap, y0: cy - height / 2, x1: body.x1 + gap + width, y1: cy + height / 2 };
    case "left": return { x0: body.x0 - gap - width, y0: cy - height / 2, x1: body.x0 - gap, y1: cy + height / 2 };
  }
}

/** What a text must keep clear of, with what each thing costs when the text covers it. */
interface Obstacle { readonly box: Rect; readonly cost: number; readonly part?: string; readonly port?: {readonly part: string; readonly name: string}; readonly index?: number; readonly covers?: "mark" | "outline" }
// No side is clear: a text over a line or a port can still be read, and a text over a symbol or over another text cannot.
const BODY_COST = 8, TEXT_COST = 8, LINE_COST = 3, PORT_COST = 2;

const CELL = 56, STRIDE = 1048576;
// Store all four coordinates directly on the entry. A crowded drawing
// tests these far more often than it needs the obstacle itself.
interface Entry extends Rect { readonly item: Obstacle }

/** Finds the boxes near a box without a look at every box of a large drawing. */
class BoxGrid {
  private readonly cells = new Map<number, Entry[]>();
  constructor(items: readonly Obstacle[] = []) { for (const item of items) this.add(item); }
  add(item: Obstacle): void { this.update(item,true); }
  remove(item: Obstacle): void { this.update(item,false); }
  private update(item: Obstacle, adding: boolean): void {
    const {x0,y0,x1,y1} = item.box, entry = {x0,y0,x1,y1,item};
    const right = Math.floor(x1/CELL), bottom = Math.floor(y1/CELL);
    for (let x = Math.floor(x0/CELL); x <= right; x++) for (let y = Math.floor(y0/CELL); y <= bottom; y++) {
      const key = x*STRIDE+y;
      const cell = this.cells.get(key);
      if (!adding) cell!.splice(cell!.findIndex(e => e.item === item),1);
      else if (cell) cell.push(entry); else this.cells.set(key, [entry]);
    }
  }
  /** Stop at the first hit unless the caller needs the complete list.
   * For ownership, look out to the gap between the name and its own body. */
  hit(box: Rect, options?: {skip?: string; hits?: Obstacle[]; moving?: Obstacle[]; distance?: number}): Rect | undefined {
    const distance = options?.distance ?? 0, hits = options?.hits;
    const left = box.x0-distance, right = box.x1+distance, top = box.y0-distance, bottom = box.y1+distance;
    const x1 = Math.floor(right/CELL), y1 = Math.floor(bottom/CELL);
    for (let x = Math.floor(left/CELL); x <= x1; x++) for (let y = Math.floor(top/CELL); y <= y1; y++) {
      const cell = this.cells.get(x*STRIDE+y);
      if (!cell) continue;
      for (let i=0;i<cell.length;i++) {
        const b = cell[i]!;
        if (left>b.x1 || right<b.x0 || top>b.y1 || bottom<b.y0) continue;
        if (!options) return b;
        const item = b.item;
        if (options.skip !== undefined && item.part === options.skip || options.moving?.includes(item)) continue;
        if (distance && separation(box,b)>distance) continue;
        if (!hits) return b;
        if (!hits.includes(item)) hits.push(item);
      }
    }
    return hits?.[0]?.box;
  }
}
const grids = new WeakMap<readonly Obstacle[], BoxGrid>();
const found = new WeakMap<Document, Map<StyleId,Obstacle[]>>();
const gridOf = (items: readonly Obstacle[]): BoxGrid => {
  let grid = grids.get(items);
  if (!grid) grids.set(items, grid = new BoxGrid(items));
  return grid;
};

export function obstacles(doc: Document, style: StyleId = "custom"): readonly Obstacle[] {
  let styles = found.get(doc);
  if (!styles) found.set(doc,styles=new Map());
  let items = styles.get(style);
  if (!items) styles.set(style, items = findObstacles(doc,style));
  return items;
}

// During a drag only the moving parts need new world boxes and port stubs.
const world = new WeakMap<Part,{library: Document["library"]; style: StyleId; items: Obstacle[]}>();
function partObstacles(doc: Document, part: Part, style: StyleId) {
  const saved = world.get(part);
  if (saved && saved.library === doc.library && saved.style === style) return saved.items;
  const items: Obstacle[] = [];
  const boxes = isUse(part) ? [] : labelShapes(doc,part,style);
  if (!boxes.length) items.push({ box: partBounds(part, doc), cost: BODY_COST, part: part.id });
  for (const box of boxes) items.push({ box: shiftBox(box,part.at), cost: BODY_COST, part: part.id });
  for (const port of partPorts(part, doc)) {
    const reach: Vec = [port.at[0] + port.direction[0] * PORT_REACH, port.at[1] + port.direction[1] * PORT_REACH];
    items.push({ box: grow(rectOf([port.at, reach]), CLEAR), cost: PORT_COST, port: {part: part.id, name: port.name} });
  }
  world.set(part,{library:doc.library,style,items});
  return items;
}

function findObstacles(doc: Document, style: StyleId): Obstacle[] {
  const out: Obstacle[] = [];
  for (const part of doc.parts) out.push(...partObstacles(doc,part,style));
  for (const line of doc.lines) {
    const route = lineRoute(doc, line);
    for (let i = 0; i + 1 < route.length; i++) out.push({ box: grow(rectOf([route[i]!, route[i + 1]!]), CLEAR), cost: LINE_COST });
  }
  return out;
}

/** Put each port name outside the body, to one side of its outgoing pipe. */
export function portLabels(doc: Document, part: Part, labels: readonly Label[], size: number, measure = estimateWidth, style: StyleId = "custom") {
  const body = partBounds(part,doc), gap = size * .5, height = size * LINE_HEIGHT;
  const blocked = [...obstacles(doc,style), ...labels.map(l => ({box:l.box,cost:TEXT_COST}))];
  const cost = (box: Rect) => blocked.reduce((sum,b) => sum + (rectsOverlap(box,b.box) ? b.cost : 0),0);
  const ports = partType(part,doc).ports;
  return partPorts(part,doc).map((port,i) => {
    const text = ports[i]!.displayName ?? port.name, width = measure(text,size);
    const [x,y] = port.at, [dx,dy] = port.direction;
    const side = dx ? (y <= (body.y0+body.y1)/2 ? -1 : 1) : (x < (body.x0+body.x1)/2 ? -1 : 1);
    const candidate = (side: number): Rect => {
      const cx = dx ? (dx < 0 ? body.x0 : body.x1) + dx*(gap+width/2) : x + side*(gap+width/2);
      const cy = dy ? (dy < 0 ? body.y0 : body.y1) + dy*(gap+height/2) : y + side*(gap+height/2);
      return {x0:cx-width/2,x1:cx+width/2,y0:cy-height/2,y1:cy+height/2};
    };
    const first = candidate(side), second = candidate(-side);
    const box = cost(first) <= cost(second) ? first : second;
    blocked.push({box,cost:TEXT_COST});
    return {text,box};
  });
}

/** Break only at spaces. The narrowest pair fits the most two-line places. */
function wrap(want: Wanted) {
  const size = want.height/LINE_HEIGHT;
  const widthOf = (s: string) => want.measure ? want.measure(s,size) : want.width*s.length/want.text.length;
  let best: {width: number; lines: [string,string]} | undefined;
  for (const match of want.text.matchAll(/ +/g)) {
    const a = want.text.slice(0,match.index), b = want.text.slice(match.index+match[0].length);
    if (!a || !b) continue;
    const width = Math.max(widthOf(a),widthOf(b));
    if (!best || width < best.width) best = {width,lines:[a,b]};
  }
  return best;
}

/** One row per text element in the page, SVG and PDF. */
export function labelRows(label: Label) {
  const {box,lines} = label;
  const middle = (box.y0+box.y1)/2;
  if (!lines) return [{text:label.text,y:middle}];
  const offset = (box.y1-box.y0)/4;
  return [{text:lines[0],y:middle-offset},{text:lines[1],y:middle+offset}];
}

interface Candidate { side: LabelSide; box: Rect; rank: number; lines?: Label["lines"] }

function separation(a: Rect,b: Rect) {
  const dx = Math.max(a.x0-b.x1,b.x0-a.x1,0), dy = Math.max(a.y0-b.y1,b.y0-a.y1,0);
  return Math.sqrt(dx*dx+dy*dy);
}

const bodyGrids = new WeakMap<Document["parts"],{library: Document["library"]; grid: BoxGrid}>();

/** A distant name must be strictly closer to its own body. Measure the
 * shortest gap between rectangles, including at a diagonal corner. */
export function nearestToPart(doc: Document, part: Part, box: Rect, distance = separation(box,partBounds(part,doc))) {
  if (distance <= LABEL_GAP || doc.parts.length === 1) return true;
  let saved = bodyGrids.get(doc.parts);
  if (!saved || saved.library !== doc.library) {
    const grid = new BoxGrid(doc.parts.map(p => ({part:p.id,box:partBounds(p,doc),cost:BODY_COST})));
    bodyGrids.set(doc.parts,saved={library:doc.library,grid});
  }
  return !saved.grid.hit(box,{skip:part.id,distance});
}

/** Offsets from the top left of a body. Build these only for crowded names.
 * The order is independent of size, so the rank also identifies a place during zoom. */
function extraPlaces(w: number,h: number,width: number,height: number) {
  const body = {x0:0,y0:0,x1:w,y1:h};
  const places: {side: LabelSide; box: Rect; distance: number}[] = [];
  function add(side: LabelSide,x: number,y: number) {
    const box = {x0:x,x1:x+width,y0:y,y1:y+height};
    places.push({side,box,distance:separation(body,box)});
  }
  for (const gap of [LABEL_GAP,LABEL_GAP+12,LABEL_GAP+24]) {
    const centered = ORDER.name.map(side => ({side,box:sideBox(body,side,width,height,gap)}));
    if (gap > LABEL_GAP) for (const {side,box} of centered) add(side,box.x0,box.y0);
    // Align the near end of the text with a corner, on either side of the pipe.
    for (const {side,box} of centered) {
      if (side === "below" || side === "above") {
        add(side,-width,box.y0);
        add(side,w,box.y0);
      } else {
        add(side,box.x0,-height);
        add(side,box.x0,h);
      }
    }
    for (const {side,box} of centered.slice(0,2)) {
      add(side,-gap-width,box.y0);
      add(side,w+gap,box.y0);
    }
    // First slide just clear of a central pipe, then try small fixed steps.
    for (const step of [0,6,12]) for (const {side,box} of centered) {
      const across = side === "below" || side === "above";
      const offset = step || (across ? width : height)/2+LABEL_GAP;
      for (const d of [-offset,offset]) add(side,box.x0+(across ? d : 0),box.y0+(across ? 0 : d));
    }
  }
  return places;
}

/** At the ends of a side, the drawing can be narrower than the body.
 * Slide the name inward only as far as the first shape in its strip.
 * Reserve two ranks per strip even when no inward move is possible. */
function insetPlaces(body: Rect, shapes: Rect[], width: number, height: number) {
  const places: {side: LabelSide; box: Rect; index: number}[] = [];
  let index = 0;
  for (const x0 of [body.x0,body.x1-width]) {
    const x1 = x0+width;
    const across = shapes.filter(b => b.x0<=x1+LABEL_GAP && b.x1>=x0-LABEL_GAP);
    index += 2;
    if (!across.length) continue;
    const bottom = Math.max(...across.map(b => b.y1)), top = Math.min(...across.map(b => b.y0));
    if (bottom<body.y1) places.push({index:index-2,side:"below",box:{x0,x1,y0:bottom+LABEL_GAP,y1:bottom+LABEL_GAP+height}});
    if (top>body.y0) places.push({index:index-1,side:"above",box:{x0,x1,y0:top-LABEL_GAP-height,y1:top-LABEL_GAP}});
  }
  for (const y0 of [body.y0,body.y1-height]) {
    const y1 = y0+height;
    const along = shapes.filter(b => b.y0<=y1+LABEL_GAP && b.y1>=y0-LABEL_GAP);
    index += 2;
    if (!along.length) continue;
    const right = Math.max(...along.map(b => b.x1)), left = Math.min(...along.map(b => b.x0));
    if (right<body.x1) places.push({index:index-2,side:"right",box:{x0:right+LABEL_GAP,x1:right+LABEL_GAP+width,y0,y1}});
    if (left>body.x0) places.push({index:index-1,side:"left",box:{x0:left-LABEL_GAP-width,x1:left-LABEL_GAP,y0,y1}});
  }
  return places;
}

function noteText(doc: Document) {
  const rows = new BoxGrid();
  for (const n of doc.notes ?? []) if (n.kind === "text") for (const row of textRows(n)) {
    if (row.text.trim()) rows.add({cost:TEXT_COST,box:{x0:row.x,x1:row.x+(row.width ?? drawingTextWidth(row.text,n.textSize)),
      y0:row.y-n.textSize,y1:row.y+n.textSize*.2}});
  }
  return rows;
}

/** A name on the side that the user chose can lie at a port of its own part that has no pipe. */
const ownFreePort = (doc: Document, part: Part, hit: Obstacle) =>
  part.namePosition !== undefined && hit.port?.part === part.id && portIsFree(doc,part.id,hit.port.name);

export interface CoveredName { part: string; covers: "part" | "pipe" | "port" | "text" | "mark" | "outline" }

/** Check the final boxes, including capacities. A narrow clearance alone
 * does not mean a name actually covers the pipe or its port. */
export function coveredNames(doc: Document, labels: readonly Label[], style: StyleId = "custom", marks: readonly Rect[] = [], outlines: readonly Rect[] = []): CoveredName[] {
  const barriers = gridOf(obstacles(doc,style)), texts = noteText(doc);
  for (const [index,label] of labels.entries()) texts.add({box:label.box,cost:TEXT_COST,index});
  for (const box of marks) texts.add({box,cost:TEXT_COST,covers:"mark"});
  for (const box of outlines) texts.add({box,cost:TEXT_COST,covers:"outline"});
  const result: CoveredName[] = [];
  for (const [index,{part,kind,box}] of labels.entries()) {
    if (kind !== "name") continue;
    const hits: Obstacle[] = [];
    barriers.hit(box,{hits});
    texts.hit(box,{hits});
    for (const hit of hits) {
      if (hit.index === index) continue;
      if (hit.port?.part === part && ownFreePort(doc,doc.parts.find(p => p.id === part)!,hit)) continue;
      if ((hit.cost === LINE_COST || hit.cost === PORT_COST) && !rectsOverlap(box,grow(hit.box,-CLEAR))) continue;
      const covers = hit.covers ?? (hit.part !== undefined ? "part" : hit.cost === LINE_COST ? "pipe" : hit.cost === PORT_COST ? "port" : "text");
      result.push({part,covers});
      break;
    }
  }
  return result;
}

/** Place names first in document order. Names with a side that the user chose
 * come before the others, and stay on that side. A second pass can free a place by
 * moving its blocking names, without starting a chain of further moves. */
export function placeLabels(doc: Document, wanted: readonly Wanted[], memory: LabelMemory = new Map(), fixed?: readonly Obstacle[], marks: readonly Rect[] = []): Label[] {
  if (wanted.length === 0) { memory.clear(); return []; }
  const barriers = gridOf(fixed ?? obstacles(doc)), texts = new BoxGrid();
  const freeNotes = doc.notes?.filter(n => !layoutGroups(doc).owned.has(n.id)) ?? [];
  const rows = doc.notes?.length || marks.length ? noteText(doc) : undefined;
  for (const box of marks) rows!.add({box,cost:TEXT_COST});
  const places = new Map<string,ReturnType<typeof extraPlaces>>();
  const placed: Label[] = [], items: Obstacle[] = [];
  const retry = new Map<number,Candidate[]>();
  const alternatives = new Map<number,Candidate[]>();
  const ranks: number[] = [];
  const keys = wanted.map(w => memoryKey(w.part.id,w.kind));
  const previous = memory.size ? keys.map(key => memory.get(key)) : [];
  memory.clear();

  const occupiedByText = (box: Rect) => !!texts.hit(box);
  function choose(i: number, occupied = occupiedByText): Candidate | undefined {
    const want = wanted[i]!, part = want.part.id, body = partBounds(want.part,doc);
    const order = ORDER[want.kind], name = want.kind === "name";
    const only = name ? want.part.namePosition : undefined;
    const saved = previous[i];
    const last = typeof saved === "number" ? saved : saved ? order.indexOf(saved) : -1;
    const note = (box: Rect) => name && rows && (rows.hit(box) || freeNotes.some(n => noteCoversName(n,box)));
    let tight: Candidate | undefined;
    const blocked: Candidate[] = [], recent: Rect[] = [];
    function test(side: LabelSide, box: Rect, rank: number, distance = LABEL_GAP, lines?: Label["lines"]) {
      if (only && side !== only) return;
      if (rank > last && tight) return tight;
      let hit = barriers.hit(box);
      if (hit && only) {
        const hits: Obstacle[] = [];
        barriers.hit(box,{hits});
        hit = hits.find(h => !ownFreePort(doc,want.part,h))?.box;
      }
      if (hit) { recent.push(hit); return; }
      if (note(box) || distance > LABEL_GAP && !nearestToPart(doc,want.part,box,distance)) return;
      if (occupied(box)) {
        if (name) blocked.push({side,box,rank,lines});
        return;
      }
      const candidate = {side,box,rank,lines};
      if (rank < last) {
        const roomy = grow(box,RETURN_ROOM);
        if (barriers.hit(roomy,{skip:part}) || occupied(roomy) || note(roomy)) {
          tight ??= candidate;
          return;
        }
      }
      return candidate;
    }
    for (let rank=0;rank<order.length;rank++) {
      const side = order[rank]!, box = sideBox(body,side,want.width,want.height);
      const free = test(side,box,rank);
      if (free) return free;
    }
    if (tight && last < order.length) return tight;
    if (name) {
      const w = body.x1-body.x0, h = body.y1-body.y0;
      let rank = order.length;
      function more(width: number,height: number,lines?: Label["lines"]) {
        if (lines) for (const side of order) {
          const free = test(side,sideBox(body,side,width,height),rank++,LABEL_GAP,lines);
          if (free) return free;
        }
        const key = [w,h,width,height].join(",");
        let list = places.get(key);
        if (!list) places.set(key,list=extraPlaces(w,h,width,height));
        // A slide often hits the same pipe or body as the preceding place.
        // Try those few boxes before searching the grid again.
        candidate: for (const p of list) {
          const b = p.box;
          const x0 = b.x0+body.x0, x1 = b.x1+body.x0, y0 = b.y0+body.y0, y1 = b.y1+body.y0;
          const current = rank++;
          if (only && p.side !== only) continue;
          for (let j=recent.length-1;j>=0;j--) {
            const r = recent[j]!;
            if (x0<=r.x1 && x1>=r.x0 && y0<=r.y1 && y1>=r.y0) continue candidate;
          }
          const free = test(p.side,{x0,x1,y0,y1},current,p.distance,lines);
          if (free) return free;
        }
        const hits: Obstacle[] = [];
        barriers.hit(body,{hits});
        const shapes = hits.filter(b => b.part === part).map(b => b.box);
        for (const p of insetPlaces(body,shapes,width,height)) {
          const free = test(p.side,p.box,rank+p.index,LABEL_GAP,lines);
          if (free) return free;
        }
        rank += 8;
      }
      const single = more(want.width,want.height);
      if (single) return single;
      const pair = want.text.includes(" ") && wrap(want);
      const wrapped = pair && more(pair.width,want.height*2,pair.lines);
      if (wrapped) return wrapped;
    }
    if (tight) return tight;
    // The search exhausted every place. Only these can be freed by moving texts.
    alternatives.set(i,blocked);
    if (items[i]) return; // A trial move must be clear. Only the first pass can fall back.
    if (blocked.length) retry.set(i,blocked);
    let fallback: Candidate | undefined, least = Infinity;
    for (const [rank,side] of order.entries()) {
      if (only && side !== only) continue;
      const box = sideBox(body,side,want.width,want.height), hits: Obstacle[] = [];
      barriers.hit(box,{hits});
      texts.hit(box,{hits});
      const price = hits.reduce((sum,b) => sum+b.cost,0) + (note(box) ? TEXT_COST : 0) + (rank===last ? 0 : .5);
      if (price < least) { least = price; fallback = {side,box,rank}; }
    }
    return fallback;
  }

  function put(i: number, candidate: Candidate) {
    const {part,kind,text} = wanted[i]!, {side,box,rank,lines} = candidate;
    memory.set(keys[i]!,rank<ORDER[kind].length ? side : rank);
    placed[i] = {part:part.id,kind,text,side,box,...(lines && {lines})};
    ranks[i] = rank;
    items[i] = {box:grow(box,CLEAR),cost:TEXT_COST,index:i};
    texts.add(items[i]!);
  }
  const chosen = (w: Wanted) => w.kind === "name" && w.part.namePosition !== undefined;
  for (const first of [true,false]) for (let i=0;i<wanted.length;i++) if (chosen(wanted[i]!) === first) put(i,choose(i)!);
  for (const [i,candidates] of retry) {
    const original = items[i]!;
    texts.remove(original);
    for (const candidate of candidates) {
      const hits: Obstacle[] = [];
      texts.hit(candidate.box,{hits});
      if (hits.some(b => wanted[b.index!]!.kind !== "name")) continue;
      // Keep trial moves out of the grid until all blockers have a free place.
      const reserved = [grow(candidate.box,CLEAR)];
      const occupied = (box: Rect) => reserved.some(b => rectsOverlap(box,b)) || !!texts.hit(box,{moving:hits});
      const moves: Candidate[] = [];
      for (const b of hits) {
        const known = alternatives.get(b.index!);
        const move = known ? known.find(c => !occupied(c.box)) : choose(b.index!,occupied);
        if (!move) break;
        moves.push(move);
        reserved.push(grow(move.box,CLEAR));
      }
      if (moves.length === hits.length) {
        put(i,candidate);
        hits.forEach((b,j) => {
          texts.remove(b);
          retry.delete(b.index!);
          put(b.index!,moves[j]!);
        });
        break;
      }
    }
    if (items[i] === original) texts.add(original);
  }
  // Parts can be too close for centered names in one row. Move the names apart by a small distance.
  const centered = (k: number, side: LabelSide) => wanted[k]!.kind === "name" && ranks[k]! < ORDER.name.length && placed[k]!.side === side;
  for (let i=0;i<wanted.length;i++) {
    const want = wanted[i]!;
    if (want.kind !== "name" || ranks[i]! < ORDER.name.length && !texts.hit(placed[i]!.box,{moving:[items[i]!]})) continue;
    for (const side of ["above","below"] as const) {
      if (want.part.namePosition && want.part.namePosition !== side) continue;
      const box = sideBox(partBounds(want.part,doc),side,want.width,want.height), hits: Obstacle[] = [];
      texts.hit(grow(box,CLEAR),{hits,moving:[items[i]!]});
      if (!hits.length || hits.length > 2 || !hits.every(h => centered(h.index!,side))) continue;
      // The direction of each neighbor, and the missing space between it and this name.
      const near = hits.map(h => {
        const b = placed[h.index!]!.box, apart = (b.x0+b.x1-box.x0-box.x1)/2;
        return {k:h.index!,way:Math.sign(apart),need:(b.x1-b.x0+box.x1-box.x0)/2+2*CLEAR-Math.abs(apart)};
      });
      const [a,b] = near;
      if (near.some(n => !n.way) || b && a!.way === b.way) continue;
      // First share the move, then try each name at its center.
      const own = b ? [0,-b.way*b.need,-a!.way*a!.need] : [-a!.way*a!.need/2,-a!.way*a!.need,0];
      const row = own.map(x => [{k:i,x},...near.map(n => ({k:n.k,x:n.way*Math.max(0,n.need+n.way*x)}))].map(({k,x}) => ({k,side,
        rank:k === i ? ORDER.name.indexOf(side) : ranks[k]!,box:shiftBox(k === i ? box : placed[k]!.box,[x,0])}))).find(row => row.every(p => {
        const found: Obstacle[] = [], part = wanted[p.k]!.part;
        barriers.hit(p.box,{hits:found});
        // A name can move more than once, so measure from the center of its part.
        const body = partBounds(part,doc), apart = Math.abs(p.box.x0+p.box.x1-body.x0-body.x1)/2;
        return apart <= APART && found.every(h => ownFreePort(doc,part,h)) && !texts.hit(p.box,{moving:[items[i]!,...hits]})
          && !rows?.hit(p.box) && !freeNotes.some(n => noteCoversName(n,p.box));
      }));
      if (!row) continue;
      for (const p of row) { texts.remove(items[p.k]!); put(p.k,p); }
      break;
    }
  }
  return placed;
}

/** The part whose name is at a point of the page, if a name is there. `reach` is in page units. */
export function nameAt(labels: readonly Label[], p: Vec, reach: number): string | undefined {
  for (let i = labels.length - 1; i >= 0; i--) {
    const label = labels[i]!;
    if (label.kind !== "change" && inRect(p, grow(label.box, reach))) return label.part;
  }
  return undefined;
}
