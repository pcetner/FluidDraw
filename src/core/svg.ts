import { drawNote, drawingTextWidth } from "./notes";
import { childLink } from "./model";
import { childOrigin, childState, childType, isUse, parentPorts } from "./child";
import type { Use } from "./child";
import type { Schematic } from "./file";
import type { Vec } from "./model";
import { partBounds, rectOf, grow, rotate, turn } from "./geometry";
import { lineRoute } from "./route";
import { findFluid, fluidColor, partFluid, partNames } from "./names";
import { partType, findPosition, symbolOf } from "./parts";
import { fillOf, isDrawn } from "./shapes";
import { shapeAttributes, pointList, upright } from "./symbol-svg";
import { positionOf } from "./states";
import { stateRef } from "./references";
import { linesAt, looseEnds } from "./connect";
import { falseConnections } from "./check";
import { nameSize, wantedNames } from "./labels";
import { drawingLabels } from "./capacity-labels";
import type { DisplayChoice } from "./units";
import tokens from "../shared/tokens.css?raw";

function escape(text: string): string {
  return text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "\ufffd")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function element(tag: string, attrs: Record<string, string | number>, content = "") {
  const attributes = Object.entries(attrs).map(([k, v]) => ` ${k}="${escape(String(v))}"`).join("");
  return `<${tag}${attributes}>${content}</${tag}>`;
}

// Resolve the page's color tokens to literal presentation attributes. Standalone
// viewers do not need the page stylesheet, downloadable fonts, or CSS variables.
export function palette(theme: "dark" | "light") {
  const colors = new Map<string, string>();
  for (const block of tokens.matchAll(/:root(\[data-theme="light"\])?\s*\{([^}]+)\}/g)) {
    if (block[1] && theme === "dark") continue;
    for (const match of block[2]!.matchAll(/--([\w-]+):\s*(#[a-f0-9]+)\s*;/gi)) colors.set(match[1]!, match[2]!);
  }
  return (key: string) => {
    const value = colors.get(key);
    if (!value) throw new Error(`The page theme is missing its "${key}" color.`);
    return value;
  };
}

interface ChildView { path: string; selected?: string; showNames?: boolean; scale?: number; units?: DisplayChoice }

export function childDetails(use: Use, state: string, theme: "light" | "dark", view: ChildView): string {
  const link = use[childLink], copy = link.copy, type = childType(use);
  const color = palette(theme), size = nameSize(view.scale ?? 1);
  function title(text: string, y: number, bold: boolean) {
    const at: Vec = link.display === "block" ? rotate([0,y],turn(0,-use.angle)) : [(type.bounds.x0+type.bounds.x1)/2,y];
    return element("text", {x:at[0], y:at[1], dy:"0.36em", "text-anchor":"middle", "font-size":size,
      "font-weight":bold ? 600 : 400, fill:color(bold ? "ink" : "ink-2"), stroke:"none", transform:upright(at,use.angle)},escape(text));
  }
  if (link.display === "block") return [title(use.name!, -18,true), title(copy.title,0,false),
    title("Revision "+link.revision,18,false)].join("");
  const origin = childOrigin(copy), ports = parentPorts(copy.doc);
  const pipes = ports.map((p,i) => {
    const connector = p.connector && copy.doc.parts.find(part => part.id === p.connector);
    const fluid = connector ? partFluid(copy.doc,connector) : copy.doc.lines.find(l => l.id === p.line)?.fluid;
    const stroke = fluidColor(findFluid(copy.fluids,fluid),color("water"),color("air")) ?? color("ink");
    return element("polyline",{points:pointList([type.ports[i]!.at,[p.at[0]-origin[0],p.at[1]-origin[1]]]),
      fill:"none", stroke, "stroke-width":2});
  });
  return pipes.join("") + element("g", {transform:"translate("+(-origin[0])+" "+(-origin[1])+")","data-child":use.id},
    renderSvg(copy,childState(use,state),theme,view.units,view)) + title(use.name!,type.bounds.y0+size,true);
}

export function renderSvg(file: Schematic, stateName = file.states[0]!.id, theme: "light" | "dark" = "light",
  units: DisplayChoice = "as typed", inside?: ChildView): string {
  const state = stateRef(file, stateName), {doc} = file, color = palette(theme);
  const wire = (id?: string) => fluidColor(findFluid(file.fluids, id), color("water"), color("air"),color) ?? color("ink");
  const nodes: string[] = [], marks: string[] = [], points: Vec[] = [];
  const dot = (at: Vec, r: number, fill: string, stroke: string, width: number) =>
    element("circle", {cx: at[0], cy: at[1], r, fill, stroke, "stroke-width": width});
  for (const line of doc.lines) {
    const route = lineRoute(doc, line);
    for (const pt of route) points.push(pt);
    nodes.push(element("polyline", {points: pointList(route), fill: "none", stroke: wire(line.fluid), "stroke-width": 2}));
  }
  const names = new Map(partNames(doc,file)), size = nameSize(inside?.scale ?? 1);
  for (const p of doc.parts) if (isUse(p)) names.delete(p.id);
  const wanted = wantedNames(doc, inside?.showNames===false ? null : names, size, drawingTextWidth);
  for (const part of doc.parts) {
    const b = partBounds(part, doc), type = partType(part, doc);
    points.push([b.x0, b.y0], [b.x1, b.y1]);
    const placed = positionOf(file.states, state.id, part, doc), pos = placed?.position;
    const role = pos && findPosition(part.type, pos, doc)?.role;
    const fills = {go: color("go-fill"), stop: color("stop-fill"), body: color(role && role !== "none" ? role + "-fill" : "paper"), panel: color("paper"), ink: color("ink"), text: color("ink"), none: "none"};
    const shapes = symbolOf(type, file.style).shapes.filter((s) => isDrawn(s, type, pos)).map((s) =>
      element(s.kind, {...shapeAttributes(s, part.angle), fill: fills[fillOf(s, pos)],
        ...(s.kind === "text" && {stroke: "none", "font-weight": 600}),
        ...(s.dash && {"stroke-dasharray": "3.6 3.6", "stroke-linecap": "butt"})},
      s.kind === "text" ? escape(s.text) : ""));
    const path = (inside?.path ?? "")+part.id;
    if (isUse(part)) shapes.push(childDetails(part,state.id,theme,{...inside,units,path:path+"/"}));
    if (inside?.selected===path) {
      const b=type.bounds;
      shapes.push(element("rect",{x:b.x0-4,y:b.y0-4,width:b.x1-b.x0+8,height:b.y1-b.y0+8,fill:"none",stroke:color("sand"),"stroke-width":3}));
    }
    nodes.push(element("g", {"data-part-path":path,transform: `translate(${part.at.join(" ")}) rotate(${part.angle})`, stroke: color("ink"), "stroke-width": 1.8}, shapes.join("")));
    if (placed?.set && state !== file.states[0]) marks.push(dot([b.x1+3, b.y0-3], 3, color("ink-2"), color("paper"), 1.5));
  }
  for (const {text, box, kind} of drawingLabels(doc,wanted,file.style,size,units)) {
    points.push([box.x0, box.y0], [box.x1, box.y1]);
    marks.push(element("text", {x: (box.x0+box.x1)/2, y: (box.y0+box.y1)/2, dy: "0.36em", "text-anchor": "middle",
      ...(kind === "capacity" && {textLength:box.x1-box.x0,lengthAdjust:"spacingAndGlyphs"}),
      "font-size": size, fill: color("ink-2"), stroke: color("paper"), "stroke-width": 3, "paint-order": "stroke"}, escape(text)));
  }
  for (const j of doc.junctions) {
    const lines = linesAt(doc, {junction: j.id}), ink = wire(lines.find((l) => l.fluid)?.fluid);
    marks.push(lines.length >= 3 ? dot(j.at, 3.2, ink, "none", 0) : dot(j.at, 4, color("paper"), ink, 1.5));
  }
  for (const end of looseEnds(doc)) {
    const point=doc.lines.find(l=>l.id===end.line)![end.which];
    marks.push("point" in point && point.parentPort ? dot(end.at,3,color("ink"),"none",0) : dot(end.at,5,color("change"),color("paper"),1.5));
  }
  for (const flaw of falseConnections(doc)) marks.push(dot(flaw.at, 9, "none", color("stop"), 2));
  const back: string[] = [], front: string[] = [];
  for (const note of doc.notes ?? []) {
    points.push(note.at,[note.at[0]+note.width,note.at[1]+note.height]);
    (note.layer === "back" ? back : front).push(...drawNote(note,color("ink"),color).map(n => element(n.tag,n.attrs,escape(n.text ?? ""))));
  }
  if (inside) return [...back,...nodes,...marks,...front].join("\n");
  const b = grow(rectOf(points.length ? points : [[0, 0], [120, 80]]), 24);
  const width = b.x1-b.x0, height = b.y1-b.y0;
  return element("svg", {xmlns: "http://www.w3.org/2000/svg", width, height, viewBox: [b.x0, b.y0, width, height].join(" "),
    "font-family": "Arial, Helvetica, sans-serif", "stroke-linejoin": "round", "stroke-linecap": "round"},
    [element("title", {}, escape(file.title + " — " + state.name)),
      element("rect", {x: b.x0, y: b.y0, width, height, fill: color("paper")}), ...back, ...nodes, ...marks, ...front].join("\n")) + "\n";
}
