// SVG helpers and the one function that draws a part symbol. The page, the
// palette cards and the drag ghost all use `symbol`.

import type { PartType, Vec } from "../core/model";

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

/** The symbol of a part type at angle 0, around the origin. */
export function symbol(type: PartType): SVGGElement {
  return svg("g", { class: "symbol" }, type.shapes.map((shape) => {
    switch (shape.kind) {
      case "circle":
        return svg("circle", { cx: shape.centre[0], cy: shape.centre[1], r: shape.radius, class: `fill-${shape.fill}` });
      case "polygon":
        return svg("polygon", { points: pointList(shape.points), class: `fill-${shape.fill}` });
      case "polyline":
        return svg("polyline", { points: pointList(shape.points), class: "fill-none" });
    }
  }));
}
