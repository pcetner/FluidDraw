import type { Document, End, Section } from "../core/model";
import { linesAt, sameEnd } from "../core/connect";
import { portName, sectionLayout } from "../core/section";
import { partNames } from "../core/names";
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
  const note = selectedOutline(app), parts = app.selected().parts;
  const sections = app.doc.sections ?? [];
  if (note) {
    const existing = sections.find(s => s.outline === note.id);
    if (existing) node.append(action(existing.name,() => app.select([existing.id])),
      action(existing.collapsed ? "Open section" : "Collapse section",() => collapseSections(app,!existing.collapsed,existing.id)));
    else node.append(action("Make section from this outline",() => makeSection(app)));
  } else if (parts.length) {
    if (sections.length) {
      const label = element("label","","Section"), select = element("select","field");
      select.setAttribute("aria-label","Section");
      const owners = new Set(parts.map(id => sections.find(s => s.members.includes(id))?.id ?? ""));
      if (owners.size > 1) select.add(new Option("Several sections","mixed",true,true));
      select.add(new Option("None",""));
      for (const s of sections) select.add(new Option(s.name,s.id));
      if (owners.size === 1) select.value = [...owners][0]!;
      select.addEventListener("change",() => assignMembers(app,select.value));
      label.append(select); node.append(label);
      const owner = owners.size === 1 && sections.find(s => owners.has(s.id));
      if (owner) node.append(action("Section properties",() => app.select([owner.id])),
        action("Collapse section",() => collapseSections(app,true,owner.id)));
    }
    if (parts.every(id => !sections.some(s => s.members.includes(id)))) node.append(action("Make section",() => makeSection(app)));
  }
  return node;
}

function connected(doc: Document, start: End, boundary: string, names: ReadonlyMap<string,string>) {
  const queue = [start], visited = new Set([boundary]), labels = new Set<string>();
  while (queue.length) {
    const e = queue.pop()!;
    if ("part" in e) labels.add((names.get(e.part) ?? e.part)+" ("+e.port+")");
    else if ("point" in e) labels.add(e.use ?? "Loose end");
    else for (const l of linesAt(doc,e)) {
      if (visited.has(l.id)) continue;
      visited.add(l.id); queue.push(sameEnd(l.from,e) ? l.to : l.from);
    }
  }
  return [...labels].join(", ") || "Junction";
}

export function sectionPanel(app: App, section: Section) {
  const node = element("section","section-controls"), names = partNames(app.doc,app.names);
  function field(key: string,label: string, value: string, run: (v: string) => void) {
    const row = element("label","",label), input = element("input","field");
    input.dataset.section = section.id;
    input.dataset.key = key;
    input.defaultValue = value;
    input.addEventListener("keydown",e => { if (e.key === "Enter") input.blur(); });
    input.addEventListener("change",() => {
      if (label === "Section name" && !input.value.trim()) { input.value = value; app.message("Give the section a name."); return; }
      run(input.value.trim());
    });
    row.append(input); node.append(row);
  }
  const change = (patch: Partial<Section>) => app.commit(updateSection(app.doc,section.id,patch),[section.id]);
  field("name","Section name",section.name,name => change({name}));
  node.append(action(section.collapsed ? "Open section" : "Collapse section",() => collapseSections(app,!section.collapsed,section.id)));
  const {boundary} = sectionLayout(app.doc).sections.get(section.id)!;
  if (boundary.length) node.append(element("h4","","Ports"),element("p","note","Each port serves one pipe. Connect to the pipe to add a branch."));
  for (const {line,which} of boundary) {
    const other = which === "from" ? line.to : line.from;
    field("port-"+line.id,connected(app.doc,line[which],line.id,names)+" to "+connected(app.doc,other,line.id,names),portName(section,line.id) ?? "",name => {
      const portNames = {...app.doc.sections?.find(s => s.id === section.id)?.portNames};
      if (name) portNames[line.id] = name; else delete portNames[line.id];
      change({portNames});
    });
  }
  node.append(action("Duplicate section",() => { duplicateSection(app); }),action("Ungroup",() => ungroup(app,section)));
  return node;
}
