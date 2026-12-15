import { animationFactor } from "./options";
// A smooth move of the view, so that the person sees where the drawing goes.

import type { App } from "./app";
import type { View } from "./view";
import type { Size } from "./layout";
import { toPage } from "./view";
import type { Document, Rect, Section, Vec } from "../core/model";
import { partBounds, rectsOverlap } from "../core/geometry";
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
    if (app.focus || drawing !== app.doc || !animationFactor()) { stop(); return; }
    pending?.();
    pending = undefined;
  });
}
