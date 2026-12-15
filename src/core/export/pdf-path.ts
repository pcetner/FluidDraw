import { num } from "./pdf-document";
import type { Vec } from "../model";

export type Matrix = readonly [number,number,number,number,number,number];
export const identity: Matrix = [1,0,0,1,0,0];
export function multiply([a,b,c,d,e,f]:Matrix,[g,h,i,j,k,l]:Matrix): Matrix {
  return [a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f];
}

const numeric = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
export function numbers(s:string): number[] {
  if (s.replace(numeric,"").replace(/[\s,]/g,"")) throw new Error("Invalid SVG numbers: "+s);
  const values = (s.match(numeric) ?? []).map(Number);
  if (!values.every(Number.isFinite)) throw new Error("Invalid SVG coordinate.");
  return values;
}

export function transform(s: string): Matrix {
  let matrix = identity;
  for (const match of s.matchAll(/([a-z]+)\(([^()]*)\)/gi)) {
    const v = numbers(match[2]!), x = v[0]!, y = v[1] ?? 0;
    let local: Matrix;
    if (match[1]==="translate" && [1,2].includes(v.length)) local = [1,0,0,1,x,y];
    else if (match[1]==="scale" && [1,2].includes(v.length)) local = [x,0,0,v[1] ?? x,0,0];
    else if (match[1]==="rotate" && [1,3].includes(v.length)) {
      const c = Math.cos(x*Math.PI/180), d = Math.sin(x*Math.PI/180), cy = v[2] ?? 0;
      local = [c,d,-d,c,y-c*y+d*cy,cy-d*y-c*cy];
    } else if (match[1]==="matrix" && v.length===6) local = [x,y,v[2]!,v[3]!,v[4]!,v[5]!];
    else throw new Error("Unsupported SVG transform: "+match[0]);
    matrix = multiply(matrix,local);
  }
  if (s.replace(/[a-z]+\([^()]*\)/gi,"").trim()) throw new Error("Invalid SVG transform: "+s);
  return matrix;
}

export class Bounds {
  x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
  include(x:number,y:number) {
    this.x0 = Math.min(this.x0,x); this.x1 = Math.max(this.x1,x);
    this.y0 = Math.min(this.y0,y); this.y1 = Math.max(this.y1,y);
  }
  extend(box:Bounds,[a,b,c,d,e,f]:Matrix, pad = 0) {
    if (box.x1<box.x0) return;
    for (const x of [box.x0-pad,box.x1+pad]) for (const y of [box.y0-pad,box.y1+pad])
      this.include(a*x+c*y+e,b*x+d*y+f);
  }
}

class Path {
  readonly bounds = new Bounds();
  readonly ops: string[] = [];
  op(cmd:string,...v:number[]) {
    for (let i=0; i<v.length; i+=2) this.bounds.include(v[i]!,v[i+1]!);
    this.ops.push([...v.map(num),cmd].join(" "));
  }
}

// Convert the SVG endpoint representation to ellipse axes and sweep, then split at quarter turns.
function arc(p:Path, start:Vec, end:Vec, rx:number, ry:number, degrees:number, large:number, sweep:number) {
  if (rx<0 || ry<0 || ![0,1].includes(large) || ![0,1].includes(sweep)) throw new Error("Invalid SVG arc.");
  if (start[0]===end[0] && start[1]===end[1]) return;
  if (!rx || !ry) { p.op("l",...end); return; }
  const phi = degrees*Math.PI/180, co = Math.cos(phi), si = Math.sin(phi);
  const dx = (start[0]-end[0])/2, dy = (start[1]-end[1])/2;
  const x = co*dx+si*dy, y = -si*dx+co*dy;
  const k = Math.max(1,Math.hypot(x/rx,y/ry));
  rx *= k; ry *= k;
  const u = x/rx, v = y/ry;
  const factor = (large===sweep ? -1 : 1)*Math.sqrt(Math.max(0,1/(u*u+v*v)-1));
  const cx = factor*v, cy = -factor*u;
  const ox = (start[0]+end[0])/2+co*rx*cx-si*ry*cy, oy = (start[1]+end[1])/2+si*rx*cx+co*ry*cy;
  const angle = Math.atan2(v-cy,u-cx);
  let delta = Math.atan2(-v-cy,-u-cx)-angle;
  if (sweep && delta<0) delta += 2*Math.PI;
  if (!sweep && delta>0) delta -= 2*Math.PI;
  const count = Math.ceil(Math.abs(delta)/(Math.PI/2)), step = delta/count, h = 4/3*Math.tan(step/4);
  const point = (a:number,t:number): Vec => {
    const ax = rx*(Math.cos(a)-t*Math.sin(a)), ay = ry*(Math.sin(a)+t*Math.cos(a));
    return [ox+co*ax-si*ay,oy+si*ax+co*ay];
  };
  for (let i=0; i<count; i++) {
    const a = angle+i*step, b = a+step;
    p.op("c",...point(a,h),...point(b,-h),...(i+1===count ? end : point(b,0)));
  }
}

export function geometry(tag:string,a:Record<string,string>): Path {
  const p = new Path();
  const n = (key:string) => {
    const v = Number(a[key]);
    if (!Number.isFinite(v)) throw new Error("Missing or invalid SVG "+key+".");
    return v;
  };
  if (tag==="rect") {
    const x=n("x"), y=n("y"), w=n("width"), h=n("height");
    p.bounds.include(x,y); p.bounds.include(x+w,y+h);
    p.ops.push([x,y,w,h].map(num).join(" ")+" re");
  } else if (tag==="line") {
    p.op("m",n("x1"),n("y1")); p.op("l",n("x2"),n("y2"));
  } else if (tag==="circle" || tag==="ellipse") {
    const x=n("cx"), y=n("cy"), rx=n(tag==="circle"?"r":"rx"), ry=n(tag==="circle"?"r":"ry");
    p.op("m",x+rx,y);
    arc(p,[x+rx,y],[x-rx,y],rx,ry,0,0,1);
    arc(p,[x-rx,y],[x+rx,y],rx,ry,0,0,1);
    p.op("h");
  } else if (tag==="polyline" || tag==="polygon") {
    const v=numbers(a.points!);
    if (v.length%2) throw new Error("Invalid SVG point list.");
    for (let i=0; i<v.length; i+=2) p.op(i===0?"m":"l",v[i]!,v[i+1]!);
    if (tag==="polygon") p.op("h");
  } else if (tag==="path") {
    const path = a.d!.trim();
    const groups = /([MLACZ])([^MLACZ]*)/g;
    if (!path.startsWith("M")) throw new Error("Expected an SVG move command.");
    let at:Vec = [0,0], first = at;
    for (const m of path.matchAll(groups)) {
      const cmd=m[1]!, v=numbers(m[2]!);
      if (cmd==="Z" && !v.length) { p.op("h"); at=first; continue; }
      const size = cmd==="C" ? 6 : cmd==="A" ? 7 : 2;
      if (cmd==="Z" || !v.length || v.length%size) throw new Error("Invalid SVG path command "+cmd+".");
      for (let i=0; i<v.length; i+=size) {
        const end:Vec = [v[i+size-2]!,v[i+size-1]!];
        if (cmd==="A") arc(p,at,end,v[i]!,v[i+1]!,v[i+2]!,v[i+3]!,v[i+4]!);
        else if (cmd==="C") p.op("c",...v.slice(i,i+6));
        else if (cmd==="M" && !i) { p.op("m",...end); first=end; }
        else p.op("l",...end);
        at=end;
      }
    }
  } else throw new Error("Unsupported SVG geometry: "+tag);
  return p;
}
