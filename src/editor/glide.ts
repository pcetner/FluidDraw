import { animationFactor } from "./options";
// A smooth move of the view, so that the person sees where the drawing goes.

import type { App } from "./app";
import type { View } from "./view";
import type { Size } from "./layout";
import { toPage } from "./view";
import type { Document, Rect, Vec } from "../core/model";
import { partBounds } from "../core/geometry";
import { documentBounds } from "../core/route";
import { sectionLayout, sectionSource, visibleFootprint } from "../core/section";
import type { Page } from "./actions";
import { fitView } from "./layout";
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

interface Item { node: SVGElement; at: Vec; box?: Rect; size?: Vec }

/** Save positions before render reuses the nodes. Reading the model and
 * attributes avoids forcing the browser to measure the whole drawing. */
function snapshot(layers: Layers, doc: Document) {
  const items = new Map<string,Item>(), frames = new Map<string,Rect>();
  const source = sectionSource(doc) ?? doc;
  if (source.sections?.length) for (const info of sectionLayout(source).sections.values()) {
    if (!info.section.collapsed) frames.set(info.section.id,visibleFootprint(doc,info));
  }
  const parts = new Map(doc.parts.map(p => [p.id,p])), notes = new Map(doc.notes?.map(n => [n.id,n]));
  const pipes = new Set<SVGElement>();
  for (const layer of [layers.parts,layers.marks,layers.lines]) for (const el of layer.children) {
    const node = el as SVGElement, data = node.dataset;
    const point = (x: string,y: string): Vec => [Number(node.getAttribute(x)),Number(node.getAttribute(y))];
    if (data.partId) {
      const p = parts.get(data.partId);
      if (p) items.set(p.id,{node,at:p.at,...(data.sectionBox && {box:partBounds(p,doc)})});
    } else if (data.noteId) {
      const n = notes.get(data.noteId);
      if (n) items.set(n.id,{node,at:n.at,...(n.kind === "rectangle" && {size:[n.width,n.height] as Vec})});
    } else if (data.junctionId) items.set(data.junctionId,{node,at:point("cx","cy")});
    else if (data.labelId) items.set("label:"+data.labelId,{node,at:point("x","y")});
    else if (data.sectionOutline) {
      const r = frames.get(data.sectionOutline);
      if (r) items.set("outline:"+data.sectionOutline,{node,at:[r.x0,r.y0],size:[r.x1-r.x0,r.y1-r.y0]});
    } else if (layer === layers.lines) pipes.add(node);
  }
  return {items,frames,pipes};
}

/** Draw the destination once. The browser animates the sheet and its items
 * together. Cancelling exposes the final geometry immediately for hit tests. */
export function installSectionGlide(app: App,layers: Layers,sheet: HTMLElement,page: Page) {
  let pending: (() => void) | undefined;
  let animations: Animation[] = [], fading: SVGGElement | undefined;
  let drawing: Document | undefined;
  function stop() {
    if (!drawing) return;
    pending = undefined;
    for (const a of animations) a.cancel();
    animations = [];
    fading?.remove();
    fading = undefined;
    drawing = undefined;
  }
  endSections.set(app,stop);
  for (const event of ["pointerdown","wheel","keydown"]) window.addEventListener(event,stop,{capture:true,passive:true});
  app.sectionsChanged = before => {
    stop();
    cancelAnimationFrame(moves.get(app)?.frame ?? 0);
    moves.delete(app);
    const from = app.view, after = app.canvasDoc;
    const to = fitView(documentBounds(after),page.size(),page.room(true),0);
    app.view = to;
    const duration = 350*animationFactor();
    if (!duration) return;
    const old = snapshot(layers,before);
    drawing = app.doc;
    pending = () => {
      const next = snapshot(layers,after);
      const group = fading = svg("g",{"pointer-events":"none"});
      layers.world.append(group);
      function play(node: Element,a: Keyframe,b: Keyframe) {
        const animation = node.animate([a,b],{duration,easing:"ease-in-out"});
        animations.push(animation);
        return animation;
      }
      function appear({node,box}: Item, frame: Rect | undefined, entering: boolean) {
        const small: Keyframe = {opacity:1}, large: Keyframe = {opacity:0};
        if (box && frame) {
          const transform = (r: Rect) => `translate(${(r.x0+r.x1)/2}px,${(r.y0+r.y1)/2}px) scale(${(r.x1-r.x0)/(box.x1-box.x0)},${(r.y1-r.y0)/(box.y1-box.y0)})`;
          small.transform = transform(box);
          large.transform = transform(frame);
        }
        if (!entering) group.append(node);
        play(node,entering ? large : small,entering ? small : large);
      }
      for (const [key,item] of next.items) {
        const was = old.items.get(key);
        if (!was) appear(item,old.frames.get(key),true);
        else {
          const sx = was.size && item.size ? was.size[0]/item.size[0] : 1;
          const sy = was.size && item.size ? was.size[1]/item.size[1] : 1;
          const x = was.at[0]-sx*item.at[0], y = was.at[1]-sy*item.at[1];
          if (x || y || sx !== 1 || sy !== 1)
            play(item.node,{translate:x+"px "+y+"px",scale:sx+" "+sy},{translate:"0px 0px",scale:"1 1"});
        }
      }
      for (const [key,item] of old.items) if (!next.items.has(key)) appear(item,next.frames.get(key),false);
      for (const node of old.pipes) if (!next.pipes.has(node)) {
        group.append(node);
        play(node,{opacity:1},{opacity:0});
      }
      for (const node of next.pipes) if (!old.pipes.has(node)) play(node,{opacity:0},{opacity:1});
      const s = from.scale/to.scale;
      const camera = play(sheet,{transform:`translate(${from.x-to.x*s}px,${from.y-to.y*s}px) scale(${s})`},
        {transform:"translate(0px,0px) scale(1)"});
      camera.onfinish = () => { if (fading === group) stop(); };
    };
  };
  app.draw(() => {
    if (!drawing) return;
    if (drawing !== app.doc || !animationFactor()) { stop(); return; }
    pending?.();
    pending = undefined;
  });
}
