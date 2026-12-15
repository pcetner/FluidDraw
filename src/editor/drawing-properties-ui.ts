import { builtInType, findPart } from "../core/model";
import type { DrawingNote, Part, TankGeometry, TankPort } from "../core/model";
import { defaultTank, nextTankPort, sides } from "../core/part-geometry";
import { configurePart, connectorPartners } from "../core/part-settings";
import type { PartSettings } from "../core/part-settings";
import { duplicateNote, orderNote, replaceNote } from "../core/notes";
import { showItem } from "./actions";
import type { Page } from "./actions";
import type { App } from "./app";
import { button, element } from "./dom";

/** Keep a live editor across redraws of the same item. In particular a number
 * input exposes no selection range, and a select may have its picker open. */
export function keepPropertyControl(previous: HTMLElement, updated: HTMLElement): void {
  if (previous.dataset.owner !== updated.dataset.owner) return;
  const details = updated.querySelector("details"), oldDetails = previous.querySelector("details");
  if (details && oldDetails) details.open = oldDetails.open;
  const active = document.activeElement;
  if (!previous.contains(active) || !(active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement)) return;
  const fields = (box: HTMLElement) => [...box.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select")]
    .filter(field => field.tagName === active.tagName && field.getAttribute("aria-label") === active.getAttribute("aria-label"));
  const next = fields(updated)[fields(previous).indexOf(active)];
  if (!next || !next.parentElement?.moveBefore) return;
  if (active instanceof HTMLSelectElement || next instanceof HTMLSelectElement) {
    if (active.value !== next.value) return;
  } else {
    if (next.defaultValue !== active.defaultValue && next.value !== active.value) return;
    active.defaultValue = next.defaultValue;
  }
  next.parentElement.moveBefore(active,next);
  next.remove();
}

function field(title: string, node: HTMLElement): HTMLLabelElement {
  const label = element("label","property-field");
  label.append(element("span","lab",title),node);
  node.setAttribute("aria-label",title);
  return label;
}
function input(title: string, value: string | number, save: (v: string) => void) {
  const node = element("input","field");
  node.type = typeof value === "number" ? "number" : "text";
  if (node.type === "number") node.step = "any";
  node.defaultValue = String(value);
  node.addEventListener("change",() => save(node.value));
  return field(title,node);
}
function select<T extends string>(title: string, entries: readonly (readonly [T,string])[], value: T, save: (v:T) => void) {
  const node = element("select","field");
  for (const [key,label] of entries) {
    const option = element("option","",label);
    option.value = key;
    node.append(option);
  }
  node.value = value;
  node.addEventListener("change",() => save(node.value as T));
  return field(title,node);
}
const action = (label: string, run: () => void) => {
  const node = button("btn",label);
  node.addEventListener("click",run);
  return node;
};
const sideChoices = sides.map(side => [side,side[0]!.toUpperCase()+side.slice(1)] as const);

export function partProperties(app: App, page: Page, part: Part): HTMLElement[] {
  const box = element("section","drawing-properties");
  const current = () => findPart(app.doc,part.id);
  box.dataset.owner = part.id;
  function save(settings: PartSettings, renamed?: Record<string,string>) {
    try {
      const live = current();
      if (!live) return;
      const result = configurePart(app.doc,live,settings,renamed);
      app.commit(result.doc);
      if (result.message) app.message(result.message);
    } catch (error) { app.message((error as Error).message); }
  }
  const builtin = builtInType(part.type,app.doc);
  if (builtin === "off-page-connector") {
    box.append(input("Connector name",part.connectorName ?? "",v => save({connectorName:v.trim()})));
    const partner = connectorPartners(app.doc,part)[0];
    if (partner) box.append(action("Go to partner",() => {
      const live = current(), next = live && connectorPartners(app.doc,live)[0];
      if (next) showItem(app,page,next.id);
    }));
    else box.append(element("p","note","Give another off-page connector the same name to join the paths."));
  } else if (builtin === "reverse-osmosis-unit") {
    box.append(element("h4","","Ports"),element("p","note",
      "Feed enters through RO in. Permeate leaves through RO out. In the original orientation, Reject is at the bottom left and Flush is at the bottom right."));
  } else if (builtin === "ball-valve") {
    box.append(select("Symbol size",[["normal","Normal"],["small","Small"],["smallest","Smallest"]],part.symbolSize ?? "normal",symbolSize => save({symbolSize})));
  } else if (builtin === "tank") {
    const tank = () => current()?.tank ?? defaultTank;
    const t = part.tank ?? defaultTank;
    const edit = (changes: Partial<TankGeometry>) => save({tank:{...tank(),...changes}});
    box.append(input("Width in grid steps",t.width,v => edit({width:Number(v)})),
      input("Height in grid steps",t.height,v => edit({height:Number(v)})),
      select("Shape",[["vertical","Vertical tank"],["basin","Open basin"],["horizontal","Horizontal tank"]],t.shape,shape => edit({shape})),
      select("Use",[["holds-water","Holds water"],["washed","Washed, no standing water"]],t.use,use => edit({use})));
    if (t.use === "washed") box.append(element("p","note","This tank ends a fluid path. It has no standing water."));
    const details = element("details");
    details.open = true;
    details.append(element("summary","","Tank ports"));
    for (const [i,p] of t.ports.entries()) {
      const editPort = (change: Partial<TankPort>) => {
        const geometry = tank();
        const old = geometry.ports[i];
        if (!old) return;
        const ports = geometry.ports.map((port,j) => i === j ? {...port,...change} : port);
        save({tank:{...geometry,ports}},change.name ? {[old.name]:change.name} : {});
      };
      const row = element("fieldset","port-fields");
      row.append(element("legend","",p.name),input("Port name",p.name,v => editPort({name:v.trim()})),
        select("Side",sideChoices,p.side,side => editPort({side})),
        input("Place in grid steps",p.place,v => editPort({place:Number(v)})),
        action("Delete port",() => edit({ports:tank().ports.filter((_,j) => j !== i)})));
      details.append(row);
    }
    box.append(element("p","note","A place of zero aligns with the tank origin. Drag a dot on the selected tank to move a port."),
      action("Add a port",() => {
        const port = nextTankPort(tank());
        if (port) { edit({ports:[...tank().ports,port]}); return; }
        app.message("Increase the tank size to make room for another port.");
      }),details);
  } else return [];
  return [box];
}

export function noteProperties(app: App, n: DrawingNote): HTMLElement {
  const box = element("section","drawing-properties");
  box.dataset.owner = n.id;
  const current = () => app.doc.notes?.find(note => note.id === n.id) ?? n;
  const save = (properties: Partial<DrawingNote>) => {
    try {app.commit(replaceNote(app.doc,{...current(),...properties}));}
    catch (error) {app.message((error as Error).message);}
  };
  if (n.kind === "text") {
    const node = element("textarea","field");
    node.id = "note-text";
    node.defaultValue = n.text;
    node.addEventListener("change",() => save({text:node.value}));
    box.append(field("Text",node),input("Text size",n.textSize,v => save({textSize:Number(v)})));
  }
  box.append(input("Width",n.width,v => save({width:Number(v)})),input("Height",n.height,v => save({height:Number(v)})),
    input("Fill color",n.fill,v => save({fill:v.trim()})),input("Line color",n.stroke,v => save({stroke:v.trim()})),
    element("p","note","Enter a hex color such as #3978af. Use none for an empty fill or ink for the theme line color."),
    input("Line weight",n.weight,v => save({weight:Number(v)})),
    select("Line style",[["solid","Solid"],["dashed","Dashed"]],n.dashed ? "dashed" : "solid",v => save({dashed:v === "dashed"})),
    action("Bring to front",() => app.commit(orderNote(app.doc,current(),"front"))),
    action("Send to back",() => app.commit(orderNote(app.doc,current(),"back"))),
    action("Copy note",() => {
      const copy = duplicateNote(current());
      app.commit({...app.doc,notes:[...app.doc.notes ?? [],copy]},[copy.id]);
    }));
  return box;
}
