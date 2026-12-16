import type { Document, Section } from "../core/model";
import { permanentId } from "../core/model";
import { partsInOutline, sectionLayout, withSections } from "../core/section";
import { problems } from "../core/problems";
import type { App } from "./app";

export function selectedSection(app: App) {
  return app.selection.size === 1 ? app.doc.sections?.find(s => app.selection.has(s.id)) : undefined;
}

export function selectedOutline(app: App) {
  return app.selection.size === 1 ? app.doc.notes?.find(n => n.kind === "rectangle" && app.selection.has(n.id)) : undefined;
}

export function updateSection(doc: Document, id: string, change: Partial<Section>) {
  return withSections(doc,(doc.sections ?? []).map(s => s.id === id ? {...s,...change} : s));
}

export function makeSection(app: App) {
  if (app.focus) { app.message("A sub-schematic cannot contain another sub-schematic."); return; }
  const note = selectedOutline(app), sections = app.doc.sections ?? [];
  const existing = note && sections.find(s => s.outline === note.id);
  if (existing) { app.select([existing.id]); return; }
  const occupied = new Set(sections.flatMap(s => s.members));
  const members = note ? partsInOutline(app.doc,note.id) : app.selected().parts;
  if (members.some(id => occupied.has(id))) { app.message("Some of these parts already belong to a sub-schematic. Change their sub-schematic in the properties panel."); return; }
  if (!members.length) { app.message("Choose ungrouped parts or a rectangle that contains them."); return; }
  const id = "group-"+permanentId(), name = note?.text.trim() || "Sub-schematic " + (sections.length+1);
  app.commit(withSections(app.doc,[...sections,{id,name,members,collapsed:false,...(note && {outline:note.id})}]),[id]);
}

export function collapseSections(app: App, collapsed: boolean, id?: string) {
  const sections = app.doc.sections ?? [], changed = sections.filter(s => (!id || s.id === id) && s.collapsed !== collapsed);
  if (!changed.length) return;
  app.commit(withSections(app.doc,sections.map(s => changed.includes(s) ? {...s,collapsed} : s),app.names),id ? [id] : app.selection);
  app.keepSelectionView = true;
  if (!collapsed) {
    const owner = sectionLayout(app.doc).owner, opened = new Set(changed.map(s => s.id));
    const overlap = problems(app.file()).find(p => p.kind === "overlap" && p.items.some(i => opened.has(owner.get(i.id)!))
      && new Set(p.items.map(i => owner.get(i.id))).size > 1);
    if (overlap) app.message(overlap.message);
  }
}

export function assignMembers(app: App, id: string) {
  const parts = new Set(app.selected().parts);
  const sections = (app.doc.sections ?? []).flatMap(s => {
    const members = s.members.filter(p => !parts.has(p));
    if (s.id === id) members.push(...parts);
    return members.length ? [{...s,members}] : [];
  });
  app.commit(withSections(app.doc,sections,app.names));
}

export function ungroup(app: App, section: Section) {
  app.commit(withSections(app.doc,app.doc.sections!.filter(s => s.id !== section.id),app.names),section.members);
  app.keepSelectionView = true;
}

export function revealItem(app: App,id: string) {
  if (app.focus || !app.doc.sections?.some(s => s.collapsed)) return false;
  const layout = sectionLayout(app.doc), section = layout.sections.get(layout.owner.get(id)!);
  if (!section?.section.collapsed) return false;
  // A saved child is read-only. Show its section without changing the revision.
  if (app.childPath.length) app.setFocus(section.section.id);
  else collapseSections(app,false,section.section.id);
  return true;
}
