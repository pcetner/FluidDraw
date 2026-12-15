import { keyText } from "./options";
import { add, distance, grow, inRect, rectOf, rotate, same, sub } from "../core/geometry";
import { positionPaths } from "../core/names";
import { equalData } from "../core/json";
import type { OwnType, Port, Rect, Shape, Vec } from "../core/model";
import { box, circle, isDrawn, line, outline, polygon, text } from "../core/shapes";
import { History } from "./history";
import { border, insertVertex, middles, moveVertex, nearShape, portCopyPlace, portSides, removeVertex, snap, throughArc, transformShape, vertices } from "./symbol-geometry-actions";
import { addPortAt, nextPortName, patchShape } from "./symbol-type-actions";
import type { Draft } from "./symbol-type-actions";
import type { Tool } from "./symbol-key-actions";

export interface Picked { shapes: number[]; ports: number[]; point?: number }
const empty = (): Picked => ({ shapes: [], ports: [] });
export const oneShape = (i: number): Picked => ({ shapes: [i], ports: [] });
export const onePort = (i: number): Picked => ({ shapes: [], ports: [i] });
const union = (a: number[], b: number[]) => [...new Set([...a, ...b])];
type Gesture = { kind: "draw" | "box" | "move" | "point"; start: Vec; raw: Vec; picked: Picked; threshold: number; moved: boolean; inserted?: OwnType };
type Clip = { shapes: Shape[]; ports: Port[]; source: Pick<OwnType,"paths" | "positions" | "group"> };
export interface SymbolClipboard { content: Clip | null }

function pastedShape(s: Shape, t: OwnType, map: (p: Vec) => Vec, reflect: boolean): Shape {
  const next = transformShape(s,map,1,reflect);
  const positions = new Set(t.positions?.map(p=>p.id));
  if (s.in) {
    const shown = s.in.filter(id=>positions.has(id));
    if (positions.size && (shown.length || !s.in.length)) Object.assign(next,{in:shown});
    else Reflect.deleteProperty(next,"in");
  }
  if ("fillIn" in s && s.fillIn) Object.assign(next,{fillIn:Object.fromEntries(Object.entries(s.fillIn).filter(([id])=>positions.has(id)))});
  return next;
}

function toolShape(tool: Tool, pts: readonly Vec[], cursor?: Vec): Shape | null {
  const points = cursor && (!pts.length || !same(pts.at(-1)!, cursor)) ? [...pts, cursor] : pts;
  const [a, b, c] = points;
  if (!a) return null;
  if (tool === "text") return text(a, "Text", 6);
  if (!b) return null;
  switch (tool) {
    case "arc": return c ? throughArc(a, b, c) : line(a, b);
    case "circle": return distance(a,b) > 0 ? circle(a, distance(a,b), "none") : null;
    case "rectangle": return a[0] === b[0] || a[1] === b[1] ? null : box(a[0], a[1], b[0], b[1], "none");
    case "polygon": return points.length >= 3 ? polygon("none", ...points) : line(...points);
    case "line": return line(...points);
    default: return null;
  }
}

export class SymbolTools {
  readonly history: History<OwnType>;
  private readonly originalNames = new WeakMap<Port,string>();
  tool: Tool = "select";
  repeatTool = false;
  position?: string;
  picked = empty();
  points: Vec[] = [];
  cursor: Vec | null = null;
  preview: OwnType | null = null;
  marquee: Rect | null = null;
  private gesture: Gesture | null = null;

  constructor(readonly draft: Draft, private readonly clipboard: SymbolClipboard = {content:null}) {
    this.history = new History(draft.initial);
    if (draft.mode === "own") for (const p of draft.initial.ports) this.originalNames.set(p,p.name);
    this.position = draft.initial.positions?.[0]?.id;
  }
  get type() { return this.history.present; }
  get shown() { return this.preview ?? this.type; }
  get locked() { return this.draft.mode === "symbol"; }
  get portToolProblem() {
    if (this.locked) return "Ports are locked for this built-in type.";
    if (!portSides(this.type.bounds).length) return "Resize the body so an edge meets the 10-unit port grid.";
    return "";
  }
  get renamedPorts() {
    if (this.draft.mode !== "own") return {};
    const names = new Map(this.type.ports.map(p=>[this.originalNames.get(p),p.name]));
    return Object.fromEntries(this.draft.initial.ports.filter(p=>names.get(p.name)!==p.name)
      .map(p=>[p.name,names.get(p.name) ?? null]));
  }
  get dirty() { return !equalData(this.type, this.draft.initial) || Object.keys(this.renamedPorts).length > 0; }
  get count() { return this.picked.shapes.length + this.picked.ports.length; }
  get canPaste() { return !!this.clipboard.content && (!!this.clipboard.content.shapes.length || !this.locked && !!this.clipboard.content.ports.length); }
  get selectedShape() { return this.count === 1 ? this.picked.shapes[0] : undefined; }
  get selectedPort() { return this.count === 1 ? this.picked.ports[0] : undefined; }
  get construction() {
    const drag = this.dragStart();
    return this.tool === "select" ? null : toolShape(this.tool,drag ? [drag] : this.points,this.cursor ?? undefined);
  }
  /** Saving also finishes a line or polygon with enough vertices. The hover point is only a preview. */
  get forSave(): OwnType {
    const t = this.shown;
    if (this.tool === "line" && this.points.length >= 2 || this.tool === "polygon" && this.points.length >= 3)
      return {...t,shapes:[...t.shapes,toolShape(this.tool,this.points)!]};
    return t;
  }
  private dragStart(): Vec | undefined {
    const g = this.gesture;
    if (g?.kind === "draw" && g.moved && !this.points.length && this.cursor && !same(g.start,this.cursor)
      && (this.tool === "circle" || this.tool === "rectangle")) return g.start;
    return undefined;
  }

  hint(): string {
    switch (this.tool) {
      case "select": return this.count ? "Drag a handle to move a point, or drag the selection to move it." : "Click a shape or drag a box to select.";
      case "port": return "Click a free grid point on the border to place a port.";
      case "text": return "Click to place text, then type the label in the panel.";
      case "rectangle": return this.points.length ? "Click the opposite corner." : "Drag a rectangle or click its first corner.";
      case "circle": return this.points.length ? "Click the edge of the circle." : "Drag from the center or click the center first.";
      case "arc": return ["Click the start of the arc.", "Click the end of the arc.", "Click a point on the curve, away from the straight line."][this.points.length]!;
      default: {
        const key = keyText("symbol-finish");
        return this.points.length ? "Click the next point or click the first point to close."+(key ? " Press "+key+" to finish." : "") : "Click the first point.";
      }
    }
  }

  change(t: OwnType, replace = false) {
    // Moving or renaming a port preserves its slot. Adding and deleting ports
    // preserve the objects of the survivors. Undo restores those same objects.
    if (this.draft.mode === "own" && t.ports !== this.type.ports && t.ports.length === this.type.ports.length) {
      t.ports.forEach((p,i)=>{
        const original = this.originalNames.get(this.type.ports[i]!);
        if (original !== undefined) this.originalNames.set(p,original);
      });
    }
    if (replace) this.history.replace(t);
    else if (!equalData(this.type, t)) this.history.push(t);
    this.preview = null;
    if (!t.positions?.some(p => p.id === this.position)) this.position = t.positions?.[0]?.id;
  }
  clearGesture() {
    if (this.gesture?.inserted && this.preview) this.picked = {...this.picked,point:undefined};
    this.gesture = null; this.preview = null; this.marquee = null;
  }
  choose(tool: Tool, repeat = false) {
    if (tool === "port" && this.portToolProblem) return;
    this.clearGesture();
    this.tool = tool;
    this.repeatTool = repeat || tool === "port";
    this.points = [];
  }
  escape(): boolean {
    if (this.tool !== "select" || this.gesture) { this.choose("select"); return true; }
    if (this.count) { this.picked = empty(); return true; }
    return false;
  }
  undo(redo = false) {
    this.choose("select");
    if (redo ? this.history.redo() : this.history.undo()) {
      this.picked = empty();
      if (!this.type.positions?.some(p => p.id === this.position)) this.position = this.type.positions?.[0]?.id;
    }
  }
  showPosition(id: string) {
    this.choose("select");
    this.position = id;
    this.picked = { ...this.picked, shapes: this.picked.shapes.filter(i => isDrawn(this.type.shapes[i]!, this.type, id)), point: undefined };
  }
  private added(s: Shape) {
    this.picked = oneShape(this.type.shapes.length);
    this.change({ ...this.type, shapes: [...this.type.shapes, s] });
    this.points = [];
    if (!this.repeatTool) this.choose("select");
  }
  finish(closed = false) {
    if (this.tool !== "line" && this.tool !== "polygon") return;
    if (this.points.length < (this.tool === "polygon" || closed ? 3 : 2)) return;
    this.added((closed || this.tool === "polygon") ? polygon("none", ...this.points) : line(...this.points));
  }

  down(raw: Vec, tolerance: number, shift = false, alt = false) {
    const start = snap(raw, alt);
    this.cursor = start;
    const press = (kind: Gesture["kind"], inserted?: OwnType) => {
      this.gesture = { kind, start, raw, picked: this.picked, threshold: tolerance * 0.65, moved:false, inserted };
    };
    if (this.tool !== "select") { press("draw"); return; }
    const idx = this.selectedShape;
    if (idx !== undefined && !shift) {
      const s = this.type.shapes[idx]!;
      let inserted: OwnType | undefined;
      let point = vertices(s).findIndex(p => distance(raw, p) <= tolerance);
      if (point < 0) {
        const mid = middles(s).findIndex(p => distance(raw, p) <= tolerance);
        if (mid >= 0) {
          inserted = patchShape(this.type, idx, insertVertex(s, mid));
          this.preview = inserted;
          point = mid + 1;
        }
      }
      if (point >= 0) { this.picked = { ...oneShape(idx), point }; press("point",inserted); return; }
    }
    const port = this.type.ports.findIndex(p => distance(raw, p.at) <= tolerance);
    let shape = -1;
    if (port < 0) for (let i = this.type.shapes.length-1; i >= 0; i--) {
      const s = this.type.shapes[i]!;
      if (isDrawn(s, this.type, this.position) && nearShape(s, raw, tolerance, true, this.position)) { shape = i; break; }
    }
    if (port < 0 && shape < 0) {
      if (!shift) this.picked = empty();
      press("box");
    } else {
      const hit = port >= 0 ? onePort(port) : oneShape(shape);
      if (shift) this.picked = { shapes: union(this.picked.shapes, hit.shapes), ports: union(this.picked.ports, hit.ports) };
      else if (port >= 0 ? !this.picked.ports.includes(port) : !this.picked.shapes.includes(shape)) this.picked = hit;
      else this.picked = { ...this.picked, point: undefined };
      press("move");
    }
  }
  move(raw: Vec, alt = false) {
    const at = snap(raw, alt), g = this.gesture;
    this.cursor = at;
    if (!g) return;
    g.moved = distance(g.raw,raw) >= g.threshold;
    if (!g.moved) { this.preview = g.inserted ?? null; this.marquee = null; return; }
    if (g.kind === "draw") return;
    if (g.kind === "box") this.marquee = rectOf([g.raw, raw]);
    else if (g.kind === "move") this.preview = this.moved(sub(at, g.start));
    else if (this.selectedShape !== undefined && this.picked.point !== undefined) {
      const i = this.selectedShape;
      const base = g.inserted ?? this.type;
      this.preview = patchShape(base, i, moveVertex(base.shapes[i]!, this.picked.point, at));
    }
  }
  up(raw: Vec, tolerance: number, alt = false) {
    const g = this.gesture;
    if (!g) return;
    this.move(raw, alt);
    const at = this.cursor!;
    if (g.kind === "draw") {
      if (this.tool === "port") {
        const place = border(this.type.bounds,at);
        const existing = this.type.ports.findIndex(p=>same(p.at,place.at));
        if (existing >= 0) this.picked = onePort(existing);
        else if (!this.portToolProblem) {
          this.picked = onePort(this.type.ports.length);
          this.change(addPortAt(this.type, at));
        }
      } else if (this.tool === "text") this.added(text(at, "Text", 6));
      else if ((this.tool === "line" || this.tool === "polygon") && this.points.length >= 3 && distance(this.points[0]!, raw) <= tolerance) this.finish(true);
      else if (!this.points.length || !same(this.points.at(-1)!, at)) {
        const start = this.dragStart();
        const pts = start ? [start,at] : [...this.points, at];
        const complete = this.tool === "arc" ? pts.length === 3 : (this.tool === "rectangle" || this.tool === "circle") && pts.length === 2;
        if (complete) {
          const shape = toolShape(this.tool, pts);
          if (shape) this.added(shape);
        } else this.points = pts;
      }
    } else if (this.marquee) {
      const b = grow(this.marquee, 0.001);
      this.picked = {
        shapes: union(g.picked.shapes, this.type.shapes.flatMap((s,i) => isDrawn(s,this.type,this.position) && outline(s).every(p => inRect(p,b)) ? [i] : [])),
        ports: union(g.picked.ports, this.type.ports.flatMap((p,i) => inRect(p.at,b) ? [i] : [])),
      };
    } else if (this.preview) this.change(this.preview);
    this.clearGesture();
  }
  private mapped(map: (p: Vec) => Vec, reflect = false, mapPort = map): OwnType {
    const t = this.type;
    return { ...t, shapes: t.shapes.map((s,i) => this.picked.shapes.includes(i) ? transformShape(s,map,1,reflect) : s),
      ports: this.locked ? t.ports : t.ports.map((p,i) => this.picked.ports.includes(i) ? { ...p, ...border(t.bounds, mapPort(p.at)) } : p) };
  }
  private moved(delta: Vec) { return this.mapped(p => add(p,delta)); }
  nudge(delta: Vec) {
    const i = this.selectedShape, j = this.picked.point;
    if (i !== undefined && j !== undefined) {
      const s = this.type.shapes[i]!;
      this.change(patchShape(this.type,i,moveVertex(s,j,add(vertices(s)[j]!,delta))));
    } else {
      const step: Vec = [Math.sign(delta[0])*10,Math.sign(delta[1])*10];
      this.change(this.mapped(p=>add(p,delta),false,p=>add(p,step)));
    }
  }
  transform(action: "horizontal" | "vertical" | "turn") {
    const pts = this.picked.shapes.flatMap(i => outline(this.type.shapes[i]!));
    if (!this.locked) pts.push(...this.picked.ports.map(i => this.type.ports[i]!.at));
    if (!pts.length) return;
    const b = this.picked.shapes.length ? rectOf(pts) : this.type.bounds;
    const c: Vec = [(b.x0+b.x1)/2, (b.y0+b.y1)/2];
    this.change(this.mapped(p => {
      const v = sub(p,c);
      return add(c, action === "turn" ? rotate(v,90) : action === "horizontal" ? [-v[0],v[1]] : [v[0],-v[1]]);
    }, action !== "turn"));
  }
  order(front: boolean) {
    const t = this.type, list = t.shapes.filter((_,i) => this.picked.shapes.includes(i));
    const rest = t.shapes.filter((_,i) => !this.picked.shapes.includes(i));
    this.change({ ...t, shapes: front ? [...rest,...list] : [...list,...rest] });
    this.picked = { ...this.picked, shapes: list.map((_,i) => front ? rest.length+i : i) };
  }
  remove() {
    const t = this.type, i = this.selectedShape, j = this.picked.point;
    if (i !== undefined && j !== undefined) {
      const next = removeVertex(t.shapes[i]!, j);
      if (next) { this.change(patchShape(t,i,next)); this.picked = oneShape(i); return; }
    }
    const ports = this.locked ? t.ports : t.ports.filter((_,i) => !this.picked.ports.includes(i));
    const remaining = (paths: NonNullable<OwnType["paths"]>) =>
      paths.map(path => path.filter(n => ports.some(p => p.name === n))).filter(path => path.length);
    this.change({ ...t, ports, shapes: t.shapes.filter((_,i) => !this.picked.shapes.includes(i)),
      ...(t.paths && {paths:remaining(t.paths)}),
      ...(t.positions && {positions:t.positions.map(p => p.paths ? {...p,paths:remaining(p.paths)} : p)}) });
    this.picked = empty();
  }
  private selection(): Clip {
    const t = this.type;
    const shapes = t.shapes.filter((_,i) => this.picked.shapes.includes(i));
    const ports = this.locked ? [] : t.ports.filter((_,i) => this.picked.ports.includes(i));
    return { shapes, ports, source: {paths:t.paths, positions:t.positions, group:t.group} };
  }
  copy() {
    const clip = this.selection();
    if (clip.shapes.length || clip.ports.length) this.clipboard.content = clip;
  }
  paste() {
    const clip = this.clipboard.content;
    if (!clip || !this.canPaste) return;
    this.addCopies(clip,p=>add(p,[2,2]));
  }
  private addCopies(clip: Clip, map: (p: Vec) => Vec, mirror?: "horizontal" | "vertical") {
    const t = this.type;
    const shapes = clip.shapes.map(s => pastedShape(s,t,map,!!mirror));
    const ports = [...t.ports], names = new Map<string,string>();
    const copiedPorts = this.locked ? [] : clip.ports;
    for (const p of copiedPorts) {
      const direction: Vec = [mirror === "horizontal" ? 0-p.direction[0] : p.direction[0], mirror === "vertical" ? 0-p.direction[1] : p.direction[1]];
      const place = mirror ? {at:map(p.at),direction} : portCopyPlace(t.bounds,p,ports);
      if (mirror && ports.some(q=>same(q.at,place.at))) continue;
      const name = ports.some(q=>q.name===p.name) ? nextPortName(ports) : p.name;
      names.set(p.name,name);
      ports.push({ ...p, name, ...place });
    }
    function mergePaths(before: OwnType["paths"], source: OwnType["paths"]) {
      if (!names.size || !(before || source)) return before;
      const original = before ?? (t.ports.length ? [t.ports.map(p=>p.name)] : []);
      const copied = (source ?? [copiedPorts.map(p=>p.name)])
        .map(path => path.flatMap(n => names.has(n) ? [names.get(n)!] : [])).filter(path => path.length);
      return [...original,...copied];
    }
    const paths = mergePaths(t.paths,clip.source.paths);
    const positions = t.positions?.map(p => {
      const from = clip.source.positions?.find(q => q.id === p.id);
      if (!names.size || !(p.paths || from?.paths)) return p;
      return {...p,paths:mergePaths(positionPaths(t,p) ?? t.paths,positionPaths(clip.source,from) ?? clip.source.paths)};
    });
    const occupied = copiedPorts.length - names.size;
    if (!shapes.length && !names.size) return occupied;
    this.picked = { shapes: shapes.map((_,i) => t.shapes.length+i), ports: ports.slice(t.ports.length).map((_,i) => t.ports.length+i) };
    this.change({ ...t, shapes: [...t.shapes,...shapes], ports, ...(paths && {paths}), ...(positions && {positions}) });
    return occupied;
  }
  duplicate(mirror?: "horizontal" | "vertical") {
    const b = this.type.bounds;
    const clip = this.selection();
    if (!mirror && (clip.ports.length || clip.shapes.length)) this.clipboard.content = clip;
    return this.addCopies(clip, ([x,y]) => mirror === "horizontal" ? [b.x0+b.x1-x,y]
      : mirror === "vertical" ? [x,b.y0+b.y1-y] : [x+10,y+10], mirror);
  }
}
