import type { Angle, Fill, GroupId, OwnType, Position, Role, Shape, Vec } from "../core/model";
import { ANGLES, rectOf, rotate } from "../core/geometry";
import { exampleName } from "../core/names";
import { groups } from "../core/parts";
import { fillOf } from "../core/shapes";
import type { Drawing } from "../core/states";
import { button, element, keepFocus } from "./dom";
import { iconButton } from "./icons";
import type { IconName } from "./icons";
import { drawShape, svg } from "./symbol";
import { border, portSides, sideOf } from "./symbol-geometry-actions";
import type { Side } from "./symbol-geometry-actions";
import { onePort, oneShape } from "./symbol-tool-actions";
import type { SymbolTools } from "./symbol-tool-actions";
import { addPosition, changePort, changePosition, connectInPosition, connectInside, ownPaths, patchShape, renamePort, resizeBody, setFill, showShapeIn, startPositions } from "./symbol-type-actions";
import type { Cause, Finding } from "./symbol-type-actions";

const fills = [["none","No fill"],["panel","Page color"],["body","Color of the position"],["ink","Solid"],["go","Green (open)"],["stop","Red (closed)"]] as const;
const meanings = [["go","Green (open or running)"],["stop","Red (closed or stopped)"],["none","None"]] as const;
const shapeName = (s: Shape) => ({ polyline:"Line",polygon:"Polygon",circle:"Circle",path:"Path",text:"Text" })[s.kind];
function section(title: string) {
  const node = element("section");
  node.append(element("h3","",title));
  return node;
}
function action(label: string, run: () => void, disabled = false) {
  const node = button("text",label);
  node.dataset.key = label;
  node.disabled = disabled;
  node.addEventListener("click",run);
  return node;
}
function label(name: string, input: HTMLElement) {
  const row = element("label","symbol-field");
  row.append(element("span","lab",name),input);
  input.dataset.key = name;
  return row;
}
function select(name: string, choices: readonly (readonly [string,string])[], current: string, pick: (value: string)=>void) {
  const field = element("select","field");
  for (const [id,title] of choices) { const opt = element("option","",title); opt.value = id; field.add(opt); }
  field.value = current;
  field.addEventListener("change",() => pick(field.value));
  return label(name,field);
}
function check(name: string, on: boolean, run: (on: boolean)=>void) {
  const row = element("label","check");
  const field = element("input");
  field.type = "checkbox"; field.checked = on; field.dataset.key = name;
  field.addEventListener("change",() => run(field.checked));
  row.append(field,name);
  return row;
}

export function symbolPanel(edit: SymbolTools, drawing: Drawing, refresh: (fields?: boolean)=>void, validate: () => void, importFile: () => void) {
  const node = element("aside","symbol-panel"), scroll = element("div","symbol-inspector-scroll");
  const fields = element("div"), more = element("div"), checks = section("Checks"), preview = section("Real size");
  checks.id = "symbol-checks";
  const message = element("p","editor-message");
  message.setAttribute("role","status");
  const overview = element("div","symbol-turns"), example = element("p","symbol-example");
  const expanded = element("details"), themes = element("div");
  expanded.append(element("summary","","All turns and themes"),themes);
  preview.append(overview,example,expanded);
  node.setAttribute("aria-label","Symbol properties");
  scroll.append(message,fields,checks,more);
  node.append(scroll,preview);
  let keep = false, fieldError: Finding | null = null;
  const labels: (() => void)[] = [];
  const updateLabels = () => labels.forEach(update=>update());
  const change = (t: OwnType, fields = true) => { edit.change(t); refresh(fields); };
  const command = (f: () => void) => { f(); refresh(); };
  function field(name: string, value: string | number, update: (v: string, before: OwnType)=>OwnType, numeric = false, settled?: ()=>number) {
    const control = element("input","field");
    control.type = numeric ? "number" : "text";
    if (numeric) control.step = "any";
    control.value = String(value);
    const row = label(name,control);
    const problem = element("p","note");
    problem.setAttribute("role","status");
    let prior: OwnType | null = null, before = edit.type, beforeValue = control.value, lastNumber = value;
    control.addEventListener("focus",() => { before = edit.type; beforeValue = control.value; });
    control.addEventListener("input",() => {
      // Keep a partially typed number in the field. A blank dimension does not resize the body.
      if (numeric && (!control.value || !Number.isFinite(control.valueAsNumber))) return;
      let next: OwnType;
      try {
        next = update(control.value,before);
        problem.remove();
        fieldError = null;
        control.removeAttribute("aria-invalid");
      } catch (error) {
        // Port paths are keyed by name. Keep their original membership while an ambiguous name is being typed.
        fieldError = {text:(error as Error).message,cause:{field:name,port:edit.selectedPort},error:true};
        if (prior === edit.type) { edit.change(before,true); prior = before; }
        problem.textContent = fieldError.text + ` The port still uses the name "${beforeValue}".`;
        row.after(problem);
        control.setAttribute("aria-invalid","true");
        refresh(false);
        return;
      }
      if (numeric) lastNumber = control.valueAsNumber;
      edit.change(next,prior === edit.type);
      prior = edit.type;
      refresh(false);
    });
    control.addEventListener("blur",() => {
      if (fieldError && control.getAttribute("aria-invalid") === "true") {
        control.value = beforeValue;
        fieldError = null;
        control.removeAttribute("aria-invalid");
        // Tab and pointerdown are transferring focus. Leave all click targets in place.
        validate();
      }
      prior = null;
      if (settled) control.value = String(settled());
      else if (numeric && !control.value) control.value = String(lastNumber);
    });
    return row;
  }
  function selectCause(c: Cause) {
    edit.finish();
    edit.choose("select");
    if (c.position) edit.showPosition(c.position);
    if (c.shape !== undefined) {
      const shape = edit.type.shapes[c.shape]!;
      if (shape.in?.length && !shape.in.includes(edit.position ?? "")) edit.showPosition(shape.in[0]!);
      edit.picked = oneShape(c.shape);
    } else edit.picked = c.port !== undefined ? onePort(c.port) : { shapes:[],ports:[] };
    if (c.tool) edit.choose(c.tool);
    refresh();
    const key = c.field ?? (c.shape !== undefined ? edit.type.shapes[c.shape]?.kind==="text" ? "Text" : "Fill"
      : c.port !== undefined ? "Port name" : c.position ? "Position name" : "Name");
    const input = !c.tool && [...scroll.querySelectorAll<HTMLElement>("[data-key]")].find(n => n.dataset.key === key);
    if (input) input.focus(); else node.closest("dialog")?.querySelector<SVGSVGElement>(".symbol-board>svg")?.focus();
  }
  function bodyFields(t: OwnType) {
    const group = section("Part type");
    const picture = action("Import a picture (SVG)",importFile);
    picture.title = "Import a Scalable Vector Graphics (SVG) file.";
    if (edit.locked) {
      group.append(element("p","note","The body, ports, and positions are locked for this built-in type."),picture);
      return group;
    }
    const b = t.bounds, w = (b.x1-b.x0)/10,h = (b.y1-b.y0)/10;
    group.append(field("Name",t.name,v => ({ ...edit.type,name:v })),
      select("Group",[...groups,{ id:"own",name:"Own symbols" }].map(g => [g.id,g.name]),t.group,v => change({ ...edit.type,group:v as GroupId },false)),
      field("Letters for names",t.letters,v => ({ ...edit.type,letters:v })),
      element("p","note letters-note"),
      element("p","lab","Body size in 10-unit grid steps"));
    const pair = element("div","symbol-pair");
    pair.append(field("Width",w,v => resizeBody(edit.type,+v,(edit.type.bounds.y1-edit.type.bounds.y0)/10),true),
      field("Height",h,v => resizeBody(edit.type,(edit.type.bounds.x1-edit.type.bounds.x0)/10,+v),true));
    group.append(pair,check("The part ends a fluid path, like a tank.",!!t.endsPath,on => change({ ...edit.type,endsPath:on },false)),
      picture,check("Keep in my symbols",keep,on => { keep = on; }));
    return group;
  }
  function shapeFields(s: Shape, i: number) {
    const group = section(shapeName(s));
    const latest = () => edit.type.shapes[i]!;
    const update = (data: Partial<Shape>) => patchShape(edit.type,i,{ ...latest(),...data } as Shape);
    if (s.kind === "text") group.append(field("Text",s.text,v => update({text:v})),field("Text size",s.size,v => update({size:+v}),true));
    else {
      if (s.kind === "circle") group.append(field("Radius",s.radius,v => update({radius:+v}),true));
      const pos = edit.type.positions ?? [];
      const different = pos.length > 0 && "fillIn" in s && !!Object.keys(s.fillIn ?? {}).length;
      const color = (id?: string) => fillOf(latest(),id) as Fill;
      if (pos.length) group.append(select("Fill",[["same","Same in all positions"],["different","Different in each position"]],
        different ? "different":"same",v => {
          if (v === "same") change(setFill(edit.type,i,color(edit.position)));
          else change(setFill(edit.type,i,color(pos[0]!.id),pos[0]!.id));
        }));
      if (different) for (const p of pos) {
        const row = select("Fill for "+p.name,fills,color(p.id),v=>change(setFill(edit.type,i,v as Fill,p.id),false));
        row.querySelector("select")!.dataset.key = "fill-" + p.id;
        labels.push(()=>{ row.firstChild!.textContent = "Fill for " + positionName(p.id); });
        group.append(row);
      }
      else group.append(select(pos.length ? "Fill color" : "Fill",fills,color(),v=>change(setFill(edit.type,i,v as Fill),s.kind==="polyline")));
      group.append(select("Line",[["solid","Solid"],["dashed","Dashed"]],s.dash ? "dashed":"solid",v => change(update({dash:v==="dashed"}),false)));
    }
    if (edit.type.positions?.length) {
      group.append(element("p","lab","Shown in these positions"));
      for (const p of edit.type.positions) {
        const row = check(p.name,!s.in || s.in.includes(p.id),on => change(showShapeIn(edit.type,i,p.id,on),false));
        row.querySelector("input")!.dataset.key = "shown-" + p.id;
        labels.push(()=>{ row.lastChild!.textContent = positionName(p.id); });
        group.append(row);
      }
    }
    return group;
  }
  function portFields(t: OwnType, i: number) {
    const p = t.ports[i]!, side = sideOf(p), vertical = side === "Left" || side === "Right";
    const group = section(edit.locked ? "Port (locked)" : "Port");
    const path = t.paths ? t.paths.find(row => row.includes(p.name)) ?? [p.name] : t.ports.map(p=>p.name);
    if (edit.locked) {
      group.append(element("p","note",`${p.name} is on the ${side.toLowerCase()} at ${p.at.join(", ")}. Its position is fixed.`));
      return group;
    }
    group.append(field("Port name",p.name,(v,before) => renamePort(before,i,v)),
      select("Side",portSides(t.bounds).map(s=>[s,s]),side,v => change(changePort(edit.type,i,border(edit.type.bounds,edit.type.ports[i]!.at,v as Side)))),
      field("Place along the side (units)",p.at[vertical ? 1 : 0],v => {
        const at: Vec = vertical ? [p.at[0],+v] : [+v,p.at[1]];
        return changePort(edit.type,i,border(t.bounds,at,side));
      },true,()=>edit.type.ports[i]!.at[vertical ? 1 : 0]),
      element("p","lab","Connected inside to"));
    for (const [j,other] of t.ports.entries()) if (j !== i) {
      const row = check(other.name,path.includes(other.name),on =>
        change(connectInside(edit.type,edit.type.ports[i]!.name,edit.type.ports[j]!.name,on)));
      row.querySelector("input")!.dataset.key = "connected-" + j;
      group.append(row);
    }
    if (t.ports.length === 1) group.append(element("p","note","Add another port to connect a path."));
    return group;
  }
  const positionName = (id: string) => edit.type.positions?.find(p=>p.id===id)?.name ?? "";
  function positions(t: OwnType) {
    const group = section(edit.locked ? "Positions (locked)" : "Positions");
    const list = t.positions ?? [];
    const p = list.find(p=>p.id === edit.position);
    if (list.length) {
      const note = element("p","note");
      labels.push(()=>{ note.textContent = `New parts start in "${positionName(list[0]!.id)}".`; });
      group.append(note);
    }
    for (const pos of list) {
      const row = action(pos.name,()=>{ edit.showPosition(pos.id); refresh(); });
      row.dataset.key = "position-" + pos.id;
      labels.push(()=>{ row.textContent = positionName(pos.id); });
      row.setAttribute("aria-pressed",String(pos.id===edit.position));
      group.append(row);
    }
    if (edit.locked) {
      if (!list.length) group.append(element("p","note","This type has no positions."));
      return group;
    }
    if (p) {
      const current = () => edit.type.positions!.find(q=>q.id===p.id)!;
      const update = (data: Partial<Position>) => changePosition(edit.type,p.id,{ ...current(),...data });
      group.append(field("Position name",p.name,v => update({name:v})),
        select("Meaning",meanings,p.role,v =>
          change(v === "stop" ? ownPaths(update({role:v}),p.id,false) : update({role:v as Role}))),
        check("Allow as a normal position",p.normal !== undefined,on => {
          const next = { ...current() };
          if (on) next.normal = next.name.slice(0,24); else delete next.normal;
          change(changePosition(edit.type,p.id,next));
        }));
      if (p.normal !== undefined) group.append(field("Normal position label",p.normal,v => update({normal:v})));
      // A stopped position has no flow, so it has no paths to choose.
      if (p.role !== "stop" && t.ports.length > 1) {
        group.append(check("Set the flow paths of this position",p.paths !== undefined,on => change(ownPaths(edit.type,p.id,on))));
        if (p.paths) for (const [i,a] of t.ports.entries()) for (const [j,b] of t.ports.entries()) if (i < j) {
          const row = check(a.name + " to " + b.name,p.paths.some(path => path.includes(a.name) && path.includes(b.name)),on =>
            change(connectInPosition(edit.type,p.id,edit.type.ports[i]!.name,edit.type.ports[j]!.name,on)));
          row.querySelector("input")!.dataset.key = `flow-${i}-${j}`;
          group.append(row);
        }
      }
      group.append(action("Move earlier",() => change(changePosition(edit.type,p.id,current(),-1)),p===list[0]),
        action("Move later",() => change(changePosition(edit.type,p.id,current(),1)),p===list.at(-1)),
        action("Delete position",() => change(changePosition(edit.type,p.id,null))));
    }
    if (!list.length) {
      for (const preset of ["Open and closed","Running and stopped","Other positions"] as const) group.append(action(preset,()=>{
        const before = edit.type, next = startPositions(before,preset);
        message.textContent = next.shapes.some((s,i)=>s !== before.shapes[i])
          ? 'Both positions were added. Closed shapes with no fill now use "Color of the position".' : "Both positions were added.";
        change(next);
      }));
    } else group.append(action("Add position",() => {
      const next = addPosition(edit.type);
      edit.position = next.positions!.at(-1)!.id; change(next);
      const input = more.querySelector<HTMLInputElement>('[data-key="Position name"]');
      input?.focus(); input?.select();
    }));
    return group;
  }
  function entries(t: OwnType) {
    const group = section(edit.locked ? "Ports (locked)" : "Ports");
    for (const [i,p] of t.ports.entries()) {
      const row = action(p.name,() => selectCause({port:i}));
      row.dataset.key = "port-" + i;
      labels.push(()=>{ const port = edit.type.ports[i]!; row.textContent = port.name+" · "+sideOf(port); });
      group.append(row);
    }
    if (!edit.locked) {
      const place = action("Place a port",() => selectCause({tool:"port"}));
      labels.push(()=>{place.disabled = !!edit.portToolProblem;});
      group.append(place);
    }
    const list = element("details"), summary = element("summary","",`Shapes (${t.shapes.length})`);
    list.append(summary);
    for (const [i,s] of t.shapes.entries()) list.append(action(`${i+1}. ${shapeName(s)}`,() => selectCause({shape:i})));
    group.append(list);
    return group;
  }
  function actions() {
    const group = section(edit.count > 1 ? `${edit.count} selected` : "Edit");
    const grid = element("div","symbol-edit-grid");
    const add = (icon: IconName, name: string, help: string, run: () => void) => {
      const item = iconButton(icon,help);
      item.setAttribute("aria-label",name);
      item.dataset.key = name;
      item.addEventListener("click",run);
      grid.append(item);
    };
    const mirroredCopy = (axis: "horizontal" | "vertical") => {
      const occupied = edit.duplicate(axis);
      if (occupied) message.textContent = "A port already occupies a mirrored point. The existing port keeps its name and connections.";
      refresh();
    };
    if (edit.count && (!edit.locked || edit.picked.shapes.length)) {
      add("duplicate","Duplicate","Duplicate the selection. Shapes move 10 units to the right and down.",() => command(()=>edit.duplicate()));
      add("copy","Copy","Copy the selection to the clipboard.",copySelection);
      add("copyMirrorX","Mirrored copy to the right or left","Copy the selection across the vertical center line of the symbol.",()=>mirroredCopy("horizontal"));
      add("copyMirrorY","Mirrored copy up or down","Copy the selection across the horizontal center line of the symbol.",()=>mirroredCopy("vertical"));
      add("mirrorX","Mirror horizontally","Flip the selection from left to right.",()=>command(()=>edit.transform("horizontal")));
      add("mirrorY","Mirror vertically","Flip the selection from top to bottom.",()=>command(()=>edit.transform("vertical")));
      add("turnr","Turn 90°","Turn the selection clockwise by 90 degrees.",()=>command(()=>edit.transform("turn")));
      if (edit.picked.shapes.length) {
        add("front","Bring to front","Draw the selected shapes in front of the other shapes.",()=>command(()=>edit.order(true)));
        add("back","Send to back","Draw the selected shapes behind the other shapes.",()=>command(()=>edit.order(false)));
      }
      const remove = edit.picked.point === undefined ? "Delete selection":"Delete point";
      add("trash",remove,remove==="Delete point" ? "Delete the selected point." : "Delete the selection.",()=>command(()=>edit.remove()));
    }
    if (edit.canPaste) add("paste","Paste","Place a copy of the clipboard contents.",()=>command(()=>edit.paste()));
    if (edit.count) add("gear","Part type properties","Show the part type properties.",()=>selectCause({}));
    group.append(grid);
    return group;
  }
  function copySelection() {
    if (!edit.picked.shapes.length && (!edit.picked.ports.length || edit.locked)) return;
    edit.copy();
    message.textContent = "Copied the selection. Choose Paste to place a copy.";
    refresh();
  }
  function renderFields() {
    fieldError = null;
    const t = edit.type,i = edit.selectedShape,j = edit.selectedPort;
    labels.length = 0;
    const top = scroll.scrollTop;
    keepFocus(scroll,() => {
      fields.replaceChildren(i !== undefined ? shapeFields(t.shapes[i]!,i) : j !== undefined ? portFields(t,j) :
        edit.count ? element("div") : bodyFields(t));
      more.replaceChildren(...(edit.count || edit.canPaste ? [actions()] : []),positions(t),entries(t));
      updateLabels();
    });
    scroll.scrollTop = top;
  }
  function renderChecks(items: Finding[]) {
    checks.replaceChildren(element("h3","","Checks"));
    for (const item of items) {
      const row = action(item.text,() => selectCause(item.cause));
      row.className = item.error ? "symbol-error" : "symbol-warning";
      row.setAttribute("aria-description",item.error ? "Error" : "Warning");
      checks.append(row);
    }
    if (!items.length) checks.append(element("p","note","The symbol is ready to save."));
    const letters = fields.querySelector(".letters-note");
    if (letters) letters.textContent = items.find(i=>i.cause.field === "Letters for names")?.text ?? "These letters are available.";
  }
  function realSize(pos: Position | undefined, angle: Angle, caption: string) {
    const t = edit.type;
    const b = t.bounds, corners: Vec[] = [[b.x0,b.y0],[b.x1,b.y0],[b.x0,b.y1],[b.x1,b.y1]];
    const r = rectOf(corners.map(p=>rotate(p,angle)));
    const w = Math.max(8,r.x1-r.x0+6), h = Math.max(8,r.y1-r.y0+6);
    const shape = svg("g",{transform:`rotate(${angle})`,class:"symbol role-"+(pos?.role ?? "none")},
      t.shapes.map(s=>drawShape(s,t,pos?.id,angle)));
    const picture = svg("svg",{ width:w,height:h,viewBox:[r.x0-3,r.y0-3,w,h].join(" "),role:"img",
      "aria-label":`${t.name || "Symbol"} ${pos?.name ?? ""} at ${angle} degrees` },[shape]);
    const figure = element("figure");
    figure.append(picture);
    if (caption) figure.append(element("figcaption","",caption));
    return figure;
  }
  function drawThemes() {
    themes.replaceChildren();
    if (!expanded.open) return;
    const pos = edit.type.positions?.find(p=>p.id===edit.position);
    for (const theme of ["Dark","Light"]) {
      const frame = element("div","symbol-real");
      frame.dataset.symbolTheme = theme.toLowerCase();
      frame.append(element("span","lab",[theme,pos?.name].filter(Boolean).join(" · ")));
      const turns = element("div","symbol-turns");
      turns.append(...ANGLES.map(angle=>realSize(pos,angle,angle+"°")));
      frame.append(turns,element("p","symbol-example",example.textContent ?? "")); themes.append(frame);
    }
  }
  expanded.addEventListener("toggle",drawThemes);
  function renderPreview() {
    const t = edit.type, letters = { ...drawing.naming.letters,[t.id]:t.letters };
    example.textContent = exampleName({ ...drawing,naming:{ ...drawing.naming,letters } },t.id,drawing.doc);
    overview.replaceChildren(...(t.positions?.length ? t.positions : [undefined]).map(p=>realSize(p,0,p?.name ?? "")));
    drawThemes();
  }
  return { node,message,scroll,copySelection,renderFields,updateLabels,renderChecks,renderPreview,
    get fieldError() { return fieldError; },get keep() { return keep; } };
}
