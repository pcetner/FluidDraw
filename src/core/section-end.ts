// A fixed point in the focus view. The pipe ID follows the outside end
// through splits, joins and reversals. The direction points into the drawing.
import type { End, Side, Vec } from "./model";

const marker = Symbol("section exit");
const inward: Record<Side,Vec> = {left:[1,0],right:[-1,0],top:[0,1],bottom:[0,-1]};
type Marked = End & {readonly [marker]?: {id:string; dir:Vec}};

export const exitEnd = (id: string, point: Vec, side: Side): Marked => ({point,[marker]:{id,dir:inward[side]}});
export const exitId = (end: End) => (end as Marked)[marker]?.id;
export const exitDirection = (end: End) => (end as Marked)[marker]?.dir;
