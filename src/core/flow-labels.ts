import { drawnLine, type Straight } from "./crossings";
import { distance, grow, rectOf, rectsOverlap } from "./geometry";
import { LINE_HEIGHT, obstacles, sideBox, type Label } from "./labels";
import type { Document, Rect, StyleId } from "./model";
import { drawingTextWidth } from "./notes";
import { displayValue, readFlowRate, type DisplayChoice } from "./units";

export interface FlowLabel { line: string; text: string; box: Rect }

/** Try the middle first. On each side, slide to the nearest free space between obstacles. */
function place(pieces: readonly Straight[], width: number, height: number, blocked: readonly Rect[]) {
  let fallback: Rect | undefined, least = Infinity;
  const length = (s: Straight) => distance(s.from,s.to);
  for (const {from,to} of [...pieces].sort((a,b) => length(b)-length(a))) {
    const body = rectOf([from,to]), horizontal = from[1] === to[1];
    const lo = horizontal ? "x0" : "y0", hi = horizontal ? "x1" : "y1";
    const middle = (body[lo]+body[hi])/2, half = (horizontal ? width : height)/2;
    const sides = horizontal ? ["above","below"] as const : ["right","left"] as const;
    let best: Rect | undefined, shift = Infinity;
    for (const side of sides) {
      const center = sideBox(body,side,width,height);
      const strip = {...center,[lo]:body[lo]-half,[hi]:body[hi]+half};
      const near = blocked.filter(b => rectsOverlap(b,strip));
      const cost = near.filter(b => rectsOverlap(b,center)).length;
      if (!cost) return center;
      if (cost < least) { fallback = center; least = cost; }
      let start = body[lo];
      const gap = (end: number) => {
        if (start > end) return;
        const at = Math.max(start,Math.min(middle,end)), delta = Math.abs(at-middle);
        if (delta < shift) {
          shift = delta;
          best = {...center,[lo]:at-half,[hi]:at+half};
        }
      };
      for (const box of near.sort((a,b) => a[lo]-b[lo])) {
        gap(box[lo]-half-.5);
        start = Math.max(start,box[hi]+half+.5);
      }
      gap(body[hi]);
    }
    if (best) return best;
  }
  return fallback;
}

export function flowLabels(doc: Document, entered: Readonly<Record<string,string>>, labels: readonly Label[],
  size: number, choice: DisplayChoice, measure = drawingTextWidth, style: StyleId = "custom", marks: readonly Rect[] = []): FlowLabel[] {
  if (!Object.keys(entered).length) return [];
  const blocked = [...obstacles(doc,style).map(o => o.box),...labels.map(l => grow(l.box,3)),...marks];
  // The routing obstacles follow the centerlines. Include the raised bridges at crossings.
  for (const line of doc.lines) {
    const {straights} = drawnLine(doc,line);
    for (let i=1; i<straights.length; i++) {
      const a = straights[i-1]!, b = straights[i]!;
      if (a.segment !== b.segment) continue;
      const box = rectOf([a.to,b.from]), radius = distance(a.to,b.from)/2;
      blocked.push(grow(box.y0 === box.y1 ? {...box,y0:box.y0-radius} : {...box,x1:box.x1+radius},2));
    }
  }
  const placed: FlowLabel[] = [];
  for (const line of doc.lines) {
    const rate = entered[line.id];
    if (!rate) continue;
    const shown = displayValue("flow",readFlowRate(rate),choice);
    const text = shown.ok ? shown.value.text : rate;
    const box = place(drawnLine(doc,line).straights,measure(text,size),size*LINE_HEIGHT,blocked);
    if (!box) continue;
    placed.push({line:line.id,text,box});
    blocked.push(grow(box,3));
  }
  return placed;
}
