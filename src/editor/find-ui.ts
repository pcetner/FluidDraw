// The Find window. While the person types, the drawing stays where it is: the matches are marked and
// the rest is faint. The arrow keys move the view smoothly from match to match.

import { fold, sectionLayout } from "../core/section";
import { revealItem } from "./section-actions";
import type { App } from "./app";
import type { Page } from "./actions";
import { enterChild, focusPath } from "./child-actions";
import { byId, button, element } from "./dom";
import { findResults, RESULT_LIMIT } from "../core/find";
import type { FindResult } from "../core/find";
import { centreView } from "./layout";
import { glide, restingView } from "./glide";
import { menuIsOpen, openWindow, windowIsOpen } from "./overlay-ui";
import { middleOf } from "./selection-actions";
import { insidePoint, isUse } from "../core/child";
import type { Use } from "../core/child";
import { partBounds, rectOf } from "../core/geometry";
import { childLink, findPart } from "../core/model";
import type { Rect, Vec } from "../core/model";
import type { Schematic } from "../core/file";
import type { FoundMark } from "./render";

/** Where a result is on the drawing in the window. A result inside a block is at the block. */
export function placeOf(file: Schematic, {path, entry}: FindResult): FoundMark | null {
  if (entry.kind === "state") return null;
  const frames: Use[] = [];
  let doc = file.doc, id = entry.id;
  for (const key of path) {
    const owner = doc.sections?.length && sectionLayout(doc).owner.get(key);
    if (owner && doc.sections?.some(s => s.id === owner && s.collapsed)) { id = owner; break; }
    const use = findPart(fold(doc),key);
    if (!use || !isUse(use)) return null;
    if (use[childLink].display === "block") { id = key; break; }
    frames.push(use);
    doc = use[childLink].copy.doc;
  }
  if (doc.sections?.length) {
    const owner = sectionLayout(doc).owner.get(id);
    if (doc.sections.some(s => s.id === owner && s.collapsed)) id = owner!;
    doc = fold(doc);
  }
  const part = findPart(doc,id), middle = middleOf(doc,id);
  if (!middle) return null;
  const out = (p: Vec) => frames.reduceRight((at,use) => insidePoint(use,at),p);
  let box: Rect | undefined;
  if (part) {
    const b = partBounds(part,doc);
    box = rectOf([out([b.x0,b.y0]),out([b.x1,b.y1])]);
  }
  return {id:[...frames.map(use => use.id),id].join("/"),at:out(middle),box};
}

export function installFind(app: App, page: Page) {
  const canvas = byId<SVGSVGElement>("canvas");
  let last = "", active: HTMLInputElement | undefined;

  function open() {
    if (active) { active.focus(); active.select(); return; }
    if (windowIsOpen() || menuIsOpen() || document.querySelector("dialog[open]") || app.revisionCompare ||
      document.body.classList.contains("loading")) return;
    const file = app.file(), state = app.stateId;
    // Search the real names and values, but locate matches in the focused geometry.
    const visible = app.focus ? {...file,doc:app.canvasDoc} : file;
    const ids = app.focus && new Set([...visible.doc.parts,...visible.doc.lines,...visible.doc.notes ?? []].map(i => i.id));
    const parentPath = app.childPath.map(frame => frame.use.name).join(" / ");
    const field = element("input","field"), list = element("div","find-results"), hint = element("p","note find-hint");
    field.type = "search"; field.value = last; field.setAttribute("aria-label","Find parts");
    field.placeholder = "Search this schematic";
    hint.setAttribute("role","status");
    let rows: FindResult[] = [], marked = -1;

    const narrow = () => page.size().w < 700;
    /** The view with the result in the middle of the free part of the window, at the same zoom. */
    function move(at: Vec) {
      const room = page.room(true), left = win.node.getBoundingClientRect().right - byId("stage").getBoundingClientRect().left + 8;
      // A narrow window has no room for two panels. The properties are hidden while Find is open there.
      const right = narrow() ? 10 : room.right;
      glide(app,centreView(restingView(app),at,page.size(),{...room,left:Math.max(room.left,left),right}),page.size());
    }
    function mark(i: number) {
      if (i === marked) return;
      list.children[marked]?.removeAttribute("aria-current");
      marked = i;
      const node = list.children[i];
      node?.setAttribute("aria-current","true");
      node?.scrollIntoView({block:"nearest"});
      const at = rows[i] && placeOf(visible,rows[i]!);
      if (app.found) app.found = {...app.found,current:at ? at.id : null};
      if (at) move(at.at);
      app.invalidate();
    }
    function choose(i: number) {
      const row = rows[i];
      if (!row) return;
      mark(i);
      win.close();
      const {path,entry} = row;
      app.revisionPanel = false;
      app.compare = null;
      const opened = revealItem(app,path[0] ?? entry.id);
      const place = placeOf(opened ? app.file() : visible,row);
      // Only a part of a child that is drawn in place can be selected from here. Anything else opens the child.
      const inner = path.length && (entry.kind !== "part" || place?.id !== [...path,entry.id].join("/"));
      if (inner) for (const key of path) {
        const use = findPart(app.doc,key);
        if (use && isUse(use)) enterChild(app,page,use);
      }
      if (entry.kind === "state") { app.select([]); app.showState(entry.id); return; }
      if (path.length && !inner) {
        // The selection of a part inside a child has its own view. The move of Find continues in its place.
        const view = app.view;
        focusPath(app,page,place!.id);
        app.view = view;
      } else {
        app.select([entry.id]);
        const at = (opened || inner) && middleOf(app.canvasDoc,entry.id);
        if (at) glide(app,centreView(app.view,at,page.size(),page.room(true)),page.size());
      }
      app.keepSelectionView = !narrow();
      app.invalidate();
    }
    function update() {
      last = field.value;
      const matches = last.trim() ? findResults(file,state,last,parentPath,Infinity).rows : [];
      const all = ids ? matches.filter(({entry,path}) => !path.length && entry.kind === "state" || ids.has(path[0] ?? entry.id)) : matches;
      rows = all.slice(0,RESULT_LIMIT);
      marked = -1;
      list.replaceChildren(...rows.map(({entry,parent}, i) => {
        const label = parent ? parent + " / " + entry.name : entry.name;
        const node = button("find-result","",label + ", " + entry.detail);
        node.append(element("span","",entry.name),element("small","muted",entry.detail + (parent ? ", " + parent + " / " + entry.name : "")));
        node.addEventListener("click",() => choose(i));
        return node;
      }));
      const count = all.length === 1 ? "1 match." : all.length + " matches.";
      hint.textContent = !last.trim() ? "Type a name, a type, or text from a note." : !all.length ? "No matches." :
        count + (all.length > rows.length ? " The list shows the first " + rows.length + "." : "") +
        (all.length === 1 ? " Press the down arrow to go to it." : " Use the up and down arrows to move between them.");
      const places = new Map(all.flatMap(row => { const at = placeOf(visible,row); return at ? [[at.id,at] as const] : []; }));
      app.found = places.size ? {marks:places,current:null} : null;
      app.invalidate();
    }
    const win = openWindow({title:"Find",width:212,body:[field,hint,list],closed:() => {
      active = undefined;
      window.removeEventListener("pointerdown",pressed,true);
      document.body.classList.remove("find-open");
      app.found = null;
      app.invalidate();
      canvas.focus({preventScroll:true});
    }});
    win.node.parentElement!.classList.add("find-shade");
    win.node.setAttribute("aria-modal","false");
    document.body.classList.add("find-open");
    active = field;
    field.addEventListener("input",update);
    // The drawing stays free for the mouse. A click on it closes Find and selects what is there.
    function pressed(e: PointerEvent) {
      if (e.button === 0 && !(e.target instanceof Node && win.node.contains(e.target))) win.close();
    }
    window.addEventListener("pointerdown",pressed,true);
    win.node.addEventListener("keydown",e => {
      const onRow = e.target instanceof Element ? [...list.children].indexOf(e.target) : -1;
      if (e.key === "Escape") win.close();
      else if (e.key === "Enter" && rows.length && (e.target === field || onRow >= 0)) choose(onRow >= 0 ? onRow : Math.max(0,marked));
      else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
        field.focus();
        mark(e.key === "ArrowDown" ? (marked + 1) % rows.length : (marked <= 0 ? rows.length : marked) - 1);
      } else return;
      e.preventDefault(); e.stopPropagation();
    },true);
    update();
    field.focus(); field.select();
    // Makes the search list now, so that the first letter does not wait for it.
    setTimeout(() => findResults(file,state,"",parentPath,0));
  }

  byId("find-button").addEventListener("click",open);
  return open;
}
