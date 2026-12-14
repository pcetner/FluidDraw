// Draws the document. A drag preview is a document too, so the preview and
// the committed drawing use this one function.

import type { Angle, Document, Part, PartTypeId, StyleId } from "../core/model";
import { falseConnections } from "../core/check";
import { linesAt, looseEnds } from "../core/connect";
import { GRID, partBounds } from "../core/geometry";
import { lineRoute } from "../core/route";
import { partType } from "../core/parts";
import type { Overlay } from "./app";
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
}

// Sizes in screen pixels. They stay the same at every zoom.
const LOOSE_R = 5, OPEN_JUNCTION_R = 4, PORT_R = 3.5, HOT_PORT_R = 5.5, TARGET_R = 10, FALSE_R = 9;
const SET_MARK_R = 3, SET_MARK_GAP = 3, DIFFER_LABEL_GAP = 9, DIFFER_FONT = 12.5, HALO_GAP = 5, HALO_ROUND = 6;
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

export function render(layers: Layers, scene: Scene): void {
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
    return [svg("polyline", {
      points: pointList(route),
      class: classes("line", selection.has(line.id) && "selected", scene.hover === line.id && "hover", targetLines.has(line.id) && "target"),
    })];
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
  // A label such as "Open to closed" at each part that differs.
  for (const difference of differences ?? []) {
    const b = partBounds(difference.part);
    const label = svg("text", {
      x: (b.x0 + b.x1) / 2, y: b.y0 - DIFFER_LABEL_GAP * px, "text-anchor": "middle", "font-size": DIFFER_FONT * px, "stroke-width": 4 * px, class: "differ-label",
    });
    label.textContent = difference.change;
    marks.push(label);
  }
  for (const junction of doc.junctions) {
    const solid = linesAt(doc, { junction: junction.id }).length >= 3;
    marks.push(svg("circle", {
      cx: junction.at[0], cy: junction.at[1], r: solid ? JUNCTION_R : OPEN_JUNCTION_R * px,
      class: classes("junction", !solid && "open", selection.has(junction.id) && "selected", scene.hover === junction.id && "hover"),
    }));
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
}
