import { animationFactor } from "./options";
// A smooth move of the view, so that the person sees where the drawing goes.

import type { App } from "./app";
import type { View } from "./view";
import type { Size } from "./layout";
import { toPage } from "./view";
import type { Document, Rect, Section, Vec } from "../core/model";
import { distance, partBounds, rectsOverlap, same, simplify, sub } from "../core/geometry";
import { drawnLine } from "../core/crossings";
import { pipeMotion } from "../core/pipe-motion";
import { lineRoute } from "../core/route";
import { pointList } from "../core/symbol-svg";
import { sectionLayout, sectionSource, visibleFootprint } from "../core/section";
import { focusSource } from "../core/section-focus";
import type { Page } from "./actions";
import type { Layers } from "./render";
import { svg } from "./symbol";

interface Move { frame: number; now: View; readonly to: View }
const moves = new WeakMap<App, Move>();
const endSections = new WeakMap<App,() => void>();

/** The view at the end of the move that runs now, or the present view. */
export function restingView(app: App): View {
  const move = moves.get(app);
  return move && app.view === move.now ? move.to : app.view;
}

/** Move from the present view to `to`. A long way zooms out in the middle of the move, so that the
 *  places between the two stay recognizable. The wheel, a drag or another move ends this move. */
export function glide(app: App, to: View, size: Size): void {
  endSections.get(app)?.();
  cancelAnimationFrame(moves.get(app)?.frame ?? 0);
  moves.delete(app);
  const from = app.view, middle = [size.w / 2, size.h / 2] as const;
  const a = toPage(from, middle), b = toPage(to, middle);
  const way = Math.hypot((b[0] - a[0]) * from.scale, (b[1] - a[1]) * from.scale);
  const factor = animationFactor();
  if (way < 1 && Math.abs(from.scale - to.scale) < 1e-6 || factor === 0) {
    app.view = to; app.invalidate(); return;
  }
  const screens = way / Math.hypot(size.w, size.h), out = Math.min(1.5, Math.max(0, screens - 0.5));
  const time = factor * Math.min(900, 350 + 350 * screens);
  let start: number | undefined;
  const move: Move = { frame: 0, now: from, to };
  const step = (now: number): void => {
    if (app.view !== move.now) return;
    start ??= now;
    const t = animationFactor() === 0 ? 1 : Math.min(1, (now - start) / time), s = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    const scale = from.scale * (to.scale / from.scale) ** s / (1 + out * Math.sin(Math.PI * s));
    move.now = t === 1 ? to : { scale, x: middle[0] - (a[0] + (b[0] - a[0]) * s) * scale, y: middle[1] - (a[1] + (b[1] - a[1]) * s) * scale };
    app.view = move.now;
    app.invalidate();
    if (t < 1) move.frame = requestAnimationFrame(step);
  };
  moves.set(app, move);
  move.frame = requestAnimationFrame(step);
}

/** The view after sub-schematics open or collapse. The zoom stays the same, and so does the place of the one
 *  that changed, if it and its button then fit in the free part of the window. When it is off the screen, or when several change, the item nearest to the middle stays. */
function steadyView(view: View, before: Document, after: Document, sections: readonly Section[], page: Page): View {
  const was = (sectionSource(before) ?? before).sections ?? [];
  const changed = sections.filter(s => was.some(old => old.id === s.id && old.collapsed !== s.collapsed)).map(s => s.id);
  const boxes = (doc: Document) => {
    const out = new Map<string,Rect>(doc.parts.map(p => [p.id,partBounds(p,doc)]));
    const layouts = sectionLayout(sectionSource(doc) ?? doc).sections;
    for (const id of changed) { const info = layouts.get(id); if (info && !info.section.collapsed) out.set(id,visibleFootprint(doc,info)); }
    return out;
  };
  const old = boxes(before), next = boxes(after), size = page.size(), room = page.room(true);
  const [x0,y0] = toPage(view,[room.left,room.top]), [x1,y1] = toPage(view,[size.w-room.right,size.h-room.bottom]);
  const middle = [(x0+x1)/2,(y0+y1)/2] as const;
  const away = (r: Rect) => Math.hypot(Math.max(r.x0-middle[0],middle[0]-r.x1,0),Math.max(r.y0-middle[1],middle[1]-r.y1,0));
  let anchor: string | undefined;
  const only = changed.length === 1 ? old.get(changed[0]!) : undefined;
  if (only && next.has(changed[0]!) && rectsOverlap(only,{x0,y0,x1,y1})) anchor = changed[0];
  else for (const [id,r] of old) if (next.has(id) && (!anchor || away(r) < away(old.get(anchor)!))) anchor = id;
  if (!anchor) return view;
  const a = old.get(anchor)!, b = next.get(anchor)!;
  const x = view.x+(a.x0+a.x1-b.x0-b.x1)/2*view.scale, y = view.y+(a.y0+a.y1-b.y0-b.y1)/2*view.scale;
  if (anchor !== changed[0] || changed.length > 1) return {...view,x,y};
  // The button is above the top right corner. When there is no room for all of the box, that corner stays in view.
  const button = 30, right = size.w-room.right-b.x1*view.scale, top = room.top+button-b.y0*view.scale;
  return {...view,x:Math.min(Math.max(x,room.left-b.x0*view.scale),right),y:Math.max(Math.min(y,size.h-room.bottom-b.y1*view.scale),top)};
}

interface Item { node: SVGElement; at: Vec; size?: Vec }
/** The rectangle of a sub-schematic: its collapsed box, or its open outline. */
interface Frame { item: string; rect: SVGElement; at: Rect; own: Vec }
interface Pipe { nodes: SVGElement[]; route: readonly Vec[]; drawn: readonly Vec[] }

/** Save positions before render reuses the nodes. Reading the model and
 * attributes avoids forcing the browser to measure the whole drawing. */
function snapshot(layers: Layers, doc: Document) {
  const items = new Map<string,Item>(), frames = new Map<string,Frame>(), loose: SVGElement[] = [];
  const source = sectionSource(doc) ?? doc, sections = source.sections ?? [];
  const parts = new Map(doc.parts.map(p => [p.id,p])), notes = new Map(doc.notes?.map(n => [n.id,n]));
  const lines = new Map(doc.lines.map(l => [l.id,l])), pipes = new Map<string,Pipe>();
  let pipe: Pipe | undefined;
  const number = (node: Element, name: string) => Number(node.getAttribute(name));
  function frame(id: string, item: string, node: Element, origin: Vec) {
    const rect = node.querySelector<SVGElement>("rect");
    if (!rect) return;
    const x = number(rect,"x")+origin[0], y = number(rect,"y")+origin[1];
    frames.set(id,{item,rect,own:origin,at:{x0:x,y0:y,x1:x+number(rect,"width"),y1:y+number(rect,"height")}});
  }
  for (const layer of [layers.parts,layers.marks,layers.lines]) for (const el of layer.children) {
    const node = el as SVGElement, data = node.dataset;
    const add = (key: string, at: Vec) => items.set(key,{node,at});
    if (data.partId) {
      const p = parts.get(data.partId);
      if (!p) continue;
      add(p.id,p.at);
      if (data.sectionBox) frame(p.id,p.id,node,p.at);
    } else if (data.noteId) {
      const n = notes.get(data.noteId);
      if (!n) continue;
      items.set(n.id,{node,at:n.at,...(n.kind === "rectangle" && {size:[n.width,n.height] as Vec})});
      const section = sections.find(s => s.outline === n.id);
      if (section && !section.collapsed) frame(section.id,n.id,node,[0,0]);
    } else if (data.junctionId) add(data.junctionId,[number(node,"cx"),number(node,"cy")]);
    else if (data.labelId) add("label:"+data.labelId,[number(node,"x"),number(node,"y")]);
    else if (data.markId) {
      const at = data.markAt!.split(" ").map(Number);
      add(data.markId,[at[0]!,at[1]!]);
    } else if (data.sectionOutline) {
      const key = "outline:"+data.sectionOutline;
      frame(data.sectionOutline,key,node,[0,0]);
      const r = frames.get(data.sectionOutline)?.at;
      if (r) items.set(key,{node,at:[r.x0,r.y0],size:[r.x1-r.x0,r.y1-r.y0]});
    } else if (layer !== layers.lines) loose.push(node);
    else if (data.lineId) {
      const line = lines.get(data.lineId);
      pipe = line && {nodes:[node],route:simplify(lineRoute(doc,line)),drawn:drawnLine(doc,line).points};
      if (line) pipes.set(line.id,pipe!);
    } else pipe?.nodes.push(node);
  }
  return {items,frames,pipes,loose};
}

const path = (points: readonly Vec[]) => `path("M${points.map(p => p.map(v => Math.round(v*100)/100).join(" ")).join("L")}")`;
const middle = (r: Rect): Vec => [(r.x0+r.x1)/2,(r.y0+r.y1)/2];
/** The old content goes before the new content comes, so the two are never on top of each other. */
const GONE = 0.35, COMES = 0.6, LAST = 0.95;

/** An animated translate or opacity gives an item its own layer in the browser, and more than 100 layers make each
 * frame slow. So items that move by the same distance share one group. The arrows on a pipe that changes its shape
 * use variables in place of the properties. style.css has these classes. */
const layerless = {translate:["gliding-move","--glide-x","--glide-y"],opacity:["gliding-fade","--glide-o"]} as const;

/** Draw the destination once. The browser animates the sheet and its items
 * together. Cancelling exposes the final geometry immediately for hit tests. */
export function installSectionGlide(app: App,layers: Layers,sheet: HTMLElement,page: Page) {
  let pending: (() => void) | undefined;
  let animations: Animation[] = [], extra: SVGGElement[] = [];
  const gliding = new Set<Element>();
  let drawing: Document | undefined;
  function stop() {
    if (!drawing) return;
    pending = undefined;
    for (const a of animations) a.cancel();
    animations = [];
    for (const node of gliding) node.classList.remove("gliding-away");
    gliding.clear();
    sheet.classList.remove("gliding");
    for (const group of extra) group.remove();
    extra = [];
    drawing = undefined;
  }
  endSections.set(app,stop);
  for (const event of ["pointerdown","wheel","keydown"]) window.addEventListener(event,stop,{capture:true,passive:true});
  app.sectionsChanged = before => {
    stop();
    if (app.focus || focusSource(before)) return;
    const resting = restingView(app);
    cancelAnimationFrame(moves.get(app)?.frame ?? 0);
    moves.delete(app);
    const from = app.view, after = app.canvasDoc;
    const to = steadyView(resting,before,after,app.doc.sections ?? [],page);
    app.view = to;
    const duration = 350*animationFactor();
    if (!duration) return;
    const old = snapshot(layers,before);
    drawing = app.doc;
    pending = () => {
      const next = snapshot(layers,after);
      const group = (before: Element | null) => {
        const g = svg("g",{"pointer-events":"none"});
        layers.world.insertBefore(g,before);
        extra.push(g);
        return g;
      };
      // Outlines go below the pipes, moving pipes below the parts, and old items above all.
      const under = group(layers.lines), middleGroup = group(layers.parts), moved = group(layers.marks), over = group(null);
      sheet.classList.add("gliding");
      const current = extra;
      function play(node: Element,...frames: Keyframe[]) {
        const animation = node.animate(frames,{duration,easing:"ease-in-out"});
        animations.push(animation);
        return animation;
      }
      /** The same for a copy in the group of the pipes, without a layer of its own. */
      function playFlat(node: Element,...frames: Keyframe[]) {
        play(node,...frames.map(frame => {
          const out: Keyframe = {};
          for (const [key,value] of Object.entries(frame)) {
            const own = layerless[key as keyof typeof layerless];
            if (!own) { out[key] = value; continue; }
            const [name,...variables] = own, values = String(value).split(" ");
            node.classList.add(name);
            variables.forEach((v,i) => { out[v] = values[i]!; });
          }
          return out;
        }));
      }
      const hide = (node: Element) => { node.classList.add("gliding-away"); gliding.add(node); };
      /** Items that move together: one group for each place in the stack and each move. */
      const bundles = new Map<string,SVGGElement>();
      function bundle(parent: SVGGElement, key: string, start: (group: SVGGElement) => void) {
        const name = extra.indexOf(parent)+" "+key;
        let found = bundles.get(name);
        if (!found) {
          bundles.set(name,found = svg("g",{}));
          parent.append(found);
          start(found);
        }
        return found;
      }
      /** A picture of an item for a group. The item itself stays hidden until the move ends. */
      function copy(node: SVGElement) {
        const twin = node.cloneNode(true) as SVGElement;
        for (const name of Object.keys(twin.dataset)) delete twin.dataset[name];
        hide(node);
        return twin;
      }
      const shift = (parent: SVGGElement, node: SVGElement, way: Vec) =>
        bundle(parent,"by "+way.join(" "),g => play(g,{translate:px(way)},{translate:"0px 0px"})).append(copy(node));
      const comes = (node: Element, offset = COMES) => play(node,{opacity:0},{opacity:0,offset},{opacity:1});
      const fades = (node: Element, offset = GONE) => play(node,{opacity:1},{opacity:0,offset},{opacity:0});
      const changed = [...new Set([...old.frames.keys(),...next.frames.keys()])].filter(id => old.frames.has(id) && next.frames.has(id)
        && old.frames.get(id)!.item !== next.frames.get(id)!.item);
      const px = (v: Vec) => v[0]+"px "+v[1]+"px";
      const apart = (a: Rect,b: Rect) => sub(middle(a),middle(b));
      // The items in a sub-schematic keep their place in its rectangle, so they spread out and come together with it.
      const opened = changed.map(id => ({small:old.frames.get(id)!.at,large:next.frames.get(id)!.at,opens:!after.parts.some(p => p.id === id)}))
        .map(f => f.opens ? f : {small:f.large,large:f.small,opens:false});
      const around = (points: readonly Vec[], opens: boolean) => opened.filter(f => f.opens === opens && points.every(p =>
        p[0] >= f.large.x0 && p[0] <= f.large.x1 && p[1] >= f.large.y0 && p[1] <= f.large.y1))
        .sort((a,b) => (a.large.x1-a.large.x0)-(b.large.x1-b.large.x0))[0];
      const ratio = ({small,large}: {small: Rect; large: Rect}): Vec => [(small.x1-small.x0)/(large.x1-large.x0),(small.y1-small.y0)/(large.y1-large.y0)];
      function spread(node: SVGElement, points: readonly Vec[], opens: boolean, pipe = false) {
        const frame = around(points,opens);
        const g = bundle(over,(opens ? "in " : "out ")+(frame ? opened.indexOf(frame) : ""),g => {
          g.dataset.glide = opens ? "in" : "out";
          if (opens) comes(g); else fades(g);
          if (!frame) return;
          const {small,large} = frame, k = ratio(frame);
          const packed: Keyframe = {translate:px([small.x0-k[0]*large.x0,small.y0-k[1]*large.y0]),scale:k.join(" ")};
          const free: Keyframe = {translate:"0px 0px",scale:"1 1"};
          play(g,...opens ? [packed,free] : [free,packed]);
        });
        // The pipes go below the parts.
        g.insertBefore(opens ? copy(node) : node,pipe ? g.firstChild : null);
      }
      const framed = new Set<string>();
      for (const id of changed) {
        const a = old.frames.get(id)!, b = next.frames.get(id)!, box = after.parts.some(p => p.id === id) ? b : a;
        framed.add(a.item); framed.add(b.item);
        const was = old.items.get(a.item)!.node, now = next.items.get(b.item)!.node;
        // One rectangle goes from the old size to the new size.
        const size = (r: Rect,own: Vec): Keyframe => ({x:r.x0-own[0]+"px",y:r.y0-own[1]+"px",width:r.x1-r.x0+"px",height:r.y1-r.y0+"px"});
        const outline = box === a ? b : a;
        play(outline.rect,size(a.at,outline.own),size(b.at,outline.own));
        if (box === a) {
          over.append(was);
          hide(a.rect);
          for (const el of now.children) if (el !== b.rect) comes(el);
        } else {
          under.append(was);
          hide(b.rect);
          for (const el of was.children) if (el !== a.rect) fades(el);
        }
        // The names and the arrows of the box keep their size.
        const words = box === a ? was : now;
        for (const el of words.querySelectorAll("text,polygon"))
          if (box === a) fades(el); else comes(el);
        if (box === a) play(was,{translate:"0px 0px"},{translate:px(apart(b.at,a.at))});
        else play(now,{translate:px(apart(a.at,b.at))},{translate:"0px 0px"});
      }
      for (const [key,item] of next.items) {
        if (framed.has(key)) continue;
        const was = old.items.get(key);
        if (!was) { spread(item.node,[item.at],true); continue; }
        const sx = was.size && item.size ? was.size[0]/item.size[0] : 1;
        const sy = was.size && item.size ? was.size[1]/item.size[1] : 1;
        const x = was.at[0]-sx*item.at[0], y = was.at[1]-sy*item.at[1];
        if (sx !== 1 || sy !== 1) play(item.node,{translate:px([x,y]),scale:sx+" "+sy},{translate:"0px 0px",scale:"1 1"});
        else if (x || y) shift(item.node.parentNode === layers.marks ? over : item.node.parentNode === layers.lines ? under : moved,item.node,[x,y]);
      }
      for (const [key,item] of old.items) if (!next.items.has(key) && !framed.has(key)) spread(item.node,[item.at],false);
      for (const node of next.loose) comes(node,LAST);
      for (const [id,pipe] of next.pipes) {
        const was = old.pipes.get(id);
        if (was) movePipe(was,pipe); else for (const node of pipe.nodes) spread(node,pipe.route,true,true);
      }
      for (const [id,pipe] of old.pipes) if (!next.pipes.has(id)) for (const node of pipe.nodes) spread(node,pipe.route,false,true);

      function movePipe(was: Pipe, now: Pipe) {
        const way = sub(was.drawn[0]!,now.drawn[0]!);
        if (was.drawn.length === now.drawn.length && was.drawn.every((p,i) => same(sub(p,now.drawn[i]!),way))) {
          if (way[0] || way[1]) for (const node of now.nodes) shift(middleGroup,node,way);
          return;
        }
        const {from: a,to: b} = pipeMotion(was.route,was.drawn,now.route,now.drawn);
        const arrows = (pipe: Pipe) => pipe.nodes.filter(n => n.localName === "polygon").map(node => ({node,
          at:node.getAttribute("points")!.trim().split(/\s+/).map(p => p.split(",").map(Number) as [number,number])}));
        const first = arrows(was), last = arrows(now).map(a => ({...a,copy:a.node.cloneNode() as SVGElement}));
        for (const node of now.nodes) {
          if (node.localName !== "polyline") { hide(node); continue; }
          const points = node.getAttribute("points")!, back = points !== pointList(now.drawn);
          const copy = svg("path",{});
          for (const {name,value} of node.attributes) if (name !== "points" && name !== "data-line-id") copy.setAttribute(name,value);
          const start = path(back ? [...a].reverse() : a), end = path(back ? [...b].reverse() : b);
          copy.setAttribute("d",end.slice(6,-2));
          hide(node);
          middleGroup.append(copy);
          play(copy,{d:start} as Keyframe,{d:end} as Keyframe);
        }
        // Each arrow moves with the pipe if the pipe has the same arrows at the two routes.
        const alike = first.length === last.length && first.every((a,i) => a.at.every((p,k) =>
          distance(sub(p,a.at[0]!),sub(last[i]!.at[k]!,last[i]!.at[0]!)) < 0.1));
        for (const [i,{copy,at}] of last.entries()) {
          middleGroup.append(copy);
          if (alike) playFlat(copy,{translate:px(sub(first[i]!.at[0]!,at[0]!))},{translate:"0px 0px"});
          else playFlat(copy,{opacity:0},{opacity:0,offset:LAST},{opacity:1});
        }
        if (!alike) for (const {node} of first) { middleGroup.append(node); playFlat(node,{opacity:1},{opacity:0,offset:1-LAST},{opacity:0}); }
      }
      const s = from.scale/to.scale;
      const camera = play(sheet,{transform:`translate(${from.x-to.x*s}px,${from.y-to.y*s}px) scale(${s})`},
        {transform:"translate(0px,0px) scale(1)"});
      camera.onfinish = () => { if (extra === current) stop(); };
    };
  };
  app.draw(() => {
    if (!drawing) return;
    if (app.focus || drawing !== app.doc || !animationFactor()) { stop(); return; }
    pending?.();
    pending = undefined;
  });
}
