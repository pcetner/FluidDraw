import type { Document, DrawingNote, Part, Rect, StyleId, Vec } from "./model";
import { builtInType } from "./model";
import { add, grow, partBounds, rectOf, rectsOverlap, rotate } from "./geometry";
import type { Label, LabelMemory, LabelSide, Wanted } from "./labels";
import { LINE_HEIGHT, nearestToPart, obstacles, placeLabels, sideBox } from "./labels";
import { drawingTextWidth, noteBounds, textRows } from "./notes";
import { usesTankLook } from "./tank-looks";
import { partType } from "./parts";
import { displayValue, readCapacity } from "./units";
import type { DisplayChoice } from "./units";

function interior(doc: Document, part: Part, style: StyleId, blocked: Rect[]): Rect | undefined {
  // A library replacement can have arbitrary interior detail.
  const replacement = !!doc.library?.symbols.some(s => s.type === part.type && s.style === style);
  if (replacement && (style !== "custom" || !usesTankLook(part.tank!,true))) return undefined;
  const type = partType(part,doc), t = part.tank!, b = type.bounds;
  const world = (p: Vec) => add(part.at,rotate(p,part.angle));
  let {x0,y0,x1,y1} = b;
  const w = x1-x0, h = y1-y0;
  if (style === "iso1219") y0 += h/2;
  else if (style === "isa") { y0 += h*7/80; y1 -= h*7/80; }
  else {
    const depth = Math.min(7,w*.12,h*.10);
    if (t.shape === "vertical" || t.shape === "dished") y0 += depth;
    if (t.shape === "dished") y1 -= depth;
    if (t.shape === "cone") y1 -= Math.min(22,h*.24,w*.28);
    if (t.shape === "horizontal") { const r = Math.min(8,w*.12,h*.14); x0 += r; x1 -= r; }
  }
  for (const s of type.symbols[style].shapes) if (s.kind === "polyline") {
    for (let i=1;i<s.points.length;i++) blocked.push(grow(rectOf([world(s.points[i-1]!),world(s.points[i]!)]),3));
  }
  const gap = 3+(style === "custom" && t.doubleWall ? Math.min(4,w*.1,h*.1) : 0);
  return grow(rectOf([world([x0,y0]),world([x1,y1])]),-gap);
}

/** Find space on either side of an obstruction, even for a pipe through the center. */
function inside(area: Rect, width: number, height: number, blocked: Rect[]) {
  if (area.x1-area.x0 < width || area.y1-area.y0 < height) return;
  const nearby = blocked.filter(b => rectsOverlap(b,area));
  const center = (area.x0+area.x1-width)/2;
  const middle = (area.y0+area.y1-height)/2;
  const ys = [middle,area.y0,area.y1-height,...nearby.flatMap(b => [b.y1+1,b.y0-height-1])];
  for (const y0 of ys.sort((a,b) => Math.abs(a-middle)-Math.abs(b-middle))) {
    const y1 = y0+height;
    if (y0 < area.y0 || y1 > area.y1) continue;
    const across = nearby.filter(b => b.y1 >= y0 && b.y0 <= y1);
    const xs = [center,area.x0,area.x1-width,...across.flatMap(b => [b.x1+1,b.x0-width-1])];
    for (const x0 of xs.sort((a,b) => Math.abs(a-center)-Math.abs(b-center))) {
      const box = {x0,y0,x1:x0+width,y1};
      if (x0 >= area.x0 && box.x1 <= area.x1 && !across.some(b => rectsOverlap(b,box))) return box;
    }
  }
}

/** Keep a name and its capacity together when the vessel has no clear space. */
function outside(body: Rect, name: Label | undefined, width: number, height: number, blocked: Rect[]) {
  const w = Math.max(width,name ? name.box.x1-name.box.x0 : 0);
  const nameHeight = name ? name.box.y1-name.box.y0 : 0, gap = name ? 4 : 0;
  const h = nameHeight+gap+height;
  const sides: LabelSide[] = [name?.side ?? "below","below","above","right","left"];
  let side: LabelSide = "below", block: Rect | undefined;
  for (side of new Set(sides)) {
    const b = sideBox(body,side,w,h);
    // Let a label slide along the side to clear a pipe leaving that wall.
    const dx = side === "below" || side === "above" ? (body.x1-body.x0+w)/2 : 0;
    const dy = dx ? 0 : (body.y1-body.y0+h)/2;
    block = inside({x0:b.x0-dx,x1:b.x1+dx,y0:b.y0-dy,y1:b.y1+dy},w,h,blocked);
    if (block) break;
  }
  if (!block) {
    side = "below";
    block = sideBox(body,side,w,h);
    for (const b of [...blocked].sort((a,b) => a.y1-b.y1)) {
      if (rectsOverlap(b,block)) block = {...block,y0:b.y1+4,y1:b.y1+4+h};
    }
  }
  const cx = (block.x0+block.x1)/2;
  const row = (y0: number, w: number, h: number) => ({x0:cx-w/2,x1:cx+w/2,y0,y1:y0+h});
  return {side,capacity:row(block.y0+nameHeight+gap,width,height),
    name:name && row(block.y0,name.box.x1-name.box.x0,nameHeight)};
}

/** The visible outline of a note. Its empty inside stays free, so a frame around a tank blocks nothing. */
function outline(n: DrawingNote): Rect[] {
  const {x0,y0,x1,y1} = noteBounds(n), cx = (x0+x1)/2, cy = (y0+y1)/2, steps = 32;
  const points: Vec[] = n.kind === "ellipse"
    ? Array.from({length:steps+1},(_,i) => { const t = i*2*Math.PI/steps; return [cx+(x1-x0)/2*Math.cos(t),cy+(y1-y0)/2*Math.sin(t)]; })
    : [[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]];
  return points.slice(1).map((q,i) => grow(rectOf([points[i]!,q]),2+n.weight/2));
}

/** Names and state changes get their usual placement before capacity labels. */
export function drawingLabels(doc: Document, wanted: Wanted[], style: StyleId, size: number,
  choice: DisplayChoice = "as typed", memory?: LabelMemory, measure = drawingTextWidth, marks: readonly Rect[] = []): Label[] {
  const tanks = doc.parts.filter(p => p.tank?.capacity && p.tank.showCapacity && builtInType(p.type,doc) === "tank");
  if (!tanks.length && !wanted.length) return placeLabels(doc,wanted,memory);
  const fixed = obstacles(doc,style), labels = placeLabels(doc,wanted,memory,fixed,marks);
  if (!tanks.length) return labels;
  const text = [...labels.map(l => grow(l.box,3)),...marks];
  for (const n of doc.notes ?? []) {
    if (n.layer === "front" && n.fill !== "none") text.push(noteBounds(n));
    if (n.kind === "line") text.push(grow(noteBounds(n),2+n.weight/2));
    if (n.kind !== "line" && !n.noOutline) text.push(...outline(n));
    if (n.kind === "text") for (const row of textRows(n)) text.push(grow({x0:row.x,y0:row.y-n.textSize,
      x1:row.x+(row.width ?? measure(row.text,n.textSize)),y1:row.y+n.textSize*.2},2));
  }
  for (const part of tanks) {
    const capacity = part.tank!.capacity!;
    const display = displayValue("capacity",readCapacity(capacity),choice);
    const value = display.ok ? display.value.text : capacity;
    const width = drawingTextWidth(value,size), height = size*LINE_HEIGHT;
    const blocked = [...text,...fixed.filter(b => b.part !== part.id).map(b => b.box)];
    const area = interior(doc,part,style,blocked);
    let box = area && inside(area,width,height,blocked);
    let side: LabelSide = "below";
    if (!box) {
      const nameIndex = labels.findIndex(l => l.part === part.id && l.kind === "name"), name = labels[nameIndex];
      const body = partBounds(part,doc);
      let pair = outside(body,name,width,height,blocked.filter((_,i) => i !== nameIndex));
      // If the pair would put the name nearer a different part, keep the
      // name in its clear place and fit the capacity separately.
      if (pair.name && !nearestToPart(doc,part,pair.name)) pair = outside(body,undefined,width,height,blocked);
      side = pair.side;
      box = pair.capacity;
      if (name && pair.name) {
        labels[nameIndex] = {...name,side,box:pair.name};
        text[nameIndex] = grow(pair.name,3);
      }
    }
    text.push(grow(box,3));
    labels.push({part:part.id,kind:"capacity",text:value,side,box});
  }
  return labels;
}
