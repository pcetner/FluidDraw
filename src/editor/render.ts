// Draws the document. A drag preview is a document too, so the preview and
// the committed drawing use this one function.

import type { Angle, Document, Part, PartTypeId, StyleId } from "../core/model";
import { falseConnections } from "../core/check";
import { linesAt, looseEnds } from "../core/connect";
import { GRID, partBounds } from "../core/geometry";
import type { Fluid } from "../core/names";
import { COLOR, findFluid } from "../core/names";
import { lineRoute } from "../core/route";
import { partType } from "../core/parts";
import type { Overlay } from "./app";
import type { Label, LabelMemory, Wanted } from "./labels";
import { estimateWidth, placeLabels } from "./labels";
import type { Difference, Shown } from "./state-actions";
import { paint, pointList, svg, symbol, turnLetters } from "./symbol";
import type { View } from "./view";

export interface Layers {
  readonly grid: SVGPatternElement;
  readonly gridDot: SVGCircleElement;
  readonly world: SVGGElement;
  readonly lines: SVGGElement;
  readonly parts: SVGGElement;
  readonly marks: SVGGElement;
}

export interface Scene {
  readonly doc: Document;
  /** The symbol style of the drawing. */
  readonly style: StyleId;
  readonly selection: ReadonlySet<string>;
  /** The part, line or junction under the pointer. */
  readonly hover?: string | null;
  readonly overlay: Overlay;
  readonly view: View;
  /** The position of a part in the state on the screen. Without it, parts have no position colours. */
  readonly position?: (part: Part) => Shown | undefined;
  /** The parts that differ between the two states that the page compares. Null: no comparison. */
  readonly differences?: readonly Difference[] | null;
  /** The name of each part, by part ID. Without it, the drawing shows no names. */
  readonly names?: ReadonlyMap<string, string> | null;
  /** The fluids of the drawing. A line has the colour of its fluid. */
  readonly fluids?: readonly Fluid[];
  /** Changes when another drawing opens. The names then forget the sides that they had. */
  readonly drawing?: number;
}

/**
 * The colour of a fluid on the page, as a CSS value. A built-in fluid has a
 * colour for each theme. Null for a fluid with no colour, and for no fluid:
 * the line then has the colour of the symbols.
 */
export function fluidColour(fluid: Fluid | undefined): string | null {
  if (!fluid) return null;
  if (fluid.color !== undefined && COLOR.test(fluid.color)) return fluid.color;
  return fluid.id === "water" ? "var(--water)" : fluid.id === "air" ? "var(--air)" : null;
}

// Sizes in screen pixels. They stay the same at every zoom.
const LOOSE_R = 5, OPEN_JUNCTION_R = 4, PORT_R = 3.5, HOT_PORT_R = 5.5, TARGET_R = 10, FALSE_R = 9;
const SET_MARK_R = 3, SET_MARK_GAP = 3, DIFFER_FONT = 12.5, HALO_GAP = 5, HALO_ROUND = 6;
/** A text takes this much height for each unit of its font size. */
const LINE_HEIGHT = 1.2;

/**
 * The font size of a name, in page units. It is 11.5 pixels on the screen
 * near the normal zoom, and it stays between 11 and 14 page units, so a name
 * grows with the drawing and does not cover it when the drawing is small.
 */
export const nameSize = (scale: number): number => Math.min(14, Math.max(11, 11.5 / scale));

// The width of a text, measured in the font of the page. A page that cannot measure uses an estimate.
let pen: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
function textWidth(text: string, size: number, weight: 400 | 600): number {
  if (pen === undefined) {
    pen = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    // The widths of the font that the page showed before its own font arrived are wrong.
    if (pen) void document.fonts?.ready.then(() => widths.clear());
  }
  if (!pen) return estimateWidth(text, size);
  const key = `${weight} ${text}`;
  let em = widths.get(key);
  if (em === undefined) {
    pen.font = `${weight} 100px ${getComputedStyle(document.documentElement).getPropertyValue("--sans") || "sans-serif"}`;
    em = pen.measureText(text).width / 100;
    widths.set(key, em);
  }
  return em * size;
}

const memories = new WeakMap<SVGGElement, { drawing: number | undefined; sides: LabelMemory }>();
/** The dots of the paper are at least this many screen pixels apart. */
const DOT_SPACE = 14;
/** Radius of the dot on a junction of three or more lines, in page units. */
const JUNCTION_R = 3.2;

const classes = (...names: (string | false | undefined)[]): string => names.filter(Boolean).join(" ");

/** A part on the page. It stays while the part stays, so that its fill can change smoothly. */
interface PartNode {
  readonly g: SVGGElement;
  readonly type: PartTypeId;
  readonly style: StyleId;
  readonly symbol: SVGGElement;
  angle: Angle;
  classes: string;
  transform: string;
  position: string | undefined;
}
const partNodes = new WeakMap<SVGGElement, Map<string, PartNode>>();

function renderParts(layer: SVGGElement, scene: Scene, differs: ReadonlySet<string>): void {
  const { doc, style, selection, overlay } = scene;
  let nodes = partNodes.get(layer);
  if (!nodes) { nodes = new Map(); partNodes.set(layer, nodes); }
  const order = doc.parts.map((part) => {
    const type = partType(part.type);
    const shown = scene.position?.(part);
    let node = nodes.get(part.id);
    // Another style gives the part a new symbol. The body and the ports are the same, so nothing else moves.
    if (!node || node.type !== part.type || node.style !== style) {
      const drawn = symbol(type, style, shown?.position, part.angle);
      node = { g: svg("g", {}, [drawn]), type: part.type, style, symbol: drawn, angle: part.angle, classes: "", transform: "", position: shown?.position };
      nodes.set(part.id, node);
    }
    const names = classes("part", selection.has(part.id) && "selected", scene.hover === part.id && "hover", overlay.ghosts.includes(part.id) && "ghost-part",
      shown && `role-${shown.role}`, differs.has(part.id) && "differs");
    if (names !== node.classes) { node.g.setAttribute("class", names); node.classes = names; }
    const transform = `translate(${part.at[0]} ${part.at[1]}) rotate(${part.angle})`;
    if (transform !== node.transform) { node.g.setAttribute("transform", transform); node.transform = transform; }
    if (part.angle !== node.angle) { turnLetters(node.symbol, type, style, part.angle); node.angle = part.angle; }
    if (shown?.position !== node.position) { paint(node.symbol, type, style, shown?.position); node.position = shown?.position; }
    return node.g;
  });
  if (nodes.size > order.length) {
    const kept = new Set(doc.parts.map((part) => part.id));
    for (const id of nodes.keys()) if (!kept.has(id)) nodes.delete(id);
  }
  // Putting a node in again would stop its change of fill, so the layer changes only when the parts do.
  const same = layer.children.length === order.length && order.every((g, index) => layer.children[index] === g);
  if (!same) layer.replaceChildren(...order);
}

/** Draws the scene. Returns the texts beside the parts at their places: the names, and the changes of a comparison. */
export function render(layers: Layers, scene: Scene): Label[] {
  const { doc, selection, overlay, view } = scene;
  const px = 1 / view.scale; // one screen pixel in page units
  const transform = `translate(${view.x} ${view.y}) scale(${view.scale})`;
  layers.world.setAttribute("transform", transform);
  layers.grid.setAttribute("patternTransform", transform);
  // A faint dot at every grid point. Far out, only every second or fourth point has a dot.
  let step = GRID;
  while (step * view.scale < DOT_SPACE) step *= 2;
  for (const [name, value] of [["width", step], ["height", step], ["x", -step / 2], ["y", -step / 2]] as const) layers.grid.setAttribute(name, String(value));
  for (const name of ["cx", "cy"]) layers.gridDot.setAttribute(name, String(step / 2));
  layers.gridDot.setAttribute("r", String(px));

  const targetLines = new Set(overlay.targetLines);
  layers.lines.replaceChildren(...doc.lines.flatMap((line) => {
    const route = lineRoute(doc, line);
    if (route.length < 2) return [];
    const node = svg("polyline", {
      points: pointList(route),
      class: classes("line", selection.has(line.id) && "selected", scene.hover === line.id && "hover", targetLines.has(line.id) && "target"),
    });
    const colour = fluidColour(findFluid(scene.fluids ?? [], line.fluid));
    if (colour) node.style.setProperty("--wire", colour);
    return [node];
  }));

  // While the page compares two states, everything but the parts that differ is faint.
  const differences = scene.differences ?? null;
  layers.world.classList.toggle("comparing", differences !== null);
  renderParts(layers.parts, scene, new Set(differences?.map((d) => d.part.id)));

  const marks: SVGElement[] = [];
  // A dot at the corner of a part whose position is set in the state on the screen, and not in the Default State.
  if (scene.position) {
    for (const part of doc.parts) {
      if (!scene.position(part)?.set) continue;
      const b = partBounds(part);
      marks.push(svg("circle", { cx: b.x1 + SET_MARK_GAP * px, cy: b.y0 - SET_MARK_GAP * px, r: SET_MARK_R * px, class: "set-mark" }));
    }
  }
  // A thin outline around each selected part.
  for (const part of doc.parts) {
    if (!selection.has(part.id) || overlay.ghosts.includes(part.id)) continue;
    const b = partBounds(part), gap = HALO_GAP * px;
    marks.push(svg("rect", {
      x: b.x0 - gap, y: b.y0 - gap, width: b.x1 - b.x0 + 2 * gap, height: b.y1 - b.y0 + 2 * gap, rx: HALO_ROUND * px, class: "halo",
    }));
  }
  // The name of each part, and a text such as "Open to closed" at each part that differs. Each goes to a
  // side of its part that is clear of the lines, the ports, the other parts and the other texts.
  const nameFont = nameSize(view.scale), changeFont = DIFFER_FONT * px;
  const differing = new Set(differences?.map((d) => d.part.id));
  const wanted: Wanted[] = [];
  for (const part of doc.parts) {
    const text = scene.names?.get(part.id);
    if (text) wanted.push({ part, kind: "name", text, width: textWidth(text, nameFont, 400), height: nameFont * LINE_HEIGHT });
  }
  for (const difference of differences ?? []) {
    wanted.push({ part: difference.part, kind: "change", text: difference.change, width: textWidth(difference.change, changeFont, 600), height: changeFont * LINE_HEIGHT });
  }
  let memory = memories.get(layers.marks);
  if (!memory || memory.drawing !== scene.drawing) { memory = { drawing: scene.drawing, sides: new Map() }; memories.set(layers.marks, memory); }
  const labels = placeLabels(doc, wanted, memory.sides);
  for (const label of labels) {
    const change = label.kind === "change";
    const node = svg("text", {
      x: (label.box.x0 + label.box.x1) / 2, y: (label.box.y0 + label.box.y1) / 2, dy: "0.36em", "text-anchor": "middle",
      "font-size": change ? changeFont : nameFont, "stroke-width": (change ? 4 : 3) * px,
      class: change ? "differ-label" : classes("name-label", selection.has(label.part) && "selected", scene.hover === label.part && "hover", differing.has(label.part) && "differs"),
    });
    node.textContent = label.text;
    marks.push(node);
  }
  for (const junction of doc.junctions) {
    const lines = linesAt(doc, { junction: junction.id });
    const solid = lines.length >= 3;
    const node = svg("circle", {
      cx: junction.at[0], cy: junction.at[1], r: solid ? JUNCTION_R : OPEN_JUNCTION_R * px,
      class: classes("junction", !solid && "open", selection.has(junction.id) && "selected", scene.hover === junction.id && "hover"),
    });
    // A junction has the colour of the fluid of its lines.
    const colour = fluidColour(findFluid(scene.fluids ?? [], lines.find((line) => line.fluid !== undefined)?.fluid));
    if (colour) node.style.setProperty("--wire", colour);
    marks.push(node);
  }
  for (const end of looseEnds(doc)) {
    marks.push(svg("circle", { cx: end.at[0], cy: end.at[1], r: LOOSE_R * px, class: "loose" }));
  }
  // A port or loose end that lies on a line or port without a connection. Not shown where the
  // drag in progress will connect it on release.
  for (const flaw of falseConnections(doc)) {
    const willConnect = overlay.targets.some((t) => t[0] === flaw.at[0] && t[1] === flaw.at[1])
      || (flaw.line !== undefined && targetLines.has(flaw.line));
    if (!willConnect) marks.push(svg("circle", { cx: flaw.at[0], cy: flaw.at[1], r: FALSE_R * px, class: "false-ring" }));
  }
  for (const guide of overlay.guides) {
    marks.push(svg("line", { x1: guide.from[0], y1: guide.from[1], x2: guide.to[0], y2: guide.to[1], class: "guide" }));
  }
  for (const dot of overlay.portDots) {
    marks.push(svg("circle", {
      cx: dot.at[0], cy: dot.at[1], r: (dot.hot ? HOT_PORT_R : PORT_R) * px, class: classes("port-dot", dot.hot && "hot"),
    }));
  }
  for (const at of overlay.targets) {
    marks.push(svg("circle", { cx: at[0], cy: at[1], r: TARGET_R * px, class: "target-ring" }));
  }
  if (overlay.marquee) {
    const m = overlay.marquee;
    marks.push(svg("rect", { x: m.x0, y: m.y0, width: m.x1 - m.x0, height: m.y1 - m.y0, class: "marquee" }));
  }
  layers.marks.replaceChildren(...marks);
  return labels;
}
