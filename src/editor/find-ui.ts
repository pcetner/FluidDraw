import type { App } from "./app";
import type { Page } from "./actions";
import { enterChild, focusPath, leaveChild } from "./child-actions";
import { byId, button, element } from "./dom";
import { findResults } from "../core/find";
import type { FindResult } from "../core/find";
import { centreView } from "./layout";
import { menuIsOpen, openWindow, windowIsOpen } from "./overlay-ui";
import { middleOf } from "./selection-actions";
import { isUse } from "../core/child";
import { findPart } from "../core/model";
import { partAtPath } from "../core/child-path";

export function installFind(app: App, page: Page) {
  const canvas = byId<SVGSVGElement>("canvas");
  let last = "", active: HTMLInputElement | undefined;

  function open() {
    if (active) { active.focus(); active.select(); return; }
    if (windowIsOpen() || menuIsOpen() || document.querySelector("dialog[open]") || app.revisionCompare ||
      document.body.classList.contains("loading")) return;
    const file = app.file(), view = app.view, state = app.stateId, selection = app.selection, focus = app.childFocus;
    const depth = app.childPath.length, revisionPanel = app.revisionPanel, compare = app.compare;
    const parentPath = app.childPath.map(frame => frame.use.name).join(" / ");
    const field = element("input","field"), list = element("div","find-results"), more = element("p","note");
    field.type = "search"; field.value = last; field.setAttribute("aria-label","Find parts");
    field.placeholder = "Search this schematic";
    let rows: FindResult[] = [], marked = 0;
    // The drawing moves only after the person types or moves through the list.
    let previewed = false;
    // The person's own zoom with the wheel wins over the view of a preview.
    let ownZoom = false, ownScale = view.scale;
    function restore() {
      if (ownZoom) ownScale = app.view.scale;
      const inChild = app.childPath.length > depth;
      leaveChild(app,page,depth);
      app.showState(state,false);
      app.select(selection,true);
      app.childFocus = focus;
      if (!ownZoom || inChild) app.view = view;
      app.revisionPanel = revisionPanel;
      app.compare = compare;
    }
    function show(row: FindResult, preview: boolean) {
      const {path,entry} = row, id = [...path,entry.id].join("/");
      app.revisionPanel = false;
      app.compare = null;
      if (entry.kind === "state") {
        for (const key of path) {
          const part = findPart(app.doc,key);
          if (part && isUse(part)) enterChild(app,page,part);
        }
        app.select([]);
        app.showState(entry.id,!preview);
        return;
      }
      const scale = ownZoom ? ownScale : undefined;
      focusPath(app,page,id);
      if (preview) {
        const at = app.childFocus ? partAtPath(file,id,state)?.at : middleOf(app.doc,entry.id);
        const room = page.room(true);
        if (at) {
          app.view = centreView(scale === undefined ? app.view : {...app.view,scale},at,page.size(),{...room,top:win.node.getBoundingClientRect().bottom + 8});
          app.keepSelectionView = true;
        }
      }
    }
    function mark(i: number, preview = true) {
      list.children[marked]?.removeAttribute("aria-current");
      marked = i;
      const node = list.children[i];
      node?.setAttribute("aria-current","true");
      node?.scrollIntoView({block:"nearest"});
      if (!preview) return;
      restore();
      previewed = !!rows[i];
      if (rows[i]) show(rows[i]!,true);
    }
    function choose(i: number) {
      const row = rows[i];
      if (!row) return;
      if (!previewed) mark(i);
      const shown = app.view;
      win.close();
      show(row,false);
      app.view = shown;
      app.keepSelectionView = true;
      app.invalidate();
    }
    function update(preview: boolean) {
      last = field.value;
      const result = last.trim() ? findResults(file,state,last,parentPath) : {rows:[],count:0};
      rows = result.rows;
      list.replaceChildren(...rows.map(({entry,parent}, i) => {
        const label = parent ? parent + " / " + entry.name : entry.name;
        const node = button("find-result","",label + ", " + entry.detail);
        node.append(element("span","",entry.name),element("small","muted",entry.detail + (parent ? ", " + parent + " / " + entry.name : "")));
        node.addEventListener("click",() => choose(i));
        node.addEventListener("focus",() => mark(i));
        return node;
      }));
      more.textContent = rows.length ? result.count > rows.length ?
        (result.count - rows.length) + " more results. Type more to narrow the list." : ""
        : last.trim() ? "No matches." : "Type a name, a type, or text from a note.";
      more.hidden = !more.textContent;
      mark(0,preview);
    }
    const win = openWindow({title:"Find",width:460,body:[field,list,more],closed:() => {
      active = undefined;
      window.removeEventListener("wheel",zoomed,true);
      window.removeEventListener("pointerdown",pressed,true);
      restore();
      canvas.focus({preventScroll:true});
    }});
    win.node.parentElement!.classList.add("find-shade");
    active = field;
    field.addEventListener("input",() => update(true));
    // The drawing stays free for the wheel. A press on it closes Find and keeps the result that is in view.
    function zoomed(e: WheelEvent) {
      if (e.ctrlKey || !(e.target instanceof Node && win.node.contains(e.target))) ownZoom = true;
    }
    function pressed(e: PointerEvent) {
      if (e.target instanceof Node && win.node.contains(e.target)) return;
      if (previewed) choose(marked); else win.close();
    }
    window.addEventListener("wheel",zoomed,{capture:true,passive:true});
    window.addEventListener("pointerdown",pressed,true);
    win.node.addEventListener("keydown",e => {
      if (e.key === "Escape") win.close();
      else if (e.key === "Enter" && rows.length && (e.target === field || e.target instanceof Node && list.contains(e.target))) choose(marked);
      else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
        field.focus();
        mark((marked + rows.length + (e.key === "ArrowDown" ? 1 : -1)) % rows.length);
      } else return;
      e.preventDefault(); e.stopPropagation();
    },true);
    update(false);
    field.focus(); field.select();
  }

  byId("find-button").addEventListener("click",open);
  window.addEventListener("keydown",e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.getModifierState("AltGraph") ||
      !["f","k"].includes(e.key.toLowerCase())) return;
    e.preventDefault(); e.stopImmediatePropagation();
    open();
  },true);
}
