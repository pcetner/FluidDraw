// SVG helpers and the one function that draws a part symbol. The page, the
// palette cards and the drag ghost all use `symbol`.

import type { Angle, PartType, Shape, Step, StyleId, Vec } from "../core/model";
import { symbolOf } from "../core/parts";
import { fillOf, isDrawn } from "../core/shapes";

const NS = "http://www.w3.org/2000/svg";

export function svg<K extends keyof SVGElementTagNameMap>(
  name: K, attrs: Record<string, string | number> = {}, children: readonly SVGElement[] = [],
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}

export const pointList = (points: readonly Vec[]): string => points.map((p) => `${p[0]},${p[1]}`).join(" ");

/** The classes of a shape in a position: its fill, a dashed line, and "off" for a shape that is not drawn in the position. */
function classOf(shape: Shape, type: PartType, position: string | undefined): string {
  const names = [shape.kind === "text" ? "letters" : `fill-${fillOf(shape, position)}`];
  if (shape.kind === "polyline" && shape.dash) names.push("dash");
  if (!isDrawn(shape, type, position)) names.push("off");
  return names.join(" ");
}

/** The path of an outline with straight edges and arcs. */
function pathData(start: Vec, steps: readonly Step[], closed: boolean): string {
  const parts = [`M${start[0]} ${start[1]}`];
  for (const step of steps) {
    parts.push("to" in step
      ? `A${step.radius} ${step.radius} 0 0 ${step.clockwise ? 1 : 0} ${step.to[0]} ${step.to[1]}`
      : `L${step[0]} ${step[1]}`);
  }
  if (closed) parts.push("Z");
  return parts.join("");
}

/** Letters stay horizontal: they turn back by the angle of the part, around their own centre. */
const upright = (at: Vec, angle: Angle): string => (angle === 0 ? "" : `rotate(${-angle} ${at[0]} ${at[1]})`);

/**
 * The symbol of a part type in a style, at angle 0, around the origin. With a
 * position, the shapes have the fills of that position. The colour of the
 * body comes from the class of the group around the symbol. `angle` is the
 * angle that the group around the symbol has: the shapes do not turn here,
 * and the letters turn back by it.
 */
export function symbol(type: PartType, style: StyleId, position?: string, angle: Angle = 0): SVGGElement {
  return svg("g", { class: "symbol" }, symbolOf(type, style).shapes.map((shape) => {
    const names = classOf(shape, type, position);
    switch (shape.kind) {
      case "circle":
        return svg("circle", { cx: shape.centre[0], cy: shape.centre[1], r: shape.radius, class: names });
      case "polygon":
        return svg("polygon", { points: pointList(shape.points), class: names });
      case "polyline":
        return svg("polyline", { points: pointList(shape.points), class: names });
      case "path":
        return svg("path", { d: pathData(shape.start, shape.steps, shape.closed === true), class: names });
      case "text": {
        const node = svg("text", {
          x: shape.at[0], y: shape.at[1], dy: "0.36em", "text-anchor": "middle", "font-size": shape.size,
          transform: upright(shape.at, angle), class: names,
        });
        node.textContent = shape.text;
        return node;
      }
    }
  }));
}

/** Give a symbol that is on the page the fills and the shapes of another position. The nodes stay, so a fill can change smoothly. */
export function paint(node: SVGGElement, type: PartType, style: StyleId, position: string | undefined): void {
  symbolOf(type, style).shapes.forEach((shape, index) => node.children[index]?.setAttribute("class", classOf(shape, type, position)));
}

/** Keep the letters of a symbol that is on the page horizontal after its part turned to `angle`. */
export function turnLetters(node: SVGGElement, type: PartType, style: StyleId, angle: Angle): void {
  symbolOf(type, style).shapes.forEach((shape, index) => {
    if (shape.kind === "text") node.children[index]?.setAttribute("transform", upright(shape.at, angle));
  });
}
