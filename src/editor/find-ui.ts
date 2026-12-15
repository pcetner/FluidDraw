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
    function restore() {
      leaveChild(app,page,depth);
      app.showState(state,false);
      app.select(selection,true);
      app.childFocus = focus;
      app.view = view;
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
      focusPath(app,page,id);
      if (preview) {
        const at = app.childFocus ? partAtPath(file,id,state)?.at : middleOf(app.doc,entry.id);
        const room = page.room(true);
        if (at) {
          app.view = centreView(app.view,at,page.size(),{...room,top:win.node.getBoundingClientRect().bottom + 8});
          app.keepSelectionView = true;
        }
      }
    }
    function mark(i: number) {
      list.children[marked]?.removeAttribute("aria-current");
      marked = i;
      const node = list.children[i];
      node?.setAttribute("aria-current","true");
      node?.scrollIntoView({block:"nearest"});
      restore();
      if (rows[i]) show(rows[i]!,true);
    }
    function choose(i: number) {
      const row = rows[i];
      if (row) { win.close(); show(row,false); }
    }
    function update() {
      last = field.value;
      const result = findResults(file,state,last,parentPath);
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
        (result.count - rows.length) + " more results. Type more to narrow the list." : "" : "No matches.";
      more.hidden = !more.textContent;
      mark(0);
    }
    const win = openWindow({title:"Find",width:460,body:[field,list,more],closed:() => {
      active = undefined;
      restore();
      canvas.focus({preventScroll:true});
    }});
    win.node.parentElement!.classList.add("find-shade");
    active = field;
    field.addEventListener("input",update);
    win.node.addEventListener("keydown",e => {
      if (e.key === "Escape") win.close();
      else if (e.key === "Enter" && rows.length && (e.target === field || e.target instanceof Node && list.contains(e.target))) choose(marked);
      else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
        field.focus();
        mark((marked + rows.length + (e.key === "ArrowDown" ? 1 : -1)) % rows.length);
      } else return;
      e.preventDefault(); e.stopPropagation();
    },true);
    update();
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
