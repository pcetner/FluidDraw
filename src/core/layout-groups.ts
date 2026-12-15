import type { Document, DrawingNote, End, Rect, Vec } from "./model";
import { add, distance, grow, inRect, nearestOnSegment, partBounds, rectOf, rectsOverlap } from "./geometry";
import { noteBounds } from "./notes";

export const endpointId = (e: End) => "part" in e ? e.part : "junction" in e ? e.junction : undefined;
export const shiftBox = (b: Rect, [x,y]: Vec): Rect => ({x0:b.x0+x,x1:b.x1+x,y0:b.y0+y,y1:b.y1+y});
export const corners = (r: Rect): Vec[] => [[r.x0,r.y0],[r.x1,r.y0],[r.x1,r.y1],[r.x0,r.y1]];

function segmentDistance(a: Vec,b: Vec,c: Vec,d: Vec) {
  const side = (p: Vec,q: Vec,r: Vec) => (q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
  if (rectsOverlap(rectOf([a,b]),rectOf([c,d])) && side(a,b,c)*side(a,b,d)<=0 && side(c,d,a)*side(c,d,b)<=0) return 0;
  return Math.min(distance(a,nearestOnSegment(a,c,d)),distance(b,nearestOnSegment(b,c,d)),
    distance(c,nearestOnSegment(c,a,b)),distance(d,nearestOnSegment(d,a,b)));
}

const ink = (n: DrawingNote) => n.noOutline ? 0 : n.weight/2;
const end = (n: DrawingNote) => add(n.at,[n.width,n.height]);
const ellipsePoint = (n: DrawingNote,[x,y]: Vec, pad = 0): Vec =>
  [(x-n.at[0]-n.width/2)/(n.width/2+pad),(y-n.at[1]-n.height/2)/(n.height/2+pad)];

export function noteTouchesBox(n: DrawingNote, box: Rect) {
  const reach = ink(n);
  if (!rectsOverlap(grow(noteBounds(n),reach),box)) return false;
  if (n.kind === "ellipse") {
    const x = n.at[0]+n.width/2, y = n.at[1]+n.height/2;
    const p = ellipsePoint(n,[Math.max(box.x0,Math.min(box.x1,x)),Math.max(box.y0,Math.min(box.y1,y))],reach);
    return Math.hypot(...p)<=1;
  }
  if (n.kind !== "line" || inRect(n.at,box) || inRect(end(n),box)) return true;
  const points = corners(box);
  return points.some((p,i) => segmentDistance(n.at,end(n),p,points[(i+1)%4]!)<=reach);
}

// The clear interior of an outline frame contains equipment. A separate
// note inside that frame can still be free, including a note over a name.
function insideOutline(frame: DrawingNote,points: Vec[],pad: number) {
  if (frame.fill!=="none" || frame.kind!=="rectangle" && frame.kind!=="ellipse") return false;
  const margin = ink(frame)+pad;
  if (2*margin>=Math.min(frame.width,frame.height)) return false;
  if (frame.kind==="ellipse") return points.every(p => Math.hypot(...ellipsePoint(frame,p,-margin))<1);
  const r = grow(noteBounds(frame),-margin);
  return points.every(([x,y]) => x>r.x0 && x<r.x1 && y>r.y0 && y<r.y1);
}

export function noteCoversName(n: DrawingNote,box: Rect) {
  return noteTouchesBox(n,box) && !insideOutline(n,corners(box),0);
}

function notesTouch(a: DrawingNote,b: DrawingNote) {
  const reach = ink(a)+ink(b);
  if (!rectsOverlap(grow(noteBounds(a),reach),noteBounds(b))) return false;
  const points = (n: DrawingNote) => n.kind==="line" ? [n.at,end(n)] : corners(noteBounds(n));
  if (insideOutline(a,points(b),ink(b)) || insideOutline(b,points(a),ink(a))) return false;
  if (a.kind === "line" && b.kind === "line") return segmentDistance(a.at,end(a),b.at,end(b))<=reach;
  if (a.kind === "text" || a.kind === "rectangle") return noteTouchesBox(b,grow(noteBounds(a),ink(a)));
  if (b.kind === "text" || b.kind === "rectangle") return noteTouchesBox(a,grow(noteBounds(b),ink(b)));
  if (a.kind === "line" || b.kind === "line") {
    const [l,e] = a.kind === "line" ? [a,b] : [b,a];
    return Math.hypot(...nearestOnSegment([0,0],ellipsePoint(e,l.at,reach),ellipsePoint(e,end(l),reach)))<=1;
  }
  // The vertical gap between two axis-aligned ellipses is convex over
  // their common x interval. Its minimum includes tangential contact.
  const radius = (n: DrawingNote,x: number) => (n.height/2+ink(n))*Math.sqrt(Math.max(0,
    1-((x-n.at[0]-n.width/2)/(n.width/2+ink(n)))**2));
  const between = Math.abs((a.at[1]+a.height/2)-(b.at[1]+b.height/2));
  const gap = (x: number) => between-radius(a,x)-radius(b,x);
  let lo = Math.max(a.at[0]-ink(a),b.at[0]-ink(b)), hi = Math.min(end(a)[0]+ink(a),end(b)[0]+ink(b));
  for (let i=0;i<64;i++) {
    const left = (2*lo+hi)/3, right = (lo+2*hi)/3;
    if (gap(left)<=gap(right)) hi=right; else lo=left;
  }
  return gap((lo+hi)/2)<=1e-7;
}

const encloses = (a: Rect,b: Rect) => a.x0<b.x0 && a.x1>b.x1 && a.y0<b.y0 && a.y1>b.y1;

/** Outlines that each enclose two or more parts, such as a skid. A smaller
 * rectangle or ellipse is a detail of one part. */
export function skidFrames(doc: Document) {
  const bodies = doc.parts.map(p => partBounds(p,doc));
  return (doc.notes ?? []).filter(n => (n.kind==="rectangle" || n.kind==="ellipse") &&
    bodies.filter(b => encloses(noteBounds(n),b)).length>1);
}

/** Whether a box is inside a frame, outside it, or on its edge. */
export const sideOfFrame = (n: DrawingNote,box: Rect) =>
  encloses(noteBounds(n),box) ? "inside" : rectsOverlap(noteBounds(n),box) ? "edge" : "outside";

export class LayoutGroups {
  private readonly parent = new Map<string,string>();
  readonly members = new Map<string,string[]>();
  readonly owned = new Set<string>();

  root(id: string): string {
    const path = [];
    while (this.parent.has(id)) { path.push(id); id = this.parent.get(id)!; }
    for (const member of path) this.parent.set(member,id);
    return id;
  }

  /** With `looseFrames`, a skid outline does not hold its contents together. */
  constructor(doc: Document,looseFrames = false) {
    const join = (a: string,b: string) => {
      const first = this.root(a), second = this.root(b);
      if (first!==second) this.parent.set(second,first);
    };
    const bodies = doc.parts.map(p => partBounds(p,doc));
    for (const [i,a] of bodies.entries()) for (let j=0;j<i;j++) {
      const b = bodies[j]!;
      if (rectsOverlap(a,b) && (a.x0===b.x1 || a.x1===b.x0 || a.y0===b.y1 || a.y1===b.y0))
        join(doc.parts[j]!.id,doc.parts[i]!.id);
    }
    const frames = new Set(looseFrames ? skidFrames(doc) : []);
    const notes = (doc.notes ?? []).filter(n => !frames.has(n));
    for (const [i,n] of notes.entries()) {
      for (const [j,b] of bodies.entries()) if (noteTouchesBox(n,b)) join(doc.parts[j]!.id,n.id);
      for (let j=0;j<i;j++) if (notesTouch(n,notes[j]!)) join(notes[j]!.id,n.id);
    }
    const parts = new Set(doc.parts.map(p => this.root(p.id)));
    for (const n of notes) if (parts.has(this.root(n.id))) {
      this.owned.add(n.id);
      if (n.kind === "rectangle" || n.kind === "ellipse") {
        for (const j of doc.junctions) if (noteTouchesBox(n,rectOf([j.at]))) join(n.id,j.id);
      }
    }
    for (const {id} of [...doc.parts,...doc.junctions,...doc.notes ?? []]) {
      const root = this.root(id);
      if (!this.members.has(root)) this.members.set(root,[]);
      this.members.get(root)!.push(id);
    }
  }
}

const cache = new WeakMap<Document,LayoutGroups>();
export function layoutGroups(doc: Document) {
  let groups = cache.get(doc);
  if (!groups) { groups = new LayoutGroups(doc); cache.set(doc,groups); }
  return groups;
}
