// SVG helpers and the one function that draws a part symbol. The page, the
// library and the drag ghost all use `symbol`.

import type { Angle, PartType, Shape, StyleId } from "../core/model";
import { symbolOf } from "../core/parts";
import { fillOf, isDrawn } from "../core/shapes";
import { shapeAttributes, upright } from "../core/symbol-svg";
export { pointList } from "../core/symbol-svg";

const NS = "http://www.w3.org/2000/svg";

export function svg<K extends keyof SVGElementTagNameMap>(
  name: K, attrs: Record<string, string | number> = {}, children: readonly SVGElement[] = [],
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}

/** The classes of a shape in a position: its fill, a dashed line, and "off" for a shape that is not drawn in the position. */
function classOf(shape: Shape, type: Pick<PartType, "positions">, position: string | undefined): string {
  const names = [shape.kind === "text" ? "letters" : `fill-${fillOf(shape, position)}`];
  if (shape.dash) names.push("dash");
  if (!isDrawn(shape, type, position)) names.push("off");
  return names.join(" ");
}

/**
 * The symbol of a part type in a style, at angle 0, around the origin. With a
 * position, the shapes have the fills of that position. The colour of the
 * body comes from the class of the group around the symbol. `angle` is the
 * angle that the group around the symbol has: the shapes do not turn here,
 * and the letters turn back by it.
 */
export function symbol(type: PartType, style: StyleId, position?: string, angle: Angle = 0): SVGGElement {
  return svg("g", { class: "symbol" }, symbolOf(type, style).shapes.map((shape) => drawShape(shape, type, position, angle)));
}

export function drawShape(shape: Shape, type: Pick<PartType, "positions">, position?: string, angle: Angle = 0): SVGElement {
  const node = svg(shape.kind, { ...shapeAttributes(shape, angle), class: classOf(shape, type, position) });
  if (shape.kind === "text") node.textContent = shape.text;
  return node;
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
