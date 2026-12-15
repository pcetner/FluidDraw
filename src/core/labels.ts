// Where the text beside a part goes: its name, and the change of its position
// while the page compares two states. A text is horizontal and sits below,
// above, right or left of the body of its part, on the first of these sides
// that is clear of the lines, the ports, the bodies of other parts and the
// texts that are placed already. A text keeps its side while that side is
// clear, and goes back to an earlier side only when that side is clear with
// some room. So it does not jump from side to side during a drag.
// Nothing here knows the markup of the page, so tests can run it.

import type { Document, Part, Rect, Vec } from "./model";
import { grow, inRect, partBounds, partPorts, rectOf, rectsOverlap } from "./geometry";
import { lineRoute } from "./route";
import { layoutGroups, noteCoversName } from "./layout-groups";
import { partType } from "./parts";

export type LabelSide = "below" | "above" | "right" | "left";
export type LabelKind = "name" | "change";

/** A text to place. */
export interface Wanted {
  readonly part: Part;
  readonly kind: LabelKind;
  readonly text: string;
  /** The width and the height of the text, in page units. */
  readonly width: number;
  readonly height: number;
}

/** A text at its place. */
export interface Label {
  /** The ID of the part. */
  readonly part: string;
  readonly kind: LabelKind | "capacity";
  readonly text: string;
  readonly side: LabelSide;
  /** The box of the text, in page units. */
  readonly box: Rect;
}

/** The side that each text had last, by `memoryKey`. */
export type LabelMemory = Map<string, LabelSide>;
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

/** An estimate of the width of a text, for a page that cannot measure it. */
export const estimateWidth = (text: string, size: number): number => text.length * size * 0.64;

export const LINE_HEIGHT = 1.2;
export const nameSize = (scale: number, factor = 1): number => factor * Math.min(14, Math.max(11, 11.5 / scale));

export function wantedNames(doc: Document, names: ReadonlyMap<string, string> | null | undefined,
  size: number, measure = estimateWidth): Wanted[] {
  return doc.parts.flatMap((part) => {
    const text = names?.get(part.id);
    return text ? [{part, kind: "name", text, width: measure(text, size), height: size * LINE_HEIGHT}] : [];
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
interface Obstacle { readonly box: Rect; readonly cost: number; readonly part?: string }
// No side is clear: a text over a line or a port can still be read, and a text over a symbol or over another text cannot.
const BODY_COST = 8, TEXT_COST = 8, LINE_COST = 3, PORT_COST = 2;

const CELL = 120;
/** Finds the boxes near a box without a look at every box of a large drawing. */
class BoxGrid {
  private readonly cells = new Map<string, Obstacle[]>();
  constructor(items: readonly Obstacle[] = []) { for (const item of items) this.add(item); }
  private *keys(b: Rect): Generator<string> {
    const x1 = Math.floor(b.x1 / CELL), y1 = Math.floor(b.y1 / CELL);
    for (let x = Math.floor(b.x0 / CELL); x <= x1; x++) for (let y = Math.floor(b.y0 / CELL); y <= y1; y++) yield x + "," + y;
  }
  add(item: Obstacle): void {
    for (const key of this.keys(item.box)) {
      const cell = this.cells.get(key);
      if (cell) cell.push(item); else this.cells.set(key, [item]);
    }
  }
  /** What a text in this box covers, without the body of its own part. */
  cost(box: Rect, part?: string): number {
    const seen = new Set<Obstacle>();
    let sum = 0;
    for (const key of this.keys(box)) for (const item of this.cells.get(key) ?? []) {
      if (seen.has(item) || !rectsOverlap(box, item.box)) continue;
      seen.add(item);
      if (part === undefined || item.part !== part) sum += item.cost;
    }
    return sum;
  }
}
const grids = new WeakMap<readonly Obstacle[], BoxGrid>(), found = new WeakMap<Document, readonly Obstacle[]>();
const gridOf = (items: readonly Obstacle[]): BoxGrid => {
  let grid = grids.get(items);
  if (!grid) grids.set(items, grid = new BoxGrid(items));
  return grid;
};

export function obstacles(doc: Document): readonly Obstacle[] {
  let items = found.get(doc);
  if (!items) found.set(doc, items = findObstacles(doc));
  return items;
}

function findObstacles(doc: Document): Obstacle[] {
  const out: Obstacle[] = [];
  for (const part of doc.parts) {
    out.push({ box: partBounds(part, doc), cost: BODY_COST, part: part.id });
    for (const port of partPorts(part, doc)) {
      const reach: Vec = [port.at[0] + port.direction[0] * PORT_REACH, port.at[1] + port.direction[1] * PORT_REACH];
      out.push({ box: grow(rectOf([port.at, reach]), CLEAR), cost: PORT_COST });
    }
  }
  for (const line of doc.lines) {
    const route = lineRoute(doc, line);
    for (let i = 0; i + 1 < route.length; i++) out.push({ box: grow(rectOf([route[i]!, route[i + 1]!]), CLEAR), cost: LINE_COST });
  }
  return out;
}

/** Put each port name outside the body, to one side of its outgoing pipe. */
export function portLabels(doc: Document, part: Part, labels: readonly Label[], size: number, measure = estimateWidth) {
  const body = partBounds(part,doc), gap = size * .5, height = size * LINE_HEIGHT;
  const blocked = [...obstacles(doc), ...labels.map(l => ({box:l.box,cost:TEXT_COST}))];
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

/**
 * Place the texts, in their order. `memory` has the side that each text had
 * at the last call, and gets the sides of this call.
 */
export function placeLabels(doc: Document, wanted: readonly Wanted[], memory: LabelMemory = new Map(), fixed?: readonly Obstacle[]): Label[] {
  if (wanted.length === 0) { memory.clear(); return []; }
  const barriers = gridOf(fixed ?? obstacles(doc)), texts = new BoxGrid();
  const freeNotes = doc.notes?.length ? doc.notes.filter(n => !layoutGroups(doc).owned.has(n.id)) : [];
  const placed: Label[] = [];
  const next: LabelMemory = new Map();
  for (const want of wanted) {
    const body = partBounds(want.part, doc);
    const key = memoryKey(want.part.id, want.kind);
    const last = memory.get(key);
    const order = ORDER[want.kind];
    const cost = (box: Rect): number => {
      let sum = barriers.cost(box, want.part.id) + texts.cost(box);
      if (want.kind === "name") for (const note of freeNotes) if (noteCoversName(note,box)) sum += TEXT_COST;
      return sum;
    };
    let best: { side: LabelSide; box: Rect; cost: number } | undefined;
    for (const side of order) {
      const box = sideBox(body, side, want.width, want.height);
      const here = cost(box);
      // A side before the last side wins only if it is clear with room. The last side wins a tie.
      const earlier = last !== undefined && order.indexOf(side) < order.indexOf(last);
      if (here === 0 && (!earlier || cost(grow(box, RETURN_ROOM)) === 0)) { best = { side, box, cost: 0 }; break; }
      const price = here + (side === last ? 0 : 0.5);
      if (!best || price < best.cost) best = { side, box, cost: price };
    }
    if (!best) continue;
    next.set(key, best.side);
    texts.add({ box: grow(best.box, CLEAR), cost: TEXT_COST });
    placed.push({ part: want.part.id, kind: want.kind, text: want.text, side: best.side, box: best.box });
  }
  memory.clear();
  for (const [key, side] of next) memory.set(key, side);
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
