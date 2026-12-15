import type { Port, Rect, Shape, Step, TankGeometry, Vec } from "./model";
import { line } from "./shapes";

export const tankLooks = {
  box:"Closed box", vertical:"Low dome", dished:"Domed ends", cone:"Cone bottom",
  basin:"Open basin", horizontal:"Horizontal, round ends", "flat-ends":"Horizontal, flat ends",
} as const satisfies Record<TankGeometry["shape"],string>;

type Look = TankGeometry["shape"];

/** Legacy instances inherit a drawing's replacement tank symbol until the owner chooses a look. */
export function usesTankLook(t: TankGeometry, replacement: boolean): boolean {
  return !replacement || (t.useLook ?? (!!t.doubleWall || !["vertical","horizontal","basin"].includes(t.shape)));
}

/** The shell and the distance from a grid port to that shell along its inward normal. */
function wall(look: Look, b: Rect, inner: boolean) {
  const {x0,y0,x1,y1} = b, w = x1-x0, h = y1-y0, cx = (x0+x1)/2;
  const depth = Math.min(7,w*.12,h*.10);
  const radius = (w*w/4+depth*depth)/(2*depth);
  const dome = look === "vertical" || look === "dished";
  const cone = Math.min(22,h*.24,w*.28);
  const foot = look === "cone" ? cone : look === "dished" ? depth : 0;
  const r = Math.min(8,w*.12,h*.14);
  let start: Vec = [x0,y0+(dome ? depth : 0)];
  let steps: Step[];
  if (look === "horizontal") {
    start = [x0,y0+r];
    steps = [{to:[x0+r,y0],radius:r,clockwise:true},[x1-r,y0],{to:[x1,y0+r],radius:r,clockwise:true},
      [x1,y1-r],{to:[x1-r,y1],radius:r,clockwise:true},[x0+r,y1],{to:[x0,y1-r],radius:r,clockwise:true}];
  } else if (look === "basin") {
    steps = [[x0,y1],[x1,y1],[x1,y0]];
  } else {
    steps = [dome ? {to:[x1,y0+depth],radius,clockwise:true} : [x1,y0], [x1,y1-foot]];
    if (look === "cone") steps.push([cx,y1]);
    steps.push(look === "dished" ? {to:[x0,y1-depth],radius,clockwise:true} : [x0,y1-foot]);
  }
  const shell: Shape = {kind:"path",start,steps,closed:look !== "basin",fill:inner ? "none" : "panel"};
  function inset(p: Port): number {
    const [x,y] = p.at, [dx,dy] = p.direction;
    if (look === "horizontal") {
      const d = dx ? Math.min(y-y0,y1-y) : Math.min(x-x0,x1-x);
      return d >= r ? 0 : r-Math.sqrt(Math.max(0,d*(2*r-d)));
    }
    const offset = Math.abs(x-cx);
    if ((dy < 0 && dome) || (dy > 0 && look === "dished"))
      return offset*offset/(radius+Math.sqrt(Math.max(0,radius*radius-offset*offset)));
    if (dy > 0 && look === "cone") return cone*offset/(w/2);
    if (dx) {
      const d = dome && y-y0 < depth ? y-y0 : look === "dished" && y1-y < depth ? y1-y : undefined;
      if (d !== undefined) return w/2-Math.sqrt(Math.max(0,d*(2*radius-d)));
      if (look === "cone" && y1-y < cone) return w/2*(1-(y1-y)/cone);
    }
    return 0;
  }
  return {shell,inset};
}

export function vessel(t: TankGeometry, b: Rect, ports: readonly Port[]): Shape[] {
  const outer = wall(t.shape,b,false), shapes: Shape[] = [outer.shell];
  const gap = t.doubleWall ? Math.min(4,(b.x1-b.x0)*.10,(b.y1-b.y0)*.10) : 0;
  const liner = {x0:b.x0+gap,y0:b.y0+gap,x1:b.x1-gap,y1:b.y1-gap};
  if (gap) shapes.push(wall(t.shape,liner,true).shell);
  if (t.shape === "flat-ends") {
    const seam = Math.min(6,(liner.x1-liner.x0)*.10);
    for (const x of [liner.x0+seam,liner.x1-seam]) shapes.push(line([x,liner.y0],[x,liner.y1]));
  }
  for (const p of ports) {
    const [x,y] = p.at, [dx,dy] = p.direction;
    const inset = outer.inset(p);
    let end: Vec = [x-dx*inset,y-dy*inset];
    // At the corner the adjacent edge may be much nearer than the tangent point.
    if (dx && (y === b.y0 || y === b.y1)) {
      const turn = y === b.y0 ? -1 : 1;
      const d = outer.inset({...p,direction:[0,turn]});
      if (d < Math.abs(x-end[0])) end = [x,y-turn*d];
    }
    if (t.shape === "basin" && dy < 0 && x > b.x0 && x < b.x1)
      end = [x,y+Math.min(12,(b.y1-b.y0)/3)];
    if (Math.hypot(x-end[0],y-end[1]) > .001) shapes.push(line(p.at,end));
  }
  const level = (b.y0+b.y1)/2;
  if (t.holdsLiquid !== false) shapes.push(line([liner.x0,level],[liner.x1,level]));
  return shapes;
}
