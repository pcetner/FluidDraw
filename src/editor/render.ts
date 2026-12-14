// Draws the document. A drag preview is a document too, so the preview and
// the committed drawing use this one function.

import type { Document } from "../core/model";
import { falseConnections } from "../core/check";
import { linesAt, looseEnds } from "../core/connect";
import { GRID } from "../core/geometry";
import { lineRoute } from "../core/route";
import { partType } from "../core/parts";
import type { Overlay } from "./app";
import { pointList, svg, symbol } from "./symbol";
import type { View } from "./view";

export interface Layers {
  readonly grid: SVGPatternElement;
  readonly gridPath: SVGPathElement;
  readonly world: SVGGElement;
  readonly lines: SVGGElement;
  readonly parts: SVGGElement;
  readonly marks: SVGGElement;
}

export interface Scene {
  readonly doc: Document;
  readonly selection: ReadonlySet<string>;
  readonly overlay: Overlay;
  readonly view: View;
}

// Sizes in screen pixels. They stay the same at every zoom.
const LOOSE_R = 5, OPEN_JUNCTION_R = 4, PORT_R = 3.5, HOT_PORT_R = 5.5, TARGET_R = 10, FALSE_R = 9;
/** Radius of the dot on a junction of three or more lines, in page units. */
const JUNCTION_R = 3.2;

const classes = (...names: (string | false)[]): string => names.filter(Boolean).join(" ");

export function render(layers: Layers, scene: Scene): void {
  const { doc, selection, overlay, view } = scene;
  const px = 1 / view.scale; // one screen pixel in page units
  const transform = `translate(${view.x} ${view.y}) scale(${view.scale})`;
  layers.world.setAttribute("transform", transform);
  layers.grid.setAttribute("patternTransform", transform);
  layers.gridPath.setAttribute("stroke-width", String(0.6 * px));
  layers.gridPath.setAttribute("visibility", view.scale * GRID < 5 ? "hidden" : "visible");

  const targetLines = new Set(overlay.targetLines);
  layers.lines.replaceChildren(...doc.lines.flatMap((line) => {
    const route = lineRoute(doc, line);
    if (route.length < 2) return [];
    return [svg("polyline", {
      points: pointList(route),
      class: classes("line", selection.has(line.id) && "selected", targetLines.has(line.id) && "target"),
    })];
  }));

  layers.parts.replaceChildren(...doc.parts.map((part) => svg("g", {
    class: classes("part", selection.has(part.id) && "selected", overlay.ghosts.includes(part.id) && "ghost-part"),
    transform: `translate(${part.at[0]} ${part.at[1]}) rotate(${part.angle})`,
  }, [symbol(partType(part.type))])));

  const marks: SVGElement[] = [];
  for (const junction of doc.junctions) {
    const solid = linesAt(doc, { junction: junction.id }).length >= 3;
    marks.push(svg("circle", {
      cx: junction.at[0], cy: junction.at[1], r: solid ? JUNCTION_R : OPEN_JUNCTION_R * px,
      class: classes("junction", !solid && "open", selection.has(junction.id) && "selected"),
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
