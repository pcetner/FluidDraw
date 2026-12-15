import { keyHint } from "./options";
import type { Rect, Vec } from "../core/model";
import { isDrawn } from "../core/shapes";
import { button, element } from "./dom";
import { capturePointer } from "./gesture";
import { frameOf, viewBox } from "./library";
import { drawShape, svg } from "./symbol";
import { border, fitSymbol, middles, portLabelBox, vertices } from "./symbol-geometry-actions";
import type { SymbolTools } from "./symbol-tool-actions";
import { panBy, toPage, zoomAt } from "./view";
import type { View } from "./view";

export function symbolBoard(edit: SymbolTools, changed: (textPlaced?: boolean) => void) {
  const node = element("section","symbol-board");
  node.setAttribute("aria-label","Symbol canvas");
  const bar = element("div","symbol-board-bar"), choices = element("div","symbol-position-tabs");
  const fit = button("text","Fit",keyHint("symbol-fit","Fit the body and its shapes to the canvas"));
  bar.append(choices,fit);
  const canvas = svg("svg",{ tabindex: 0, role: "application", "aria-label": "Symbol editing grid" });
  const hint = element("span"), pointer = element("output");
  pointer.setAttribute("aria-label","Pointer position in units");
  const status = element("footer");
  const instructions = element("div");
  instructions.append(hint,element("span","","Select becomes active after each shape. Shift-click or double-click to keep a tool active. Port stays active."));
  status.append(instructions,pointer);
  node.append(bar,canvas,status);
  let view: View = { scale: 4,x: 0,y: 0 }, space = false;
  let held: number | null = null, pan: { at: Vec; view: View } | null = null, last: Vec | null = null;
  const pattern = svg("pattern",{ id:"symbol-grid",width:10,height:10,patternUnits:"userSpaceOnUse" },[
    svg("path",{ d:"M10 0H0V10", class:"grid-line" }),
  ]);
  const grid = svg("rect",{ fill:"url(#symbol-grid)" }), world = svg("g");
  canvas.append(svg("defs",{},[pattern]),grid,world);
  function rectangle(b: Rect, cls: string) {
    return svg("rect",{ x:b.x0,y:b.y0,width:Math.max(0,b.x1-b.x0),height:Math.max(0,b.y1-b.y0),class:cls });
  }
  function draw() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const [x,y] = toPage(view,[0,0]), w = width/view.scale,h = height/view.scale;
    canvas.setAttribute("viewBox",[x,y,w,h].join(" "));
    for (const [key,value] of Object.entries({x,y,width:w,height:h})) grid.setAttribute(key,String(value));
    canvas.style.cursor = pan ? "grabbing" : space ? "grab" : edit.tool === "select" ? "default" : "crosshair";
    const t = edit.shown, scale = view.scale;
    const role = t.positions?.find(p => p.id === edit.position)?.role ?? "none";
    const shapes = svg("g",{class:`symbol role-${role}`});
    for (const [i,s] of t.shapes.entries()) {
      const item = drawShape(s,t,edit.position);
      if (edit.picked.shapes.includes(i)) item.classList.add("picked");
      shapes.append(item);
    }
    world.replaceChildren(svg("path",{ d:`M${x} 0h${w}M0 ${y}v${h}`,class:"axes" }),rectangle(t.bounds,"body-border"),shapes);
    const bounds = shapes.getBBox(), b = t.bounds, used: Rect[] = [];
    // Symbol outlines are 1.8 units wide. getBBox measures the geometry inside that stroke.
    const body = {x0:Math.min(b.x0,bounds.x-0.9),y0:Math.min(b.y0,bounds.y-0.9),
      x1:Math.max(b.x1,bounds.x+bounds.width+0.9),y1:Math.max(b.y1,bounds.y+bounds.height+0.9)};
    const viewport = {x0:x,y0:y,x1:x+w,y1:y+h};
    for (const [i,p] of t.ports.entries()) {
      const [cx,cy] = p.at;
      const mark = svg("circle",{ cx,cy,r:4/scale,class:"connection-mark"+(edit.picked.ports.includes(i) ? " picked" : "") });
      const title = svg("title");
      title.textContent = p.name;
      mark.append(title);
      const label = svg("text",{"font-size":12/scale,class:"port-label"});
      label.textContent = p.name;
      world.append(mark,label);
      let metrics = label.getBBox();
      const place = () => portLabelBox(p,[metrics.width,metrics.height],viewport,body,used,4/scale);
      let box = place();
      if (!box && cx>=x && cx<=x+w && cy>=y && cy<=y+h) {
        // Keep a readable prefix when the full name cannot fit. Hover over the dot for the full name.
        const text = Array.from(p.name);
        let lo=0, hi=text.length-1;
        while (lo<=hi) {
          const mid=Math.floor((lo+hi)/2);
          label.textContent=text.slice(0,mid).join("")+"…";
          metrics=label.getBBox();
          if (place()) lo=mid+1; else hi=mid-1;
        }
        label.textContent=text.slice(0,Math.max(0,hi)).join("")+"…";
        metrics=label.getBBox();
        box=place();
      }
      if (box) {
        label.setAttribute("x",String(box.x0-metrics.x));
        label.setAttribute("y",String(box.y0-metrics.y));
        used.push(box);
      } else label.remove();
    }
    const i = edit.selectedShape, s = i === undefined ? null : t.shapes[i];
    if (s && edit.tool === "select" && isDrawn(s,t,edit.position)) {
      middles(s).forEach(([cx,cy]) => world.append(svg("circle",{cx,cy,r:2.8/scale,class:"midpoint"})));
      vertices(s).forEach(([px,py],j) => world.append(svg("rect",{x:px-3.5/scale,y:py-3.5/scale,width:7/scale,height:7/scale,class:"vertex"+(j===edit.picked.point?" picked":"")})));
    }
    const preview = edit.construction;
    if (preview) world.append(svg("g",{class:"symbol construction"},[drawShape(preview,t)]));
    if (edit.tool !== "select" && edit.cursor) {
      const [cx,cy] = edit.tool === "port" ? border(t.bounds,edit.cursor).at : edit.cursor;
      world.append(svg("circle",{cx,cy,r:(edit.tool==="port"?5:2.5)/scale,class:"connection-mark picked"}));
    }
    if (edit.marquee) world.append(rectangle(edit.marquee,"symbol-marquee"));
    hint.textContent = edit.hint() + (edit.repeatTool && edit.tool !== "port" ? " This tool stays active." : "");
    pointer.textContent = edit.cursor ? edit.cursor.map(n => Number(n.toFixed(1))).join(", ")+" units" : "";
  }
  function fitView() {
    const next = fitSymbol(edit.type,canvas.clientWidth,canvas.clientHeight);
    if (!next) return;
    view = next;
    draw();
  }
  fit.addEventListener("click",fitView);
  const local = (e: MouseEvent): Vec => { const r = canvas.getBoundingClientRect(); return [e.clientX-r.left,e.clientY-r.top]; };
  canvas.addEventListener("wheel",e => {
    e.preventDefault();
    const at = local(e);
    view = zoomAt(view,at,Math.exp(-Math.sign(e.deltaY)*0.15),0.001,32);
    edit.move(toPage(view,at),e.altKey);
    draw();
  },{passive:false});
  canvas.addEventListener("pointerdown",e => {
    if (held !== null || (e.button !== 0 && e.button !== 1)) return;
    canvas.focus();
    e.preventDefault(); held = e.pointerId;
    capturePointer(canvas,held);
    const at = local(e);
    last = at;
    if (space || e.button === 1) pan = { at,view };
    else edit.down(toPage(view,at),6/view.scale,e.shiftKey,e.altKey);
    draw();
  });
  canvas.addEventListener("pointermove",e => {
    if (held !== null && held !== e.pointerId) return;
    const at = local(e); last = at;
    if (pan) view = panBy(pan.view,at[0]-pan.at[0],at[1]-pan.at[1]);
    else edit.move(toPage(view,at),e.altKey);
    draw();
  });
  canvas.addEventListener("pointerup",e => {
    if (held !== e.pointerId) return;
    const placingText = !pan && edit.tool === "text";
    if (!pan) edit.up(toPage(view,local(e)),6/view.scale,e.altKey);
    held = null; pan = null; changed(placingText);
  });
  const cancel = () => { held = null; pan = null; space = false; edit.clearGesture(); draw(); };
  canvas.addEventListener("pointercancel",cancel);
  canvas.addEventListener("lostpointercapture",() => { if (held !== null) cancel(); });
  canvas.addEventListener("pointerleave",() => { if (held === null) { edit.cursor = null; last = null; draw(); } });
  canvas.addEventListener("dblclick",() => { edit.finish(); changed(); });
  const observer = new ResizeObserver(fitView);
  observer.observe(canvas);
  const tabs = element("div","seg");
  tabs.setAttribute("role","group"); tabs.setAttribute("aria-label","Show the symbol in this position");
  const positionButtons = new Map<string,HTMLButtonElement>();
  return { node,canvas,draw,fit:fitView,
    positions() {
      const positions = edit.type.positions ?? [];
      for (const [id,item] of positionButtons) if (!positions.some(p=>p.id===id)) { item.remove(); positionButtons.delete(id); }
      if (!positions.length) {
        if (choices.firstElementChild?.className !== "muted") choices.replaceChildren(element("span","muted","Symbol body"));
        return;
      }
      if (tabs.parentElement !== choices) choices.replaceChildren(tabs);
      const frame = viewBox(frameOf(edit.type));
      for (const [i,p] of positions.entries()) {
        let item = positionButtons.get(p.id);
        if (!item) {
          item = button("");
          item.addEventListener("click",()=>{ edit.showPosition(p.id); changed(); });
          positionButtons.set(p.id,item);
        }
        if (tabs.children[i] !== item) tabs.insertBefore(item,tabs.children[i] ?? null);
        item.setAttribute("aria-pressed",String(p.id === edit.position));
        const picture = svg("svg",{width:32,height:20,viewBox:frame,"aria-hidden":"true"},[
          svg("g",{class:"symbol role-"+p.role},edit.type.shapes.map(s=>drawShape(s,edit.type,p.id))),
        ]);
        item.replaceChildren(picture,p.name);
      }
    },
    space(on: boolean) { space = on; draw(); },
    alt(on: boolean) { if (last && !pan) edit.move(toPage(view,last),on); draw(); },
    get panning() { return pan !== null; },
    close() { observer.disconnect(); }, cancel,
  };
}
