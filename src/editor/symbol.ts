// SVG helpers and the one function that draws a part symbol. The page, the
// palette cards and the drag ghost all use `symbol`.

import type { PartType, Shape, Vec } from "../core/model";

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

const fillClass = (shape: Shape, position: string | undefined): string =>
  shape.kind === "polyline" ? "fill-none" : `fill-${(position !== undefined && shape.fillIn?.[position]) || shape.fill}`;

/**
 * The symbol of a part type at angle 0, around the origin. With a position,
 * the shapes have the fills of that position. The colour of the body comes
 * from the class of the group around the symbol.
 */
export function symbol(type: PartType, position?: string): SVGGElement {
  return svg("g", { class: "symbol" }, type.shapes.map((shape) => {
    const fill = fillClass(shape, position);
    switch (shape.kind) {
      case "circle":
        return svg("circle", { cx: shape.centre[0], cy: shape.centre[1], r: shape.radius, class: fill });
      case "polygon":
        return svg("polygon", { points: pointList(shape.points), class: fill });
      case "polyline":
        return svg("polyline", { points: pointList(shape.points), class: fill });
    }
  }));
}

/** Give a symbol that is on the page the fills of another position. The shapes stay, so a fill can change smoothly. */
export function paint(node: SVGGElement, type: PartType, position: string | undefined): void {
  type.shapes.forEach((shape, index) => node.children[index]?.setAttribute("class", fillClass(shape, position)));
}
