import type { Drawing } from "../core/states";
import { levelOf, setLevel } from "../core/states";
import { endLevel } from "../core/levels";
import type { Level } from "../core/levels";
import { builtInType, findPart } from "../core/model";
import type { DrawingNote, Part, TankGeometry, TankPort, Vec } from "../core/model";
import { fileCoordinate, layoutPoint } from "../core/file";
import { sub } from "../core/geometry";
import { moveItems } from "../core/edit";
import { defaultTank, legacyTank, nextTankPort, sides } from "../core/part-geometry";
import { tankLooks, usesTankLook } from "../core/tank-looks";
import { controls, fields, partOptions } from "../core/part-types/fields";
import { partType } from "../core/parts";
import { HOSE } from "../core/part-types/water-system";
import { svg, symbol } from "./symbol";
import { colorControl } from "./color-control";
import { configurePart, connectorPartners } from "../core/part-settings";
import type { PartSettings } from "../core/part-settings";
import { duplicateNote, noteFill, orderNote, replaceNote, textPositions } from "../core/notes";
import { showItem } from "./actions";
import type { Page } from "./actions";
import type { App } from "./app";
import { DEFAULT_ATMOSPHERE_PSIA, readCapacity, writeValue } from "../core/units";
import { unitControl } from "./unit-control";
import { button, element } from "./dom";

/** The exact location of a part. The pipes follow it, as they do in a drag. */
export function locationFields(app: App, part: Part): HTMLElement {
  const box = element("section","drawing-properties");
  box.dataset.owner = `${app.loads}/${part.id}/location`;
  const row = element("div","location-row");
  for (const [axis,title] of [[0,"X"],[1,"Y"]] as const) row.append(input(title,part.at[axis],v => {
    const live = findPart(app.editDoc,part.id);
    if (!live) return;
    if (v.trim() === "") { app.message("Enter a number."); return false; }
    const n = fileCoordinate(Number(v)), at: Vec = axis === 0 ? [n,live.at[1]] : [live.at[0],n];
    if (!layoutPoint(at)) { app.message("This location is outside the drawing limits."); return false; }
    app.commit(moveItems(app.editDoc,{parts:[part.id],junctions:[],lines:[]},sub(at,live.at)));
  }));
  box.append(element("h4","","Location"),row);
  return box;
}

/** Keep a live editor across redraws of the same item. In particular a number
 * input exposes no selection range, and a select may have its picker open. */
export function keepPropertyControl(previous: HTMLElement, updated: HTMLElement): void {
  if (previous.dataset.owner !== updated.dataset.owner) return;
  const details = updated.querySelector("details"), oldDetails = previous.querySelector("details");
  if (details && oldDetails) details.open = oldDetails.open;
  const active = document.activeElement;
  const unit = previous.querySelector<HTMLElement>(".unit-control"), replacement = updated.querySelector<HTMLElement>(".unit-control");
  const parent = replacement?.parentElement;
  if (unit && replacement && parent && unit.dataset.saved === replacement.dataset.saved &&
      (unit.dataset.saved || unit.dataset.unitSystem === replacement.dataset.unitSystem)) {
    const label = parent.querySelector("label");
    if (label) label.htmlFor = unit.querySelector("input")!.id;
    if (parent.moveBefore) parent.moveBefore(unit, replacement);
    else parent.insertBefore(unit, replacement);
    replacement.remove();
  }
  if (active?.closest(".unit-control")) return;
  if (active?.closest(".drawing-color")) return;
  if (!previous.contains(active) || !(active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement)) return;
  const levels = active.closest<HTMLElement>(".tank-level-fields");
  const fields = (box: HTMLElement) => [...box.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select")]
    .filter(field => field.tagName === active.tagName && field.getAttribute("aria-label") === active.getAttribute("aria-label"));
  const next = fields(updated)[fields(previous).indexOf(active)];
  if (!next || !next.parentElement?.moveBefore) return;
  if (levels && (active.type !== "number" || next.closest<HTMLElement>(".tank-level-fields")?.dataset.owner !== levels.dataset.owner)) return;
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
function input(title: string, value: string | number, save: (v: string) => unknown) {
  const node = element("input","field");
  node.type = typeof value === "number" ? "number" : "text";
  if (node.type === "number") node.step = "any";
  node.defaultValue = String(value);
  // False means that the value was refused, so the field shows the saved one again.
  node.addEventListener("change",() => { if (save(node.value) === false) node.value = String(value); });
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

function check(title: string, checked: boolean, save: (v:boolean) => void) {
  const row = element("label","property-check"), node = element("input");
  node.type = "checkbox";
  node.checked = checked;
  node.addEventListener("change",() => save(node.checked));
  row.append(node,title);
  return row;
}

function tankChoices(current: () => TankGeometry, inherited: boolean, pick: (shape:TankGeometry["shape"]) => void) {
  const t = current();
  const group = element("div","tank-looks"), keys = Object.keys(tankLooks) as TankGeometry["shape"][];
  group.tabIndex = 0;
  group.setAttribute("role","radiogroup");
  group.setAttribute("aria-label","Shape");
  if (!inherited) group.setAttribute("aria-activedescendant","tank-look-"+t.shape);
  group.addEventListener("keydown",e => {
    const delta = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-3,ArrowDown:3}[e.key];
    if (delta === undefined && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault(); e.stopPropagation();
    pick(keys[e.key === "Home" ? 0 : e.key === "End" ? keys.length-1 : (keys.indexOf(current().shape)+delta!+keys.length)%keys.length]!);
  });
  for (const shape of keys) {
    const b = button(""), horizontal = shape === "horizontal" || shape === "flat-ends";
    const type = partType({type:"tank",tank:{...defaultTank,shape,doubleWall:t.doubleWall,
      width:horizontal ? 9 : 6,height:horizontal ? 5 : 8,ports:[],...(t.holdsLiquid === false && {holdsLiquid:false})}});
    b.tabIndex = -1;
    b.id = "tank-look-"+shape;
    b.setAttribute("role","radio");
    b.setAttribute("aria-checked",String(!inherited && t.shape === shape));
    b.append(svg("svg",{viewBox:"-52 -44 108 91","aria-hidden":"true"},[symbol(type,"custom")]),tankLooks[shape]);
    b.addEventListener("click",() => { group.focus(); if (inherited || shape !== current().shape) pick(shape); });
    group.append(b);
  }
  const wrap = element("div","property-field");
  wrap.append(element("span","lab","Shape"),group);
  return wrap;
}

export function levelFields(app: App, parts: readonly Part[]) {
  const box = element("fieldset","tank-level-fields");
  const state = app.state, title = "Level in "+state.name;
  box.dataset.owner = JSON.stringify([app.loads,state.id,...parts.map(p => p.id)]);
  if (parts.length > 1) box.classList.add("drawing-properties");
  let amend: Drawing | undefined;
  box.append(element("legend","lab",title));
  const values = parts.map(p => levelOf(app.states,state.id,p.id));
  const timed = values.every(v => typeof v === "object");
  function save(change: (v: Level | undefined) => Level | undefined) {
    let states = app.states;
    for (const part of parts) states = setLevel(states,state.id,part,change(levelOf(states,state.id,part.id)),app.doc);
    app.commitDrawing({doc:app.doc,states},undefined,amend);
  }
  function numberField(label: string, fieldValues: readonly (number | undefined)[], seconds: boolean, apply: (n: number | undefined) => void) {
    const node = element("input","field"), error = element("small","level-error");
    node.type = "number";
    node.step = "any";
    node.min = "0";
    if (!seconds) node.max = "100";
    node.setAttribute("aria-label",label);
    const n = fieldValues[0], mixed = fieldValues.some(v => v !== n);
    node.defaultValue = n === undefined || mixed ? "" : String(n);
    if (mixed) node.placeholder = "Mixed";
    const empty = () => node.value === "" && !node.validity.badInput;
    function validate() {
      const v = node.valueAsNumber;
      const ok = empty() && !timed || Number.isFinite(v) && (seconds ? v > 0 : v >= 0 && v <= 100);
      const message = node.parentElement!.querySelector(".level-error")!;
      message.textContent = ok ? "" : seconds ? "Use a time greater than zero seconds." : "Use a percentage from 0 to 100.";
      node.setAttribute("aria-invalid",String(!ok));
      return ok;
    }
    node.addEventListener("input",() => {
      if (!validate() || (empty() && state.id !== app.states[0]!.id)) return;
      const before = app.drawing;
      apply(empty() ? undefined : node.valueAsNumber);
      if (app.drawing !== before) amend = app.drawing;
    });
    node.addEventListener("change",() => {
      if (empty() && !timed && state.id !== app.states[0]!.id) apply(undefined);
      amend = undefined;
    });
    node.addEventListener("blur",() => {amend = undefined;});
    const row = element("label","level-field");
    row.append(element("span","",label === title ? "Level" : label),node,...(seconds ? [] : ["%"]),error);
    error.setAttribute("aria-live","polite");
    box.append(row);
  }
  if (!timed) numberField(title,values.map(v => typeof v === "number" ? v : undefined),false,n => save(() => n));
  const toggle = check("Change over time",timed,on => save(v => {
    if (!on) return v === undefined ? undefined : endLevel(v);
    return typeof v === "object" ? v : {from:v ?? 0,to:100,seconds:10};
  }));
  toggle.querySelector("input")!.indeterminate = !timed && values.some(v => typeof v === "object");
  box.append(toggle);
  if (timed) for (const [key,label] of [["from","From"],["to","To"],["seconds","Seconds"]] as const) {
    numberField(label,values.map(v => v[key]),key === "seconds",n => save(v => typeof v === "object" ? {...v,[key]:n!} : v));
  }
  if (state !== app.states[0]) {
    const follow = action("Same as "+app.states[0]!.name,() => save(() => undefined));
    follow.disabled = !parts.some(p => state.levels && Object.hasOwn(state.levels,p.id));
    box.append(follow);
  }
  return box;
}

export function partProperties(app: App, page: Page, part: Part, values: HTMLElement): HTMLElement[] {
  const box = element("section","drawing-properties");
  const current = () => findPart(app.doc,part.id);
  box.dataset.owner = `${app.loads}/${part.id}`;
  function save(settings: PartSettings, renamed?: Record<string,string>) {
    try {
      const live = current();
      if (!live) return;
      const result = configurePart(app.editDoc,live,settings,renamed);
      app.commit(result.doc);
      if (result.message) app.message(result.message);
    } catch (error) {
      const reason = (error as Error).message;
      app.message(reason);
      return reason;
    }
  }
  const builtin = builtInType(part.type,app.doc);
  if (builtin === "off-page-connector") {
    box.append(input(controls.connectorName,part.connectorName ?? "",v => save({connectorName:v.trim()})));
    const partner = connectorPartners(app.doc,part)[0];
    if (partner) box.append(action("Go to partner",() => {
      const live = current(), next = live && connectorPartners(app.doc,live)[0];
      if (next) showItem(app,page,next.id);
    }));
    else box.append(element("p","note","Give another off-page connector the same name to join the paths."));
  } else if (builtin === "reverse-osmosis-unit") {
    box.append(element("h4","","Ports"),element("p","note",
      "Liquid enters at Feed, and the treated liquid leaves at Product. Reject and Flush have separate connections."));
  } else if (builtin === "aodd-pump") {
    box.append(element("h4","","Ports"),element("p","note","Liquid flows from in to out. Connect compressed air to the air inlet."));
  } else if (builtin === "three-way-ball-valve") {
    box.append(element("h4","","Ports"),element("p","note","The common port connects to A or B in the selected position."));
  } else if (builtin === "flexible-hose") {
    box.append(input("Visible length in grid steps",part.visibleLength ?? HOSE,v => save({visibleLength:Number(v)})),
      element("p","note","You can also drag the square at an end of the hose. This changes only the drawing. Type the real length in Hose length."));
  } else if (builtin === "filter") {
    box.append(element("h4","","Ports"),element("p","note","Flow passes from in to out. Connect a gauge or a vent to the top port as needed."));
  } else if (builtin === "differential-pressure-sensor") {
    box.append(element("h4","","Ports"),element("p","note","The sensor compares the pressures at its two ports. No fluid passes through it."));
  } else if (builtin === "last-chance-filter") {
    box.append(element("h4","","Ports"),element("p","note","Flow passes from in to out. Connect gauges to the two top ports as needed."));
  } else if (partOptions(part.type,app.doc).includes("symbolSize")) {
    const sizes: [NonNullable<Part["symbolSize"]>,string][] = [["normal","Normal"],["small","Small"]];
    if (builtin !== "pressure-gauge") sizes.push(["smallest","Smallest"]);
    box.append(select(controls.symbolSize,sizes,part.symbolSize ?? "normal",symbolSize => save({symbolSize})));
  } else if (builtin === "tank") {
    const tank = () => current()?.tank ?? legacyTank;
    const t = part.tank ?? legacyTank;
    const edit = (changes: Partial<TankGeometry>) => save({tank:{...tank(),...changes}});
    const replacement = !!app.doc.library?.symbols.some(s => s.type === part.type && s.style === "custom");
    const chooseLook = (properties: Partial<TankGeometry>) => edit({...properties,...(replacement && {useLook:true})});
    const inherited = !usesTankLook(t,replacement);
    const loads = app.loads;
    const volume = unitControl(fields.capacity.kind, fields.capacity.name, t.capacity ? readCapacity(t.capacity) : undefined, DEFAULT_ATMOSPHERE_PSIA, value => {
      const live = current()?.tank?.capacity;
      if (loads !== app.loads || volume.node.dataset.saved !== (live ? writeValue(readCapacity(live)) : "")) {
        return "The capacity changed. Reopen the tank to edit it.";
      }
      return edit({capacity:value ? writeValue(value) : undefined});
    });
    const capacity = element("div", "property-field"), label = element("label", "lab", fields.capacity.name);
    label.htmlFor = volume.field.id;
    capacity.append(label, volume.node);
    const main = element("section","drawing-properties");
    main.dataset.owner = box.dataset.owner;
    main.append(capacity,check(controls.showCapacity,!!t.showCapacity,showCapacity => edit({showCapacity})),
      check(controls.holdsLiquid,t.holdsLiquid !== false,holds => edit({holdsLiquid:holds})));
    box.append(levelFields(app,[part]),input("Width in grid steps",t.width,v => edit({width:Number(v)})),
      input("Height in grid steps",t.height,v => edit({height:Number(v)})),
      tankChoices(tank,inherited,shape => chooseLook({shape})),check("Double wall",!!t.doubleWall,doubleWall => chooseLook({doubleWall})),
      ...(app.style !== "custom" ? [element("p","note","These looks apply in the FluidDraw symbol style.")]
        : inherited ? [element("p","note","This tank uses the library symbol. Choose a look to change this tank.")] : []));
    if (t.holdsLiquid === false) main.append(element("p","note","This vessel drains at once, for example a wash chamber or a sink. Its ports share no liquid."));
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
    return [main,values,box];
  } else return [values];
  return [values,box];
}

export function noteProperties(app: App, n: DrawingNote): HTMLElement {
  const box = element("section","drawing-properties");
  box.dataset.owner = n.id;
  const current = () => app.canvasDoc.notes?.find(note => note.id === n.id) ?? n;
  const save = (properties: Partial<DrawingNote>) => {
    try {app.commit(replaceNote(app.canvasDoc,{...current(),...properties}));}
    catch (error) {app.message((error as Error).message);}
  };
  function color(key: "fill"|"stroke", title: string) {
    const target = '[data-note-id="'+CSS.escape(n.id)+'"] > ';
    const control = colorControl(title,{fill:key === "fill",read:() => current()[key],save:v => save({[key]:v}),
      displayPaint:v => key === "fill" ? noteFill(current(),v) : v,
      rule:css => key === "fill" ? target+':not(text){fill:'+css+'}' : target+'text{fill:'+css+'}'+
        (current().noOutline ? "" : target+':not(text){stroke:'+css+'}'),
    });
    const wrap = element("div","property-field");
    wrap.append(element("span","lab",title),control.node);
    return wrap;
  }
  if (n.kind === "text") {
    const node = element("textarea","field");
    node.id = "note-text";
    node.defaultValue = n.text;
    node.addEventListener("change",() => save({text:node.value}));
    box.append(field("Text",node),input("Text size",n.textSize,v => save({textSize:Number(v)})));
  }
  box.append(input("Width",n.width,v => save({width:Number(v)})),input("Height",n.height,v => save({height:Number(v)})),
    ...(n.kind === "text" ? [positions()] : []),
    ...(n.kind === "line" ? [] : [color("fill","Fill color")]),color("stroke","Line color"),
    input("Line weight",n.weight,v => save({weight:Number(v)})),
    select("Line style",[["solid","Solid"],["dashed","Dashed"],...(n.kind === "line" ? [] : [["none","No outline"]] as const)],
      n.noOutline ? "none" : n.dashed ? "dashed" : "solid",v => save({noOutline:v === "none",dashed:v === "dashed"})),
    action("Bring to front",() => app.commit(orderNote(app.canvasDoc,current(),"front"))),
    action("Send to back",() => app.commit(orderNote(app.canvasDoc,current(),"back"))),
    action("Copy note",() => {
      const copy = duplicateNote(current());
      app.commit({...app.canvasDoc,notes:[...app.canvasDoc.notes ?? [],copy]},[copy.id]);
    }));
  return box;

  function positions() {
    const wrap = element("div","property-field"), grid = element("div","text-positions");
    grid.setAttribute("role","group");
    grid.setAttribute("aria-label","Text position");
    for (const pos of textPositions) {
      const title = pos[0]!.toUpperCase()+pos.slice(1).replace("-"," ");
      const b = action(title,() => { if (current().textPosition !== pos) save({textPosition:pos}); });
      b.setAttribute("aria-pressed",String((n.textPosition ?? "top-left") === pos));
      grid.append(b);
    }
    wrap.append(element("span","lab","Text position"),grid);
    return wrap;
  }
}
