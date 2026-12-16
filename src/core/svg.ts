import { fold, sectionLayout, isSectionBox, visibleFootprint } from "./section";
import { boxDrawing, openOutline } from "./section-drawing";
import { portWays } from "./section-ports";
import { drawNote, drawingTextWidth } from "./notes";
import { childLink } from "./model";
import { flowOf, type FlowResult } from "./flow";
import { flowRates, hasFlowRates } from "./flow-rates";
import { partStreams } from "./part-flow";
import { flowLabels } from "./flow-labels";
import { drawnLine } from "./crossings";
import { alongFlow, arrowSize, flowArrows, flowLine } from "./flow-marks";
import { childOrigin, childState, childType, isUse, parentPorts } from "./child";
import type { Use } from "./child";
import type { Schematic } from "./file";
import type { Angle, Document, Part, Vec } from "./model";
import { parentEnds } from "./child-geometry";
import { endTriangle, partBounds, rectOf, grow, rotate, turn } from "./geometry";
import { lineRoute } from "./route";
import { turnedDocument } from "./turned";
import { findFluid, fluidColor, partFluid, partNames } from "./names";
import { partType, findPosition, symbolOf } from "./parts";
import { fillOf, isDrawn } from "./shapes";
import { shapeAttributes, pointList, upright } from "./symbol-svg";
import { levelEntry, levelsIn, positionOf } from "./states";
import { tankInterior, liquidColor } from "./tank-level-geometry";
import { endLevel } from "./levels";
import { MARK_R, markPlace, stateMarks } from "./state-marks";
import type { Level } from "./levels";
import { stateRef } from "./references";
import { linesAt, looseEnds } from "./connect";
import { visibleFalseConnections } from "./check";
import { labelRows, nameSize, wantedNames } from "./labels";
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

/** The water of a tank. `liveState` is there on the page, where the surface moves and the style rules of the symbol apply. */
export function tankLevelSvg(inside: NonNullable<ReturnType<typeof tankInterior>>, path: string, angle: Angle,
  value: Level, liquid: string, liveState?: string, paper = "var(--paper)"): string {
  const {shell,bounds:b} = inside, height = b.y1-b.y0, width = b.x1-b.x0, live = liveState !== undefined;
  const id = "tank-clip-"+path.replaceAll("/","."), percent = endLevel(value);
  const water = element("rect",{x:b.x0,y:0,width,height:live ? height : height*percent/100,fill:liquid,opacity:0.32,...(live ? {style:"stroke:none"} : {stroke:"none"})}) +
    element("line",{x1:b.x0,x2:b.x1,y1:0,y2:0,...(live ? {style:"stroke:"+paper+";stroke-width:2.8"} : {stroke:paper,"stroke-width":2.8})}) +
    element("line",{x1:b.x0,x2:b.x1,y1:0,y2:0,...(live ? {style:"stroke:"+liquid+";stroke-width:1.2"} : {stroke:liquid,"stroke-width":1.2}),opacity:0.92});
  const surface = live || percent ? element("g",{...(percent === 0 && {visibility:"hidden"}),transform:`translate(0 ${b.y1-height*percent/100})`,
    ...(live && {"data-level-path":path,"data-level-state":liveState,"data-level-value":JSON.stringify(value),
      "data-level-bottom":b.y1,"data-level-height":height,"data-level-percent":percent})},water) : "";
  return element("g",live ? {class:"tank-level","pointer-events":"none"} : {},
    element("clipPath",{id},element(shell.kind,shapeAttributes(shell,0)))+element("g",{"clip-path":"url(#"+id+")"},
      element("g",{transform:"rotate("+(-angle)+")"},surface)) +
    element(shell.kind,{...shapeAttributes(shell,0),fill:"none",...(live ? {style:"stroke:"+paper+";stroke-width:3.8"} : {stroke:paper,"stroke-width":3.8})}) +
    element(shell.kind,{...shapeAttributes(shell,0),fill:"none"}));
}

interface ChildView { paper?: string; angle?: Angle; path: string; selected?: string; showNames?: boolean; scale?: number; labelFactor?: number; units?: DisplayChoice; joined?: string[]; flow?: FlowResult | undefined; moving?: boolean; sections?: "open" | "saved" }

export function joinedEndMarks(doc:Document, use:Use): string[] {
  if (use[childLink].display==="block") return [];
  return parentEnds(use[childLink].copy.doc).filter(p=>p.use && linesAt(doc,{part:use.id,port:p.id}).length).map(p=>p.id);
}

export function childDetails(use: Use, state: string, theme: "light" | "dark", view: ChildView): string {
  const link = use[childLink], copy = link.copy, type = childType(use);
  const color = palette(theme), size = nameSize(view.scale ?? 1,view.labelFactor);
  const total = turn(use.angle,view.angle ?? 0);
  function title(text: string, y: number, bold: boolean) {
    const at: Vec = link.display === "block" ? rotate([0,y],turn(0,-total)) : [(type.bounds.x0+type.bounds.x1)/2,y];
    return element("text", {x:at[0], y:at[1], dy:"0.36em", "text-anchor":"middle", "font-size":size,
      "font-weight":bold ? 600 : 400, fill:color(bold ? "ink" : "ink-2"), stroke:"none", transform:upright(at,total)},escape(text));
  }
  const spacing = 18*(view.labelFactor ?? 1);
  if (link.display === "block") return [title(use.name!, -spacing,true), title(copy.title,0,false),
    title("Revision "+link.revision,spacing,false)].join("");
  const origin = childOrigin(copy), ports = parentPorts(copy.doc);
  const pipes = ports.map((p,i) => {
    const connector = p.connector && copy.doc.parts.find(part => part.id === p.connector);
    const fluid = connector ? partFluid(copy.doc,connector) : copy.doc.lines.find(l => l.id === p.line)?.fluid;
    const stroke = fluidColor(findFluid(copy.fluids,fluid),color("water"),color("air"),color) ?? color("ink");
    return element("polyline",{points:pointList([type.ports[i]!.at,[p.at[0]-origin[0],p.at[1]-origin[1]]]),
      fill:"none", stroke, "stroke-width":2, ...(view.flow && p.line && flowLine(view.flow.lines[view.path+p.line],color("control")))});
  });
  return pipes.join("") + element("g", {transform:"translate("+(-origin[0])+" "+(-origin[1])+")","data-child":use.id},
    renderSvg(copy,childState(use,state),theme,view.units,{...view,angle:total})) + title(use.name!,type.bounds.y0+size,true);
}

export function symbolElements(file: Schematic, part: Part, pos: string | undefined, color: ReturnType<typeof palette>, angle: Angle = part.angle,
  level?: {value: Level; path: string; liveState: string | undefined}) {
  const type = partType(part, file.doc);
  const role = pos && findPosition(part.type, pos, file.doc)?.role;
  const fills = {go: color("go-fill"), stop: color("stop-fill"), body: color(role && role !== "none" ? role + "-fill" : "paper"), panel: color("paper"), ink: color("ink"), text: color("ink"), none: "none"};
  const interior = level && tankInterior(part,type,file.style,file.doc,angle);
  return symbolOf(type, file.style).shapes.flatMap((s,i) => {
    if (!isDrawn(s,type,pos) || i === interior?.decoration) return [];
    const shell = interior?.shellIndex === i;
    const drawn = element(s.kind, {...shapeAttributes(s, angle), fill: fills[fillOf(s, pos)], ...(shell && {stroke:"none"}),
      ...(s.kind === "text" && {stroke: "none", "font-weight": 600})}, s.kind === "text" ? escape(s.text) : "");
    return shell ? [drawn,tankLevelSvg(interior,level!.path,angle,level!.value,liquidColor(file.doc,part,type,file.fluids,color),level!.liveState,color("paper"))] : [drawn];
  });
}

export function renderSvg(file: Schematic, stateName = file.states[0]!.id, theme: "light" | "dark" = "light",
  units: DisplayChoice = "as typed", inside?: ChildView, flow = inside?.flow, sections: "open" | "saved" = inside?.sections ?? "saved"): string {
  const state = stateRef(file, stateName), doc = sections === "open" ? file.doc : fold(file.doc), themed = palette(theme);
  const color = (key: string) => key === "paper" ? inside?.paper ?? (!inside && theme === "light" ? "#ffffff" : themed(key)) : themed(key);
  const levels = levelsIn(file.states,state.id);
  const wire = (id?: string) => fluidColor(findFluid(file.fluids, id), color("water"), color("air"),color) ?? color("ink");
  const ways = doc === file.doc ? new Map() : portWays(file,line => file.states.map(({id}) =>
    id === state.id && inside && flow ? flow.lines[inside.path+line] : flowOf(file,id).lines[line]));
  const nodes: string[] = [], marks: string[] = [], points: Vec[] = [];
  const dot = (at: Vec, r: number, fill: string, stroke: string, width: number) =>
    element("circle", {cx: at[0], cy: at[1], r, fill, stroke, "stroke-width": width});
  for (const line of doc.lines) {
    const {points: route, straights} = drawnLine(doc, line);
    for (const pt of route) points.push(pt);
    const direction = flow?.lines[(inside?.path ?? "")+line.id], stroke = wire(line.fluid);
    nodes.push(element("polyline", {points: pointList(route), fill: "none", stroke, "stroke-width": 2, ...flowLine(direction,color("control"))}));
    const arrows = flowArrows(straights, direction, arrowSize(inside?.scale ?? 1));
    if (arrows.length && inside?.moving) nodes.push(element("polyline", {points: pointList(alongFlow(route, direction)), class: "flow-beads"}));
    for (const arrow of arrows) nodes.push(element("polygon", {points: pointList(arrow), fill: stroke, stroke: color("paper"), "stroke-width": 0.8}));
  }
  const names = new Map(partNames(file.doc,file)), size = nameSize(inside?.scale ?? 1,inside?.labelFactor);
  for (const p of doc.parts) if (isUse(p)) names.delete(p.id);
  const sight = inside?.angle ?? 0, facing = turnedDocument(doc,sight);
  const wanted = wantedNames(facing, inside?.showNames===false ? null : names, size, drawingTextWidth);
  for (const part of doc.parts) {
    const b = partBounds(part, doc), type = partType(part, doc);
    points.push([b.x0, b.y0], [b.x1, b.y1]);
    const placed = positionOf(file.states, state.id, part, doc), pos = placed?.position;
    const path = (inside?.path ?? "")+part.id, value = levelEntry(levels,part.id);
    const info = isSectionBox(part) && sectionLayout(file.doc).sections.get(part.id);
    const shapes = info ? boxDrawing(file.doc,info,size,ways,id => wire(doc.lines.find(l => l.id === id)?.fluid),color).map(n => element(n.tag,n.attrs,escape(n.text ?? ""))) : symbolElements(file, part, pos, color, turn(inside?.angle ?? 0,part.angle),
      value === undefined ? undefined : {value,path,liveState:inside?.moving ? state.id : undefined});
    for (const {shape,reversed,straights,inlet,outlet} of partStreams(doc,part,flow?.parts[path],file.style,pos,turn(inside?.angle ?? 0,part.angle))) {
      const stroke = wire([outlet,inlet].flatMap(port => linesAt(doc,{part:part.id,port})).find(l => l.fluid)?.fluid);
      shapes.push(element(shape.kind, {...shapeAttributes(shape,0), fill: "none", stroke, "stroke-width": 2}));
      if (inside?.moving) shapes.push(element(shape.kind, {...shapeAttributes(shape,0), class: reversed ? "flow-beads back" : "flow-beads"}));
      for (const arrow of flowArrows(straights,"forward",arrowSize(inside?.scale ?? 1)))
        shapes.push(element("polygon", {points: pointList(arrow), fill: stroke, stroke: color("paper"), "stroke-width": 0.8}));
    }
    if (isUse(part)) shapes.push(childDetails(part,state.id,theme,{...inside,flow,units,sections,paper:color("paper"),path:path+"/",joined:joinedEndMarks(doc,part)}));
    if (inside?.selected===path) {
      const b=type.bounds;
      shapes.push(element("rect",{x:b.x0-4,y:b.y0-4,width:b.x1-b.x0+8,height:b.y1-b.y0+8,fill:"none",stroke:color("sand"),"stroke-width":3}));
    }
    nodes.push(element("g", {"data-part-path":path,transform: `translate(${part.at.join(" ")}) rotate(${part.angle})`, stroke: color("ink"), "stroke-width": 1.8}, shapes.join("")));
    if ((placed?.set || levelEntry(state.levels,part.id) !== undefined || info && info.section.members.some(id => Object.hasOwn(state.set,id) || levelEntry(state.levels,id) !== undefined)) && state !== file.states[0]) marks.push(dot(markPlace(doc,part), MARK_R, color("ink-2"), color("paper"), 1.5));
  }
  // The dots turn with the child drawing.
  const places = stateMarks(doc,file.states).map(r => rectOf([rotate([r.x0,r.y0],sight),rotate([r.x1,r.y1],sight)]));
  const labels = drawingLabels(facing,wanted,file.style,size,units,undefined,undefined,places);
  const rates = !inside && hasFlowRates(file,state.id)
    ? flowRates(file,state.id,flow ?? flowOf(file,state.id)) : undefined;
  const pipes = rates ? flowLabels(doc,rates.entered,labels,size,units,undefined,file.style,places).map(l => ({...l,kind:"rate",y:(l.box.y0+l.box.y1)/2})) : [];
  const rows = labels.flatMap(l => labelRows(l).map(row => ({...row,box:l.box,kind:l.kind})));
  for (const {text, box, kind, y} of [...rows,...pipes]) {
    points.push([box.x0, box.y0], [box.x1, box.y1]);
    const at = rotate([(box.x0+box.x1)/2,y],turn(0,-sight));
    marks.push(element("text", {x: at[0], y: at[1], dy: "0.36em", ...(sight && {transform: upright(at,sight)}), "text-anchor": "middle",
      ...(kind === "capacity" && {textLength:box.x1-box.x0,lengthAdjust:"spacingAndGlyphs"}),
      "font-size": size, fill: color("ink-2"), stroke: color("paper"), "stroke-width": 3, "paint-order": "stroke"}, escape(text)));
  }
  for (const j of doc.junctions) {
    const lines = linesAt(doc, {junction: j.id}), ink = wire(lines.find((l) => l.fluid)?.fluid);
    marks.push(lines.length >= 3 ? dot(j.at, 3.2, ink, color("paper"), 1) : dot(j.at, 4, color("paper"), ink, 1.5));
  }
  for (const end of looseEnds(doc)) {
    const line=doc.lines.find(l=>l.id===end.line)!, point=line[end.which];
    if ("point" in point && point.use && !(point.parentPort && inside?.joined?.includes(point.parentPort.id))) {
      marks.push(element("polygon",{points:pointList(endTriangle(lineRoute(doc,line),end.which,point.use)),fill:point.use === "drain" ? color("paper") : wire(line.fluid),stroke:wire(line.fluid),"stroke-width":1.5}));
      continue;
    }
    marks.push("point" in point && point.parentPort ? dot(end.at,3,color("ink"),"none",0) : dot(end.at,5,color("change"),color("paper"),1.5));
  }
  for (const flaw of visibleFalseConnections(doc)) marks.push(dot(flaw.at, 9, "none", color("paper"), 4),dot(flaw.at, 9, "none", color("stop"), 2));
  const back: string[] = [], front: string[] = [];
  if (file.doc.sections?.length) for (const info of sectionLayout(file.doc).sections.values()) {
    if (info.section.outline || info.section.collapsed && sections !== "open") continue;
    const r = visibleFootprint(doc,info);
    back.push(...openOutline({...info,footprint:r},color).map(n => element(n.tag,n.attrs,escape(n.text ?? ""))));
    points.push([r.x0,r.y0-16],[r.x1,r.y1]);
  }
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
