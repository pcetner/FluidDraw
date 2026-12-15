import { animationFactor, labelFactor } from "./options";
import { rateUnits, type PageRates } from "./flow-actions";
import { flowLabels, type FlowLabel } from "../core/flow-labels";
// Draws the document. A drag preview is a document too, so the preview and
// the committed drawing use this one function.

import { portName, sectionLayout, sectionSource, isSectionBox, visibleFootprint } from "../core/section";
import { boxDrawing, openOutline } from "../core/section-drawing";
import type { PortWays } from "../core/section-ports";
import { wayKey } from "../core/section-ports";
import { focusSource } from "../core/section-focus";
import { EXIT_FONT, exitMark } from "../core/section-exits";
import { isUse } from "../core/child";
import { tankInterior, liquidColor } from "../core/tank-level-geometry";
import type { State } from "../core/states";
import { MARK_R, markPlace, markStep, stateMarks } from "../core/state-marks";
import { TankMotion } from "./tank-motion";
import { childDetails, joinedEndMarks, palette, tankLevelSvg } from "../core/svg";
import { drawNote, noteHandles } from "../core/notes";
import { builtInType } from "../core/model";
import { hasChildren } from "../core/child-geometry";
import { partPorts, rectOf } from "../core/geometry";
import type { Angle, Document, DrawingNote, Line, Part, PartType, Rect, StyleId, Vec } from "../core/model";
import { visibleFalseConnections } from "../core/check";
import { linesAt, looseEnds } from "../core/connect";
import { endTriangle, GRID, partBounds } from "../core/geometry";
import type { Fluid } from "../core/names";
import { drawnLine } from "../core/crossings";
import type { FlowResult } from "../core/flow";
import { alongFlow, arrowSize, flowArrows, flowLine } from "../core/flow-marks";
import { findFluid, fluidColor } from "../core/names";
import { partStreams } from "../core/part-flow";
import { shapeAttributes } from "../core/symbol-svg";
import { lineRoute } from "../core/route";
import { partType } from "../core/parts";
import type { RevisionComparison } from "./revision-actions";
import { partNames } from "../core/names";
import { levelEntry, positionOf } from "../core/states";
import type { Overlay } from "./app";
import type { Label, LabelMemory, Wanted } from "../core/labels";
import { labelRows, LINE_HEIGHT, nameSize, portLabels, wantedNames } from "../core/labels";
import { drawingLabels } from "../core/capacity-labels";
import { textWidth } from "./dom";
export { nameSize } from "../core/labels";
import type { Difference, Shown } from "./state-actions";
import { Pen, place } from "./keep-nodes";
import { paint, pointList, svg, symbol, turnLetters } from "./symbol";
import type { View } from "./view";

export interface Layers {
  readonly grid: SVGPatternElement;
  readonly gridDot: SVGCircleElement;
  readonly world: SVGGElement;
  readonly lines: SVGGElement;
  readonly parts: SVGGElement;
  readonly marks: SVGGElement;
}

/** One match of Find: its place, and the box of its part. `id` has the path of a part inside a child. */
export interface FoundMark { readonly id: string; readonly at: Vec; readonly box?: Rect | undefined }
export interface Found { readonly marks: ReadonlyMap<string, FoundMark>; readonly current: string | null }

export interface Scene {
  readonly found?: Found | null;
  state?: string;
  levels?: State["levels"];
  setLevels?: State["levels"];
  /** The states of the drawing. Names keep clear of the dots that these states show. */
  states?: readonly State[] | undefined;
  replay?: number;
  childFocus?: string;
  revision?: RevisionComparison | null;
  readonly doc: Document;
  /** The symbol style of the drawing. */
  readonly style: StyleId;
  readonly selection: ReadonlySet<string>;
  /** The part, line or junction under the pointer. */
  readonly hover?: string | null;
  readonly hoverSection?: string | null;
  readonly overlay: Overlay;
  readonly view: View;
  /** The position of a part in the state on the screen. Without it, parts have no position colours. */
  readonly position?: (part: Part) => Shown | undefined;
  /** The parts that differ between the two states that the page compares. Null: no comparison. */
  readonly differences?: readonly Difference[] | null;
  /** The name of each part, by part ID. Without it, the drawing shows no names. */
  readonly names?: ReadonlyMap<string, string> | null;
  /** The fluids of the drawing. A line has the colour of its fluid. */
  readonly fluids?: readonly Fluid[];
  /** The flow of each pipe in the state on the screen. Without it, the drawing shows no flow. */
  readonly flow?: FlowResult | null;
  /** The way of the fluid at the ports of the collapsed sections. */
  readonly ways: PortWays;
  readonly rates?: PageRates;
  /** Changes when another drawing opens. The names then forget the sides that they had. */
  readonly drawing?: number;
}

/**
 * The colour of a fluid on the page, as a CSS value. A built-in fluid has a
 * colour for each theme. Null for a fluid with no colour, and for no fluid:
 * the line then has the colour of the symbols.
 */
export function fluidColour(fluid: Fluid | undefined): string | null {
  return fluidColor(fluid, "var(--water)", "var(--air)");
}

// Sizes in screen pixels. They stay the same at every zoom.
const LOOSE_R = 5, OPEN_JUNCTION_R = 4, PORT_R = 3.5, HOT_PORT_R = 5.5, TARGET_R = 10, FALSE_R = 9;
const DIFFER_FONT = 12.5, HALO_GAP = 5, HALO_ROUND = 6, FOUND_GAP = 4;

/** What the last frame leaves for the next one. */
interface Memory {
  readonly drawing: number | undefined;
  readonly sides: LabelMemory;
  readonly lines: Map<string, LineNode>;
  readonly pen: Pen;
  labels?: { readonly key: readonly unknown[]; readonly list: Label[] };
  rates?: { labels: Label[]; rates: PageRates; units: string; list: FlowLabel[] };
}
const memories = new WeakMap<SVGGElement, Memory>();
function memoryOf(layer: SVGGElement, drawing: number | undefined): Memory {
  let memory = memories.get(layer);
  if (!memory || memory.drawing !== drawing) memories.set(layer,memory={drawing,sides:new Map(),lines:new Map(),pen:new Pen()});
  return memory;
}
/** The dots of the paper are at least this many screen pixels apart. */
const DOT_SPACE = 14;
/** Radius of the dot on a junction of three or more lines, in page units. */
const JUNCTION_R = 3.2;

const classes = (...names: (string | false | undefined)[]): string => names.filter(Boolean).join(" ");

/** The current symbol and placement of a part on the page. */
interface PartNode {
  readonly g: SVGGElement;
  readonly type: PartType;
  readonly style: StyleId;
  readonly symbol: SVGGElement;
  childKey?: string;
  tankKey?: string | undefined;
  content?: SVGGElement;
  streams?: SVGGElement;
  angle: Angle;
  classes: string;
  transform: string;
  position: string | undefined;
}
const FLOW_MS = 1200;
const flowNumbers = new WeakMap<FlowResult, number>();
let lastFlow = 0;
/** A number for each flow result, so that a child is drawn again only when its flow changes. */
function flowNumber(flow: FlowResult | null | undefined): number {
  if (!flow) return 0;
  let n = flowNumbers.get(flow);
  if (n === undefined) flowNumbers.set(flow, n = ++lastFlow);
  return n;
}
/** A moving element that is new starts at the time of the page, so all pipes move together. */
function flowTime(speed = 1, motion = animationFactor()) {
  const duration = FLOW_MS * motion / speed;
  return duration ? `${-(performance.now() % duration)}ms` : "0ms";
}

/** The beads move faster where the known flow rate is higher. */
function beadSpeed(scene: Scene, lines: readonly string[]): number {
  const rate = lines.map(id => scene.rates?.rates[id]).find(r => r);
  return rate ? .3 + 1.7 * (rate / scene.rates!.largest) : 1;
}

const flowArrow = (points: readonly Vec[]) => svg("polygon",{points:pointList(points),class:"flow-arrow"});

function movingBeads(beads: SVGElement, speed: number, motion: number, back = false): SVGElement {
  beads.setAttribute("class",back ? "flow-beads back" : "flow-beads");
  beads.style.setProperty("--flow-speed",String(speed));
  beads.style.setProperty("--flow-time",flowTime(speed,motion));
  return beads;
}

/** The flow through a tank or a hose is in the group of the part, so it moves with the part. */
function drawStreams(node: PartNode, scene: Scene, part: Part, position: string | undefined, motion: number): void {
  const {doc} = scene, streams = partStreams(doc,part,scene.flow?.parts[part.id],scene.style,position);
  if (!streams.length && !node.streams) return;
  const size = arrowSize(scene.view.scale);
  const drawn = streams.map(s => {
    const lines = [s.outlet,s.inlet].flatMap(port => linesAt(doc,{part:part.id,port}));
    const colour = fluidColour(findFluid(scene.fluids ?? [],lines.find(l => l.fluid)?.fluid));
    return {...s,colour,speed:beadSpeed(scene,lines.map(l => l.id))};
  });
  const key = JSON.stringify([size,motion,drawn.map(s => [s.shape,s.reversed,s.colour,s.speed])]);
  if (node.streams?.dataset.key === key) return;
  node.streams?.remove();
  if (!drawn.length) { delete node.streams; return; }
  const group = node.streams = svg("g",{class:"part-flow","pointer-events":"none"});
  group.dataset.key = key;
  for (const {shape,reversed,straights,colour,speed} of drawn) {
    const line = () => svg(shape.kind,shapeAttributes(shape,0)), wire = line();
    wire.setAttribute("class","line");
    wire.setAttribute("stroke-width","2");
    const nodes = [wire,movingBeads(line(),speed,motion,reversed),...flowArrows(straights,"forward",size).map(flowArrow)];
    if (colour) for (const el of nodes) el.style.setProperty("--wire",colour);
    group.append(...nodes);
  }
  node.g.append(group);
}

interface LineNode { readonly key: string; readonly nodes: readonly SVGElement[]; classes: string }
/** A pipe with its flow marks. The elements stay until the pipe, its flow, or its color changes. */
function drawLine(known: Map<string, LineNode>, scene: Scene, line: Line, targets: ReadonlySet<string>, motion: number): readonly SVGElement[] {
  const {points: route, straights} = drawnLine(scene.doc,line);
  if (route.length < 2) return [];
  const direction = scene.flow?.lines[line.id], quiet = "var(--control)";
  const colour = direction === "none" ? quiet : fluidColour(findFluid(scene.fluids ?? [],line.fluid));
  const size = direction ? arrowSize(scene.view.scale) : 0, points = pointList(route);
  const speed = direction ? beadSpeed(scene,[line.id]) : 1;
  const key = [points,direction,size,colour,line.fluid,speed,motion].join("|");
  let drawn = known.get(line.id);
  if (drawn?.key !== key) {
    const nodes: SVGElement[] = [svg("polyline",{points,"data-line-id":line.id,"stroke-width":2,...(line.fluid && {"data-fluid":line.fluid}),...flowLine(direction,quiet)})];
    const arrows = flowArrows(straights,direction,size);
    if (arrows.length) nodes.push(movingBeads(svg("polyline",{points:pointList(alongFlow(route,direction))}),speed,motion),...arrows.map(flowArrow));
    if (colour) for (const node of nodes) node.style.setProperty("--wire",colour);
    known.set(line.id,drawn={key,nodes,classes:""});
  }
  const names = classes("line",scene.revision?.colors.get(line.id),scene.selection.has(line.id) && "selected",scene.hover === line.id && "hover",
    scene.found?.marks.has(line.id) && "found",targets.has(line.id) && "target");
  if (names !== drawn.classes) { drawn.nodes[0]!.setAttribute("class",names); drawn.classes = names; }
  return drawn.nodes;
}

/** The elements of each note. A changed note is a new object. */
const noteNodes = new WeakMap<DrawingNote,SVGGElement>();
const tankMotion = new WeakMap<SVGGElement,TankMotion>();
const partNodes = new WeakMap<SVGGElement, Map<string, PartNode>>();

function renderParts(layer: SVGGElement, scene: Scene, differs: ReadonlySet<string>): void {
  const { doc, style, selection, overlay } = scene, motion = scene.flow ? animationFactor() : 1;
  let nodes = partNodes.get(layer);
  if (!nodes) { nodes = new Map(); partNodes.set(layer, nodes); }
  const order = doc.parts.map((part) => {
    const type = partType(part, doc);
    const shown = scene.position?.(part);
    let node = nodes.get(part.id);
    const level = levelEntry(scene.levels,part.id);
    const color = level === undefined ? "" : liquidColor(doc,part,type,scene.revision?.after.fluids ?? scene.fluids ?? []);
    const tankKey = level === undefined ? undefined : JSON.stringify([level,part.angle,color]);
    // Another style gives the part a new symbol. The body and the ports are the same, so nothing else moves.
    if (!node || node.type !== type || node.style !== style || node.tankKey !== tankKey) {
      const drawn = symbol(type, style, shown?.position, part.angle);
      node = { g: svg("g", {"data-part-id":part.id}, [drawn]), type, style, symbol: drawn, angle: part.angle, classes: "", transform: "", position: shown?.position };
      if (level !== undefined) {
        const interior = tankInterior(part,type,style,doc,part.angle);
        if (interior) {
          const shell = drawn.children[interior.shellIndex] as SVGElement;
          shell.style.stroke = "none";
          if (interior.decoration >= 0) drawn.children[interior.decoration]?.remove();
          shell.insertAdjacentHTML("afterend",tankLevelSvg(interior,part.id,part.angle,level,color,""));
        }
      }
      node.tankKey = tankKey;
      nodes.set(part.id, node);
    }
    const names = classes("part", selection.has(part.id) && "selected", scene.hover === part.id && "hover", overlay.ghosts.includes(part.id) && "ghost-part",
      scene.revision?.colors.get(part.id), !scene.revision && shown && `role-${shown.role}`, differs.has(part.id) && "differs", scene.found?.marks.has(part.id) && "found",
      isUse(part) && [...scene.found?.marks.keys() ?? []].some((id) => id.startsWith(part.id + "/")) && "holds-found");
    if (names !== node.classes) { node.g.setAttribute("class", names); node.classes = names; }
    const transform = `translate(${part.at[0]} ${part.at[1]}) rotate(${part.angle})`;
    if (transform !== node.transform) { node.g.setAttribute("transform", transform); node.transform = transform; }
    if (part.angle !== node.angle) { turnLetters(node.symbol, type, style, part.angle); node.angle = part.angle; }
    if (shown?.position !== node.position) { paint(node.symbol, type, style, shown?.position); node.position = shown?.position; }
    drawStreams(node,scene,part,shown?.position,motion);
    if (isSectionBox(part)) {
      const source = sectionSource(doc)!, info = sectionLayout(source).sections.get(part.id)!;
      const size = nameSize(scene.view.scale,labelFactor());
      const pipeColor = (id: string) => fluidColour(findFluid(scene.fluids ?? [],doc.lines.find(l => l.id === id)?.fluid)) ?? "var(--ink)";
      const marks = boxDrawing(source,info,size,scene.ways,pipeColor), key = JSON.stringify(marks);
      if (node.childKey !== key) {
        node.g.dataset.sectionBox = part.id;
        node.symbol.replaceChildren(...marks.map(n => {
          const el = svg(n.tag,n.attrs); el.textContent = n.text ?? ""; return el;
        }));
        node.symbol.removeAttribute("class");
        node.childKey = key;
      }
    }
    if (isUse(part)) {
      const state = scene.state ?? "", theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
      const joined=joinedEndMarks(doc,part);
      const key = [flowNumber(scene.flow),scene.flow && arrowSize(scene.view.scale),state,theme,part.angle,scene.childFocus,scene.names!==null,nameSize(scene.view.scale,labelFactor()),...joined].join("|");
      if (node.childKey!==key) {
        const g = svg("g",{"data-child-caption":part.id,style:`--flow-time:${flowTime()}`});
        const text = childDetails(part,state,theme,{path:part.id+"/",selected:scene.childFocus,showNames:!!scene.names,scale:scene.view.scale,labelFactor:labelFactor(),joined,flow:scene.flow ?? undefined,moving:true});
        const fragment=new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg">'+text+'</svg>',"image/svg+xml");
        g.append(...fragment.documentElement.children);
        // Find and Compare take away the colors of the positions.
        const color = palette(theme), fills = [color("go-fill"),color("stop-fill")];
        for (const shape of g.querySelectorAll("[data-part-path]>[fill]")) if (fills.includes(shape.getAttribute("fill")!)) shape.classList.add("state-fill");
        node.content?.remove();
        node.g.append(g);
        node.content=g; node.childKey=key;
      }
      for (const el of node.content?.querySelectorAll("[data-part-path]") ?? [])
        el.classList.toggle("found",!!scene.found?.marks.has(el.getAttribute("data-part-path")!));
    }
    return node.g;
  });
  if (nodes.size > order.length) {
    const kept = new Set(doc.parts.map((part) => part.id));
    for (const id of nodes.keys()) if (!kept.has(id)) nodes.delete(id);
  }
  place(layer, order);
}

/** Removed items use the old library, endpoints and route obstacles. */
function removedItems(view: RevisionComparison, selected: ReadonlySet<string>, px: number, namesVisible: boolean): SVGElement[] {
  const old = view.before, nodes: SVGElement[] = [];
  const names = partNames(focusSource(old.doc)?.doc ?? old.doc, old);
  for (const line of old.doc.lines) if (view.colors.get(line.id) === "removed") {
    nodes.push(svg("polyline", {points: pointList(lineRoute(old.doc, line)), "stroke-width":2, class: classes("line removed", selected.has(line.id) && "selected")}));
  }
  for (const part of old.doc.parts) if (view.colors.get(part.id) === "removed") {
    const type = partType(part, old.doc), pos = positionOf(old.states, view.state || old.states[0]!.id, part, old.doc);
    nodes.push(svg("g", {class:"part removed", transform:`translate(${part.at.join(" ")}) rotate(${part.angle})`},
      [symbol(type, old.style, pos?.position, part.angle)]));
    const b = partBounds(part, old.doc);
    if (namesVisible) {
      const label = svg("text", {class:"name-label removed", x:(b.x0 + b.x1)/2, y:b.y1 + 15 * px * labelFactor(), "font-size":12 * px * labelFactor(), "text-anchor":"middle"});
      label.textContent = names.get(part.id) ?? "";
      nodes.push(label);
    }
    if (selected.has(part.id)) nodes.push(svg("rect", {class:"halo", x:b.x0 - 4*px, y:b.y0 - 4*px, width:b.x1-b.x0+8*px, height:b.y1-b.y0+8*px}));
  }
  for (const joint of old.doc.junctions) if (view.colors.get(joint.id) === "removed")
    nodes.push(svg("circle", {class:"junction removed", cx:joint.at[0], cy:joint.at[1], r:3}));
  return nodes;
}

/** The identity and the place of a mark, so that it moves with its item when a sub-schematic opens or collapses. */
const moving = (id: string, at: Vec) => ({"data-mark-id":id,"data-mark-at":at.join(" ")});

const TOGGLE = 18;
function title(text: string): SVGElement {
  const node = svg("title");
  node.textContent = text;
  return node;
}

/** The top left corner of the button that opens or collapses a section: a place at a corner of the section that covers no part and no text, and no pipe if possible. */
function togglePlace(r: Rect, px: number, taken: readonly Rect[], pipes: readonly Rect[]): Vec {
  const size = TOGGLE*px, over = px, gap = 4*px, left = r.x0-over, right = r.x1-size+over;
  const places: Vec[] = [
    [right,r.y0-size+over],[left,r.y0-size+over],                             // above the section
    [r.x1-size-gap,r.y0+gap],[r.x0+gap,r.y0+gap],                             // in it, at the top
    [right,r.y1-over],[left,r.y1-over],[r.x1-over,r.y0],[r.x0-size+over,r.y0], // below it and beside it
  ];
  const clear = places.filter(([x,y]) => !covers(x,y,taken));
  return clear.find(([x,y]) => !covers(x,y,pipes)) ?? clear[0] ?? places[0]!;
  function covers(x: number, y: number, boxes: readonly Rect[]) {
    return boxes.some(b => b.x0 <= x+size && b.x1 >= x && b.y0 <= y+size && b.y1 >= y);
  }
}

/** Draws the scene. Returns the texts beside the parts at their places: the names, and the changes of a comparison. */
export function render(layers: Layers, scene: Scene): Label[] {
  const { doc, selection, overlay, view } = scene;
  const px = 1 / view.scale; // one screen pixel in page units
  const transform = `translate(${view.x} ${view.y}) scale(${view.scale})`;
  const set = (node: SVGElement, name: string, value: string | number) => { if (node.getAttribute(name) !== String(value)) node.setAttribute(name,String(value)); };
  set(layers.world,"transform",transform);
  set(layers.grid,"patternTransform",transform);
  // A faint dot at every grid point. Far out, only every second or fourth point has a dot.
  let step = GRID;
  while (step * view.scale < DOT_SPACE) step *= 2;
  for (const [name, value] of [["width", step], ["height", step], ["x", -step / 2], ["y", -step / 2]] as const) set(layers.grid,name,value);
  for (const name of ["cx", "cy"]) set(layers.gridDot,name,step/2);
  set(layers.gridDot,"r",px);

  const targetLines = new Set(overlay.targetLines);
  const memory = memoryOf(layers.marks,scene.drawing), {pen} = memory;
  pen.start();
  const animation = scene.flow ? animationFactor() : 1;
  const lineNodes = doc.lines.flatMap(line => drawLine(memory.lines,scene,line,targetLines,animation));
  if (memory.lines.size > doc.lines.length) {
    const kept = new Set(doc.lines.map(line => line.id));
    for (const id of memory.lines.keys()) if (!kept.has(id)) memory.lines.delete(id);
  }

  // While the page compares two states, everything but the parts that differ is faint.
  const source = sectionSource(doc) ?? doc;
  const focus = focusSource(doc);
  const barriers = () => {
    const boxes = scene.states ? stateMarks(doc,scene.states,markStep(px)) : [];
    if (focus) for (const exit of focus.exits.values()) boxes.push(exit.box);
    return boxes;
  };
  const layout = source.sections?.length ? sectionLayout(source) : undefined;
  const differences = scene.differences && [...scene.differences];
  if (layout && differences) for (const {section} of layout.sections.values()) {
    if (!section.collapsed || !sectionSource(doc)) continue;
    const hidden = differences.filter(d => section.members.includes(d.part.id));
    if (!hidden.length) continue;
    for (const d of hidden) differences.splice(differences.indexOf(d),1);
    const part = doc.parts.find(p => p.id === section.id);
    if (part) differences.push({...hidden[0]!,part,change:hidden.length + (hidden.length === 1 ? " part differs" : " parts differ")});
  }
  layers.world.classList.toggle("comparing", differences != null);
  renderParts(layers.parts, scene, new Set(differences?.map((d) => d.part.id)));
  let motion = tankMotion.get(layers.parts);
  if (scene.levels || hasChildren(doc) || motion) {
    if (!motion) {motion = new TankMotion(); tankMotion.set(layers.parts,motion);}
    motion.sync(layers.parts,scene.state ?? "",scene.drawing ?? 0,scene.replay ?? 0);
  }

  layers.world.classList.toggle("finding", !!scene.found);
  const marks: SVGElement[] = scene.revision ? removedItems(scene.revision, selection, px, !!scene.names) : [];
  layers.world.classList.toggle("revision-view", !!scene.revision);
  // A dot at the corner of a part whose position is set in the state on the screen, and not in the Default State.
  if (scene.position && !scene.revision) {
    for (const part of doc.parts) {
      if (!scene.position(part)?.set && levelEntry(scene.setLevels,part.id) === undefined) continue;
      const [cx,cy] = markPlace(doc,part,px);
      marks.push(pen.draw("circle", { cx, cy, r: MARK_R * px, class: "set-mark", ...moving("set:"+part.id,[cx,cy]) }));
    }
  }
  // A thin outline around each selected part.
  for (const part of doc.parts) {
    if (!selection.has(part.id) || overlay.ghosts.includes(part.id)) continue;
    if (builtInType(part.type,doc) === "tank" && !scene.revision) {
      for (const port of partPorts(part,doc)) marks.push(pen.draw("circle",{cx:port.at[0],cy:port.at[1],r:PORT_R*px,class:"port-dot","data-port":port.name}));
    }
    if (selection.size === 1 && builtInType(part.type,doc) === "flexible-hose" && !scene.revision) {
      // Drag a handle to change the visible length. It lies beside the port, so that the port can still start a pipe.
      const upright = part.angle % 180 === 0, off = 14*px;
      for (const port of partPorts(part,doc)) marks.push(svg("rect",{"data-hose-end":port.name,width:8*px,height:8*px,
        x:port.at[0]-4*px+(upright ? 0 : off),y:port.at[1]-4*px+(upright ? off : 0),class:"section-resize",style:"cursor:"+(upright ? "ew-resize" : "ns-resize")},
        [title("Drag to change the visible length")]));
    }
    const b = partBounds(part, doc), gap = HALO_GAP * px;
    marks.push(pen.draw("rect", {
      x: b.x0 - gap, y: b.y0 - gap, width: b.x1 - b.x0 + 2 * gap, height: b.y1 - b.y0 + 2 * gap, rx: HALO_ROUND * px, class: "halo",
    }));
  }
  // The name of each part, and a text such as "Open to closed" at each part that differs. Each goes to a
  // side of its part that is clear of the lines, the ports, the other parts and the other texts.
  const nameFont = nameSize(view.scale,labelFactor()), changeFont = DIFFER_FONT * px;
  const differing = new Set(differences?.map((d) => d.part.id));
  // The names keep their places while the drawing and the zoom stay the same.
  const key = [doc,scene.names,scene.style,nameFont,scene.differences ? {} : null,scene.states,scene.states && markStep(px)];
  let labels = memory.labels?.key.every((v,i) => v === key[i]) ? memory.labels.list : undefined;
  if (!labels) {
    const wanted: Wanted[] = wantedNames(doc, scene.names, nameFont, (text, size) => textWidth(text, size, 400)).filter(w=>!isUse(w.part));
    for (const difference of differences ?? []) {
      wanted.push({ part: difference.part, kind: "change", text: difference.change, width: textWidth(difference.change, changeFont, 600), height: changeFont * LINE_HEIGHT });
    }
    labels = drawingLabels(doc,wanted,scene.style,nameFont,undefined,memory.sides,textWidth,barriers());
    memory.labels = {key,list:labels};
  }
  // A mark around each match of Find and its name. The match that the arrow keys chose has a stronger mark.
  const nameBoxes = new Map(scene.found ? labels.filter((l) => l.kind === "name").map((l) => [l.part, l.box]) : []);
  for (const {id, at, box} of scene.found?.marks.values() ?? []) {
    const name = nameBoxes.get(id);
    const b = box ?? {x0: at[0], y0: at[1], x1: at[0], y1: at[1]}, gap = FOUND_GAP * px;
    const x0 = Math.min(b.x0, name?.x0 ?? b.x0) - gap, y0 = Math.min(b.y0, name?.y0 ?? b.y0) - gap;
    const x1 = Math.max(b.x1, name?.x1 ?? b.x1) + gap, y1 = Math.max(b.y1, name?.y1 ?? b.y1) + gap;
    marks.push(pen.draw("rect", {x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: HALO_ROUND * px,
      class: classes("found-mark", scene.found!.current === id && "current")}));
  }
  for (const label of labels) {
    const change = label.kind === "change";
    for (const [row,{text,y}] of labelRows(label).entries()) marks.push(pen.draw("text", {
      "data-label-id":label.kind+"-"+label.part+(row ? "-"+row : ""),
      x: (label.box.x0 + label.box.x1) / 2, y, dy: "0.36em", "text-anchor": "middle",
      ...(label.kind === "capacity" && {textLength:label.box.x1-label.box.x0,lengthAdjust:"spacingAndGlyphs"}),
      "font-size": change ? changeFont : nameFont, "stroke-width": (change ? 4 : 3) * px,
      class: change ? "differ-label" : classes("name-label", scene.revision?.colors.get(label.part), selection.has(label.part) && "selected", scene.hover === label.part && "hover", differing.has(label.part) && "differs", scene.found?.marks.has(label.part) && "found"),
    }, text));
  }
  if (scene.rates) {
    const units = rateUnits();
    if (memory.rates?.labels !== labels || memory.rates.rates !== scene.rates || memory.rates.units !== units)
      memory.rates = {labels,rates:scene.rates,units,list:flowLabels(doc,scene.rates.entered,labels,nameFont,units,textWidth,scene.style,barriers())};
    for (const {line,text,box} of memory.rates.list) {
      marks.push(pen.draw("text",{
        x:(box.x0+box.x1)/2,y:(box.y0+box.y1)/2,dy:"0.36em","text-anchor":"middle",
        "font-size":nameFont,"stroke-width":3*px,"data-line-id":line,"data-label-id":"rate-"+line,
        class:classes("name-label flow-rate-label",scene.revision?.colors.get(line),selection.has(line) && "selected"),
      },text));
    }
  }
  for (const junction of doc.junctions) {
    const lines = linesAt(doc, { junction: junction.id });
    const solid = lines.length >= 3;
    // A junction has the colour of the fluid of its lines.
    const fluid = lines.find((line) => line.fluid !== undefined)?.fluid, colour = fluidColour(findFluid(scene.fluids ?? [], fluid));
    marks.push(pen.draw("circle", {
      "data-junction-id":junction.id,
      cx: junction.at[0], cy: junction.at[1], r: solid ? JUNCTION_R : OPEN_JUNCTION_R * px,
      class: classes("junction", scene.revision?.colors.get(junction.id), !solid && "open", selection.has(junction.id) && "selected", scene.hover === junction.id && "hover"),
      ...(fluid && {"data-fluid":fluid}), ...(colour && {style:`--wire:${colour}`}),
    }));
  }
  for (const end of looseEnds(doc)) {
    const line=doc.lines.find(line=>line.id===end.line)!, e=line[end.which];
    if ("point" in e && e.use) {
      const colour = fluidColour(findFluid(scene.fluids ?? [], line.fluid)) ?? "var(--ink)";
      marks.push(pen.draw("polygon",{points:pointList(endTriangle(lineRoute(doc,line),end.which,e.use)),fill:e.use === "drain" ? "var(--paper)" : colour,stroke:colour,"stroke-width":1.5,...moving("end:"+end.line+end.which,end.at)}));
      continue;
    }
    const boundary="point" in e && e.parentPort;
    if (scene.revision) continue;
    marks.push(pen.draw("circle", { cx: end.at[0], cy: end.at[1], r: (boundary ? PORT_R : LOOSE_R) * px, class: boundary ? "port-dot" : "loose", ...moving("end:"+end.line+end.which,end.at) }));
  }
  // A port or loose end that lies on a line or port without a connection. Not shown where the
  // drag in progress will connect it on release.
  for (const flaw of scene.revision ? [] : visibleFalseConnections(doc)) {
    const willConnect = overlay.targets.some((t) => t[0] === flaw.at[0] && t[1] === flaw.at[1])
      || (flaw.line !== undefined && targetLines.has(flaw.line));
    if (!willConnect) marks.push(pen.draw("circle", { cx: flaw.at[0], cy: flaw.at[1], r: FALSE_R * px, class: "false-ring" }));
  }
  for (const guide of overlay.guides) {
    marks.push(pen.draw("line", { x1: guide.from[0], y1: guide.from[1], x2: guide.to[0], y2: guide.to[1], class: "guide" }));
  }
  for (const dot of overlay.portDots) {
    const attrs = {cx: dot.at[0], cy: dot.at[1], r: (dot.hot ? HOT_PORT_R : PORT_R) * px, class: classes("port-dot", dot.hot && "hot")};
    if (!dot.hot || !dot.label) { marks.push(pen.draw("circle",attrs)); continue; }
    marks.push(svg("circle",{...attrs,"pointer-events":"all",style:"cursor:crosshair"},[title(dot.label)]));
  }
  const hovered = overlay.portNames && doc.parts.find(part => part.id === overlay.portNames);
  // A part with two plain ports shows its direction in its symbol, so it has no port names.
  if (hovered && partType(hovered,doc).ports.some((port,_i,all) => port.displayName || all.length > 2)) {
    const size = 10 * px;
    const ports = partType(hovered,doc).ports;
    const section = isSectionBox(hovered) ? sectionSource(doc)?.sections?.find(s => s.id === hovered.id) : undefined;
    for (const [i,{text,box}] of portLabels(doc,hovered,labels,size,textWidth,scene.style).entries()) {
      // A collapsed section already has the names of its named ports in its box.
      if (section && portName(section,ports[i]!.name)) continue;
      const node = svg("text",{class:"name-label hover port-name",x:(box.x0+box.x1)/2,y:(box.y0+box.y1)/2,
        dy:"0.36em","text-anchor":"middle","font-size":size,"stroke-width":3*px});
      node.textContent = text;
      marks.push(node);
    }
  }
  for (const at of overlay.targets) {
    marks.push(pen.draw("circle", { cx: at[0], cy: at[1], r: TARGET_R * px, class: "target-ring" }));
  }
  if (overlay.marquee) {
    const m = overlay.marquee;
    marks.push(pen.draw("rect", { x: m.x0, y: m.y0, width: m.x1 - m.x0, height: m.y1 - m.y0, class: "marquee" }));
  }
  const notes = [...doc.notes ?? [], ...(scene.revision?.before.doc.notes ?? []).filter(n => scene.revision?.colors.get(n.id) === "removed")];
  const back: SVGElement[] = [], handles: SVGElement[] = [];
  for (const note of notes) {
    const change = scene.revision?.colors.get(note.id);
    const ink = change === "added" ? "var(--go)" : change === "removed" ? "var(--stop)" : change ? "var(--change)" : "var(--ink)";
    let g = noteNodes.get(note);
    if (!g || change || g.dataset.change) {
      g = svg("g",{"data-note-id":note.id,...(change && {"data-change":change})});
      for (const el of drawNote(change ? {...note,stroke:"ink"} : note,ink)) {
        const node = svg(el.tag,el.attrs);
        if (el.text) node.textContent = el.text;
        g.append(node);
      }
      noteNodes.set(note,g);
    }
    set(g,"class",classes("drawing-note",change,scene.found?.marks.has(note.id) && "found"));
    (note.layer === "back" ? back : marks).push(g);
    if (selection.has(note.id)) for (const [i,[x,y]] of noteHandles(note).entries())
      handles.push(svg("rect",{x:x-3*px,y:y-3*px,width:6*px,height:6*px,fill:"var(--sand)","data-note-handle":i}));
  }
  if (focus) for (const [id,exit] of focus.exits) {
    const direction = scene.flow?.lines[id];
    const way = direction === "forward" || direction === "backward"
      ? (direction === "forward") === (exit.which === "from") ? "out" : "in"
      : scene.ways.get(wayKey(focus.id,id));
    const {arrow,x,y,anchor,text} = exitMark(exit,way);
    const color = fluidColour(findFluid(scene.fluids ?? [],exit.line.fluid)) ?? "var(--ink)";
    const group = pen.draw("g",{"data-exit":id,"pointer-events":"all",style:"cursor:pointer"});
    place(group,[pen.draw("title",{},exit.tooltip),
      pen.draw("polygon",{"data-exit-id":id,points:pointList(arrow),fill:way ? color : "var(--paper)",
        stroke:color,"stroke-width":1.6,"stroke-linejoin":"round"}),
      pen.draw("text",{"data-exit-label":id,x,y,dy:"0.35em","text-anchor":anchor,
      ...(textWidth(text,EXIT_FONT) > exit.width && {textLength:exit.width,lengthAdjust:"spacingAndGlyphs"}),
      class:"name-label","font-size":EXIT_FONT,"stroke-width":3},text)]);
    marks.push(group);
  }
  const pipes = layout && !scene.revision ? doc.lines.flatMap(l => {
    const route = lineRoute(doc,l);
    return route.slice(1).map((p,i) => rectOf([p,route[i]!]));
  }) : [];
  if (layout && !scene.revision) for (const info of layout.sections.values()) {
    const s = info.section, part = s.collapsed && doc.parts.find(p => p.id === s.id);
    const r = part ? partBounds(part,doc) : visibleFootprint(doc,info);
    if (!s.collapsed && !s.outline) {
      const frame = svg("g",{"data-section-outline":s.id,class:classes("section-outline",selection.has(s.id) && "selected",scene.hoverSection === s.id && "hover")});
      for (const n of openOutline({...info,footprint:r})) {
        const el = svg(n.tag,n.attrs); el.textContent = n.text ?? ""; frame.append(el);
      }
      back.push(frame);
    }
    const corner = togglePlace(r,px,[...doc.parts.filter(p => p !== part).map(p => partBounds(p,doc)),...labels.map(l => l.box)],pipes);
    const button = svg("g",{"data-section-toggle":s.id,...moving("toggle:"+s.id,corner),"aria-label":(s.collapsed ? "Open " : "Collapse ")+s.name,role:"button",tabindex:0,"aria-expanded":String(!s.collapsed),
      transform:`translate(${corner[0]} ${corner[1]}) scale(${px})`,class:"section-toggle"},[
      svg("rect",{width:TOGGLE,height:TOGGLE,rx:3}),
      svg("path",{d:s.collapsed ? "M5 9h8m-4-4v8" : "M5 9h8"})]);
    handles.push(button);
    if (part && selection.has(s.id)) for (const [x,y] of [[r.x0,r.y0],[r.x1,r.y1],[r.x0,r.y1],[r.x1,r.y0]]) {
      handles.push(svg("rect",{"data-section-resize":s.id,x:x!-4*px,y:y!-4*px,width:8*px,height:8*px,class:"section-resize"}));
    }
  }
  place(layers.lines,[...back,...lineNodes]);
  if (scene.revision) {
    const review = scene.revision;
    const badge = (id: string, x: number, y: number, removed: boolean) => {
      const change = review.colors.get(id);
      if (!change || (change === "removed") !== removed) return;
      const paths = {added:"M-3 0H3 M0 -3V3", changed:"M0 -3.5L3.5 3H-3.5Z", removed:"M-3 0H3"};
      marks.push(svg("g",{class:"revision-badge "+change, transform:`translate(${x} ${y}) scale(${px})`},[
        svg("circle",{r:6,fill:"var(--paper)"}),
        svg("path",{d:paths[change],fill:"none",stroke:"var(--revision-color)","stroke-width":1.8}),
      ]));
    };
    for (const source of [review.before.doc, doc]) {
      const removed = source === review.before.doc;
      for (const part of source.parts) {
        if (!review.colors.has(part.id)) continue;
        const b = partBounds(part,source);
        badge(part.id,b.x1+4*px,b.y0-4*px,removed);
      }
      for (const line of source.lines) {
        if (!review.colors.has(line.id)) continue;
        const [a,b] = lineRoute(source,line);
        if (a && b) badge(line.id,(a[0]+b[0])/2,(a[1]+b[1])/2,removed);
      }
      for (const joint of source.junctions) badge(joint.id,joint.at[0]+7*px,joint.at[1]-7*px,removed);
      for (const note of source.notes ?? []) badge(note.id,note.at[0]+note.width,note.at[1],removed);
    }
  }
  const backed = marks.flatMap(mark => {
    if (!mark.matches(".false-ring,.loose,.port-dot")) return [mark];
    const backing = pen.draw("circle",{cx:mark.getAttribute("cx")!,cy:mark.getAttribute("cy")!,r:mark.getAttribute("r")!,
      class:"mark-backing",...(mark.dataset.markId && {"data-mark-id":"back-"+mark.dataset.markId,"data-mark-at":mark.dataset.markAt!}),fill:mark.matches(".false-ring") ? "none" : "var(--paper)"});
    return [backing,mark];
  });
  place(layers.marks,[...backed,...handles]);
  return labels;
}
