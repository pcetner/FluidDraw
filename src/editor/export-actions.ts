import { exportDrawing, formats, fluidSystems, type Format } from "../core/export";
import { uses } from "../core/child";
import { childLink } from "../core/model";
import type { Schematic } from "../core/file";
import { pdfExport } from "../core/export/pdf";
import { flowOf } from "../core/flow";
import { renderSvg } from "../core/svg";
import type { UnitSystem } from "../core/units";
import type { App } from "./app";
import { button, element } from "./dom";
import { fileName } from "./drawings";
import { menuLine, openWindow, type Menu } from "./overlay-ui";

/** True if the drawing, or a drawing in it, has a collapsed section. */
const hasCollapsed = (file: Schematic): boolean => !!file.doc.sections?.some(s => s.collapsed)
  || uses(file).some(use => use[childLink].display === "in-place" && hasCollapsed(use[childLink].copy));

type Download = (name: string, content: BlobPart, mime: string) => void;

function resultWindow(name: string, notes: string[]) {
  const messages = notes.length ? notes : ["Nothing was left out or replaced."];
  const list = element("ol", "problems");
  for (const text of messages) list.append(element("li", "", text));
  const copy = button("btn", "Copy the list"), close = button("btn main", "Close");
  const win = openWindow({title: "Export result", width: 540,
    body: [element("p", "", 'Downloaded "' + name + '".'), list], footer: [copy, close]});
  win.node.classList.add("file-problems");
  copy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(messages.join("\n")); copy.textContent = "Copied"; }
    catch {
      const field = element("textarea", "field");
      field.readOnly = true;
      field.value = messages.join("\n");
      field.setAttribute("aria-label", "Select and copy the export list");
      list.replaceChildren(field);
      field.focus();
      field.select();
      copy.textContent = "Press Ctrl+C to copy";
    }
  });
  close.addEventListener("click", () => win.close());
}

function select(parent: HTMLElement, label: string, choices: readonly {id: string; name: string}[], current?: string) {
  const row = element("label", "property-field", label), field = element("select", "field");
  field.setAttribute("aria-label", label);
  for (const choice of choices) field.add(new Option(choice.name, choice.id));
  if (current !== undefined) field.value = current;
  row.append(field);
  parent.append(row);
  return field;
}

function check(parent: HTMLElement, label: string, checked: boolean) {
  const row = element("div"), text = element("label"), field = element("input");
  field.type = "checkbox";
  field.checked = checked;
  text.append(field, " ", label);
  row.append(text);
  parent.append(row);
  return field;
}

function unitSelect(parent: HTMLElement, defaultLabel: string) {
  return select(parent, "Units", [{id: "", name: defaultLabel}, {id: "US", name: "US"}, {id: "metric", name: "Metric"}]);
}

function selectedUnits(field?: HTMLSelectElement): UnitSystem | undefined {
  const value = field?.value;
  return value === "US" || value === "metric" ? value : undefined;
}

function pictureOptions(body: HTMLElement, file: Schematic, showFlow: boolean) {
  const units = unitSelect(body, "As entered");
  const flow = check(body, "Show flow arrows", showFlow);
  const sections = hasCollapsed(file) ? check(body, "Show the parts of collapsed sub-schematics", false) : undefined;
  return () => ({units: selectedUnits(units), flow: flow.checked, sections: sections?.checked ? "open" : "saved"} as const);
}

function optionsWindow(file: Schematic, shown: string, format: Format, save: Download) {
  const body = element("div", "drawing-properties"), download = button("btn main", "Download");
  const state = select(body, "State", file.states, shown);
  let system: HTMLSelectElement | undefined;
  let units: HTMLSelectElement | undefined;
  if (format === "epanet") {
    const systems = fluidSystems(file), water = systems.filter(s => s.water);
    if (systems.length > 1 && water.length) {
      const choices = water.map(s => ({id: s.id, name: s.label}));
      if (water.length > 1) choices.unshift({id: "", name: "Choose a water system"});
      system = select(body, "Water system", choices);
      download.disabled = !system.value;
      system.addEventListener("change", () => { download.disabled = !system!.value; });
    }
    units = unitSelect(body, "From the drawing");
    if (!water.length) {
      body.append(element("p", "", "EPANET needs water lines. This drawing has " + (systems.map(s => s.label).join(", ") || "no fluid systems") + "."));
      download.disabled = true;
    }
  }
  const win = openWindow({title: formats[format].label, width: 420, body: [body], footer: [download]});
  download.addEventListener("click", () => {
    try {
      const result = exportDrawing(file, format, {state: state.value, system: system?.value, units: selectedUnits(units)});
      const name = fileName(file.title, formats[format].extension);
      save(name, result.text, formats[format].mime);
      win.close();
      resultWindow(name, result.notes);
    } catch (error) {
      body.append(element("p", "warn", (error as Error).message));
    }
  });
}

function pdfWindow(file: Schematic, showFlow: boolean, save: Download) {
  const body = element("div", "drawing-properties"), download = button("btn main", "Download");
  const paper = select(body, "Paper size", [
    {id: "letter", name: "Letter, landscape"}, {id: "tabloid", name: "Tabloid, landscape"},
  ]);
  const key = "fluiddraw-pdf-paper";
  try { if (localStorage.getItem(key) === "tabloid") paper.value = "tabloid"; } catch { /* Use Letter. */ }
  const states = element("fieldset", "pdf-states"), legend = element("legend", "", "Drawing states");
  states.append(legend);
  body.append(states);
  const checks = file.states.map(s => check(states, s.name, true));
  states.addEventListener("change", () => { download.disabled = !checks.some(c => c.checked); });
  const options = pictureOptions(body, file, showFlow);
  const win = openWindow({title: "PDF", width: 420, body: [body], footer: [download]});
  download.addEventListener("click", () => {
    try {
      const result = pdfExport(file, {date: new Date(), paper: paper.value === "tabloid" ? "tabloid" : "letter",
        states: file.states.filter((_,i) => checks[i]!.checked).map(s => s.id), ...options()});
      const name = fileName(file.title, ".pdf");
      save(name, result.bytes, "application/pdf");
      try { localStorage.setItem(key, paper.value); } catch { /* Storage can be unavailable. */ }
      win.close();
      resultWindow(name, result.notes);
    } catch (error) { body.append(element("p", "warn", (error as Error).message)); }
  });
}

function svgWindow(file: Schematic, shown: string, showFlow: boolean, save: Download) {
  const body = element("div", "drawing-properties"), download = button("btn main", "Download");
  const state = select(body, "State", file.states, shown);
  const theme = select(body, "Theme", [{id: "light", name: "Light"}, {id: "dark", name: "Dark"}]);
  const options = pictureOptions(body, file, showFlow);
  const win = openWindow({title: "SVG picture", width: 420, body: [body], footer: [download]});
  download.addEventListener("click", () => {
    try {
      const {units, flow, sections} = options();
      const svg = renderSvg(file, state.value, theme.value === "dark" ? "dark" : "light", units, undefined,
        flow ? flowOf(file, state.value) : undefined, sections);
      save(fileName(file.title, ".svg"), svg, "image/svg+xml");
      win.close();
    } catch (error) { body.append(element("p", "warn", (error as Error).message)); }
  });
}

export function exchangeMenu(node: HTMLElement, menu: Menu, app: App, save: Download) {
  node.append(element("hr"));
  const pdf = menuLine("PDF");
  pdf.addEventListener("click", () => { menu.close(true); pdfWindow(app.file(), app.showFlow, save); });
  const svg = menuLine("SVG picture");
  svg.addEventListener("click", () => { menu.close(true); svgWindow(app.file(), app.stateId, app.showFlow, save); });
  node.append(pdf, svg);
  for (const format of Object.keys(formats) as Format[]) {
    const item = menuLine(formats[format].label);
    item.addEventListener("click", () => { menu.close(true); optionsWindow(app.file(), app.stateId, format, save); });
    node.append(item);
  }
}

