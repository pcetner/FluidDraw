import type { Straight } from "./crossings";
import type { FlowDirection } from "./flow";
import { distance } from "./geometry";
import type { Vec } from "./model";

// A straight piece shorter than SHORTEST has no arrow if another piece can have it.
const LENGTH = 9, HALF_WIDTH = 4.5, SHORTEST = 34, BETWEEN = 160, CLOSEST = 80;

/** The points of a pipe in the order of its flow. */
export const alongFlow = (points: readonly Vec[], direction: FlowDirection | undefined): readonly Vec[] =>
  direction === "backward" ? [...points].reverse() : points;

/** Arrows grow in steps while the drawing is far out, so that they stay visible. */
export const arrowSize = (scale: number): number => Math.min(3,Math.max(1,Math.ceil(3.2/scale)/4));

/** One arrow at the middle of each long straight piece, and more arrows on a very long one. */
export function flowArrows(straights: readonly Straight[], direction: FlowDirection | undefined, size = 1): Vec[][] {
  if (direction !== "forward" && direction !== "backward") return [];
  const pieces = straights.map(s => ({...s,length:distance(s.from,s.to)}));
  let chosen = pieces.filter(s => s.length >= SHORTEST*size);
  if (!chosen.length) chosen = pieces.filter(s => s.length > LENGTH*size).sort((a,b) => b.length-a.length).slice(0,1);
  let last: {segment:number; at:Vec} | undefined;
  return chosen.flatMap(({segment,from,to,length}) => {
    const u: Vec = [(to[0]-from[0])/length,(to[1]-from[1])/length], count = Math.max(1,Math.round(length/(BETWEEN*size)));
    const forward = direction === "forward" ? 1 : -1, half = LENGTH*size/2*forward, side = HALF_WIDTH*size*forward;
    return Array.from({length:count},(_,i) => length*(i+0.5)/count).flatMap(middle => {
      const at = (along: number, across: number): Vec => [from[0]+u[0]*along-u[1]*across,from[1]+u[1]*along+u[0]*across];
      const centre = at(middle,0);
      // The pieces between bridges can be short, so some of them have no arrow.
      if (last?.segment === segment && distance(last.at,centre) < CLOSEST*size) return [];
      last = {segment,at:centre};
      return [[at(middle+half,0),at(middle-half,side),at(middle-half,-side)]];
    });
  });
}

/** A pipe without flow is thin and gray: the color `quiet`. A pipe whose flow is not certain has dashes. */
export const flowLine = (direction: FlowDirection | undefined, quiet: string): Record<string,string | number> =>
  direction === "none" ? {stroke:quiet,"stroke-width":1.5} : direction === "uncertain" ? {"stroke-dasharray":"7 6"} : {};
