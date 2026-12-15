import type { Section } from "../core/model";
import { findLine } from "../core/model";
import { portName, sectionLayout } from "../core/section";
import { findFluid } from "../core/names";
import { wayKey } from "../core/section-ports";
import { pageWays } from "./flow-actions";
import type { App } from "./app";
import { button, element } from "./dom";
import { assignMembers, collapseSections, makeSection, selectedOutline, ungroup, updateSection } from "./section-actions";
import { duplicateSection } from "./clipboard";

function action(label: string, run: () => void) {
  const control = button("btn wide",label);
  control.addEventListener("click",run);
  return control;
}

export function sectionTools(app: App) {
  const node = element("section","section-controls");
  if (app.focus) return node;
  const note = selectedOutline(app), parts = app.selected().parts;
  const sections = app.doc.sections ?? [];
  if (note) {
    const existing = sections.find(s => s.outline === note.id);
    if (existing) node.append(action(existing.name,() => app.select([existing.id])),
      action(existing.collapsed ? "Open sub-schematic" : "Collapse sub-schematic",() => collapseSections(app,!existing.collapsed,existing.id)));
    else node.append(action("Make sub-schematic from this outline",() => makeSection(app)));
  } else if (parts.length) {
    if (sections.length) {
      const label = element("label","","Sub-schematic"), select = element("select","field");
      select.setAttribute("aria-label","Sub-schematic");
      const owners = new Set(parts.map(id => sections.find(s => s.members.includes(id))?.id ?? ""));
      if (owners.size > 1) select.add(new Option("Several sub-schematics","mixed",true,true));
      select.add(new Option("None",""));
      for (const s of sections) select.add(new Option(s.name,s.id));
      if (owners.size === 1) select.value = [...owners][0]!;
      select.addEventListener("change",() => assignMembers(app,select.value));
      label.append(select); node.append(label);
      const owner = owners.size === 1 && sections.find(s => owners.has(s.id));
      if (owner) node.append(action("Sub-schematic properties",() => app.select([owner.id])),
        action("Collapse sub-schematic",() => collapseSections(app,true,owner.id)));
    }
    if (parts.every(id => !sections.some(s => s.members.includes(id)))) node.append(action("Make sub-schematic",() => makeSection(app)));
  }
  return node;
}

const sides = [["-1,0","Left side","top"],["1,0","Right side","top"],["0,-1","Top","left"],["0,1","Bottom","left"]] as const;

/** Where each port is on the box and which way its fluid goes, such as "Left side, water enters". */
function portTexts(app: App, section: Section) {
  const {ports} = sectionLayout(app.doc).sections.get(section.id)!, ways = pageWays(app,true);
  return sides.flatMap(([direction,side,start]) => {
    const row = ports.filter(p => p.direction.join() === direction);
    return row.map(({name},i) => {
      const way = ways.get(wayKey(section.id,name)), fluid = findFluid(app.fluids,findLine(app.doc,name)?.fluid)?.name ?? "Fluid";
      const place = row.length > 1 ? `${side}, ${i+1} of ${row.length} from the ${start}` : side;
      return {line:name,text:place+(way ? `, ${fluid.toLowerCase()} ${way === "in" ? "enters" : "leaves"}` : "")};
    });
  });
}

export function sectionPanel(app: App, section: Section) {
  const node = element("section","section-controls");
  function field(key: string,label: string, value: string, run: (v: string) => void) {
    const row = element("label","",label), input = element("input","field");
    input.dataset.section = section.id;
    input.dataset.key = key;
    input.defaultValue = value;
    input.addEventListener("keydown",e => { if (e.key === "Enter") input.blur(); });
    input.addEventListener("change",() => {
      if (key === "name" && !input.value.trim()) { input.value = value; app.message("Give the sub-schematic a name."); return; }
      run(input.value.trim());
    });
    row.append(input); node.append(row);
    return row;
  }
  const change = (patch: Partial<Section>) => app.commit(updateSection(app.doc,section.id,patch),[section.id]);
  field("name","Name",section.name,name => change({name}));
  if (app.focus === null) node.append(action("Edit in new tab",() => app.editSection?.(section.id)));
  node.append(action(section.collapsed ? "Open sub-schematic" : "Collapse sub-schematic",() => collapseSections(app,!section.collapsed,section.id)));
  const ports = portTexts(app,section);
  if (ports.length) node.append(element("h4","",ports.length === 1 ? "Port name" : "Port names"));
  for (const {line,text} of ports) {
    const row = field("port-"+line,text,portName(section,line) ?? "",name => {
      const portNames = {...app.doc.sections?.find(s => s.id === section.id)?.portNames};
      if (name) portNames[line] = name; else delete portNames[line];
      change({portNames});
    });
    row.title = "The name shows in the box when the sub-schematic is collapsed.";
    // The pipe of the port lights up, so that the user sees which port this is.
    const light = (on: boolean) => { app.hover = on ? line : null; app.invalidate(); };
    for (const [event,on] of [["pointerenter",true],["pointerleave",false],["focusin",true],["focusout",false]] as const)
      row.addEventListener(event,() => light(on));
  }
  node.append(action("Duplicate sub-schematic",() => { duplicateSection(app); }),action("Ungroup",() => ungroup(app,section)));
  return node;
}
