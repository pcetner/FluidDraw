import type { Angle, Shape, Vec } from "./model";
import { verticalRadius } from "./model";

export const pointList = (points: readonly Vec[]): string => points.map((p) => p.join(",")).join(" ");
export const upright = (at: Vec, angle: Angle): string => angle === 0 ? "" : `rotate(${-angle} ${at[0]} ${at[1]})`;

export function shapeAttributes(shape: Shape, angle: Angle): Record<string, string | number> {
  const attrs = geometry(shape, angle);
  if (shape.dash) {
    attrs["stroke-dasharray"] = shape.dash === true ? "3.6 3.6" : shape.dash.join(" ");
    attrs["stroke-linecap"] = "butt";
  }
  return attrs;
}

function geometry(shape: Shape, angle: Angle): Record<string, string | number> {
  switch (shape.kind) {
    case "circle": return {cx: shape.centre[0], cy: shape.centre[1], r: shape.radius};
    case "polygon":
    case "polyline": return {points: pointList(shape.points)};
    case "text": return {x: shape.at[0], y: shape.at[1], dy: "0.36em", "text-anchor": "middle",
      "font-size": shape.size, transform: upright(shape.at, angle)};
    case "path": {
      const parts = [`M${shape.start.join(" ")}`];
      for (const step of shape.steps) parts.push("to" in step
        ? `A${step.radius} ${step[verticalRadius] ?? step.radius} 0 0 ${step.clockwise ? 1 : 0} ${step.to.join(" ")}` : `L${step.join(" ")}`);
      if (shape.closed) parts.push("Z");
      return {d: parts.join("")};
    }
  }
}
