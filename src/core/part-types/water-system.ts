import type { PartSymbol, PartType, Shape } from "../model";
import { box, circle, dashed, line, only, polygon, text } from "../shapes";
import { pressureGauge } from "./gauges";
import { hydraulicsOnline, process, waterSources } from "./sources";

const inlinePorts = [
  { name: "in", at: [-20, 0], direction: [-1, 0] },
  { name: "out", at: [20, 0], direction: [1, 0] },
] as const;

type Comparison = Pick<PartSymbol,"sources" | "note">;
const instrumentReference: Comparison = {
  sources:[waterSources.instruments,process.instrument],
  note:"Both drawings use a circle for a field instrument. The letters identify the measurement on this drawing.",
};
const fittingReferences = {
  "flexible-hose":{sources:[waterSources.piping,hydraulicsOnline],
    note:"The piping stencil shows a curved hose between end bars. Page 4 of the hydraulic chart distinguishes a flexible working line."},
  "pipe-cap":{sources:[waterSources.piping,hydraulicsOnline],
    note:"The piping stencil shows a cap with a rounded end. Page 5 of the hydraulic chart shows a plugged port. The bar closes the pipe end."},
  reducer:{sources:[waterSources.piping,waterSources.reducer],
    note:"The concentric reducer stencil tapers symmetrically. DEXPI specifies different nominal sizes at the two ends."},
  "off-page-connector":{sources:[waterSources.offPage,waterSources.connector],
    note:"The flowchart stencil uses a five-sided off-page arrow. DEXPI describes the pipe continuation and its reference. FluidDraw pairs the arrows by name."},
  "qd-coupling":{sources:[waterSources.fittings,hydraulicsOnline],
    note:"The fitting stencil draws two coupling halves. Page 5 of the hydraulic chart distinguishes a coupling that closes when separated. FluidDraw shows the two positions with a gap and a color change."},
} satisfies Record<string,Comparison>;

function symbols(shapes: Shape[], standardShapes: Shape[], reference: Comparison): PartType["symbols"] {
  const custom: PartSymbol = { shapes, status: "own design", sources: [] };
  const standard: PartSymbol = { shapes:standardShapes, status:"not checked against the standard", ...reference };
  return { custom, isa:standard, iso1219:{...standard,uses:"isa"} };
}

function instrument(type: string, name: string, letters: string, inline = false): PartType {
  return { type, name, letters, group: "instruments", ports: inline ? inlinePorts : pressureGauge.ports,
    bounds: inline ? { x0: -20, y0: -14, x1: 20, y1: 14 } : pressureGauge.bounds,
    symbols: symbols([inline ? line([-20, 0], [20, 0]) : line([0, 14], [0, 20]),
      circle([0, 0], 14, "panel"), text([0, 0], letters, 12)],
      [inline ? line([-20,0],[20,0]) : line([0,12],[0,20]), circle([0,0],12,"panel"),text([0,0],letters,11)],instrumentReference) };
}

const differential: Shape[] = [line([-20, 0], [20, 0]), circle([0, 0], 14, "panel"), text([0, 0], "DP", 12)];
const differentialPressureSensor: PartType = {
  type: "differential-pressure-sensor", name: "Differential pressure sensor", letters: "PDT", group: "instruments",
  bounds: { x0: -20, y0: -14, x1: 20, y1: 14 }, paths: [["low"], ["high"]],
  ports: [{ name: "low", displayName: "Low pressure", at: [-20, 0], direction: [-1, 0] },
    { name: "high", displayName: "High pressure", at: [20, 0], direction: [1, 0] }],
  symbols: symbols(differential, [line([-20, 0], [20, 0]), circle([0, 0], 12, "panel"), text([0, 0], "PDT", 9)], instrumentReference),
};

export const instruments = [
  instrument("flow-sensor", "Flow sensor", "FE", true),
  instrument("conductivity-sensor", "Conductivity sensor", "CE"),
  instrument("level-transmitter", "Level transmitter", "LT"),
  instrument("pressure-transducer", "Pressure transducer", "PT"),
  // It compares the pressures at two points. No fluid passes between them.
  differentialPressureSensor,
];

const roSymbol: PartSymbol = {
  shapes: [box(-40, -30, 80, 30, "panel"),
    {...line([-40,-30],[-1,-10.5]), dash:[5,4.5]}, {...line([80,30],[41,10.5]), dash:[5,4.5]},
    text([20,0], "RO", 20)],
  status: "own design", sources: [],
  note: "FluidDraw uses a general rectangle for the unit. The dashed diagonal represents the membrane.",
};
const roStandard: PartSymbol = { ...roSymbol, uses: "custom", status: "not checked against the standard" };

export const reverseOsmosisUnit: PartType = {
  type: "reverse-osmosis-unit", name: "Reverse osmosis unit", letters: "RO", group: "treatment",
  // Keep the original inlet and its upstream clearance when opening an older drawing.
  bounds: { x0: -40, y0: -30, x1: 80, y1: 30 },
  ports: [
    { name: "RO in", displayName: "Feed", at: [-40, 0], direction: [-1, 0] },
    { name: "RO out", displayName: "Product", at: [80, 0], direction: [1, 0] },
    { name: "Reject", at: [-10, 30], direction: [0, 1] },
    { name: "Flush", at: [50, 30], direction: [0, 1] },
  ],
  symbols: { custom: roSymbol, isa: roStandard, iso1219: roStandard },
};

function fitting(type: keyof typeof fittingReferences, name: string, letters: string, shapes: Shape[], standard: Shape[], extra: Partial<PartType> = {}): PartType {
  return { type, name, letters, group: "fittings", ports: inlinePorts,
    bounds: { x0: -20, y0: -12, x1: 20, y1: 12 }, symbols: symbols(shapes,standard,fittingReferences[type]), ...extra };
}

const reelSymbol: PartSymbol = {
  shapes: [line([-13, 14], [13, 14]), line([-10, 13], [-8, 6]), line([10, 13], [8, 6]),
    box(-9, -9, 9, 6, "panel"), line([-9, -4], [9, -4]), line([-9, 1], [9, 1]),
    box(-12, -13, -9, 8, "ink"), box(9, -13, 12, 8, "ink"), line([12, -8], [17, 0], [20, 0])],
  status: "own design", sources: [],
  note: "FluidDraw shows the hose wraps between two flanges on a stand. The hose leaves the reel on the right.",
};
const reelReference: PartSymbol = { ...reelSymbol, uses: "custom", status: "not checked against the standard",
  sources: [waterSources.drum, waterSources.reel],
  note: "The sources show reel equipment. FluidDraw uses its own side view in this style." };
const hoseReel: PartType = {
  type: "hose-reel", name: "Hose reel", letters: "HR", group: "fittings",
  bounds: { x0: -14, y0: -16, x1: 20, y1: 14 },
  ports: [{name:"in",at:[0,0],direction:[-1,0]},inlinePorts[1]],
  symbols: { custom: reelSymbol, isa: reelReference, iso1219: reelReference },
};

/** The visible length of a new hose and the longest one, in grid steps. */
export const HOSE = 4, MAX_HOSE = 200;
export function hoseShapes(length: number, standard: boolean): Shape[] {
  const end = length * 5, wave = standard ? 20 : 10;
  const steps = Array.from({length:2*end/wave},(_,i) => ({to:[(i+1)*wave-end,0] as const,radius:wave === 20 ? 12 : 6,clockwise:i % 2 === 0}));
  const hose: Shape = {kind:"path",start:[-end,0],fill:"none",steps};
  const ends = standard ? [line([-end,-3],[-end,3]),line([end,-3],[end,3])] : [];
  return [...ends,...only(["connected"],hose),...only(["disconnected"],dashed([-end,0],[end,0]))];
}

export const fittings = [
  fitting("flexible-hose", "Flexible hose", "FH", hoseShapes(HOSE,false), hoseShapes(HOSE,true), {
    positions: [{ id: "connected", name: "Connected", role: "go" }, { id: "disconnected", name: "Not connected", role: "stop" }] }),
  hoseReel,
  fitting("pipe-cap", "Pipe cap", "PC", [line([-10, 0], [0, 0]), line([0, -8], [0, 8])],
    [line([-10,0],[-3,0]),{kind:"path",start:[-3,-7],closed:true,fill:"panel",steps:[{to:[-3,7],radius:10,clockwise:true}]}], {
    bounds: { x0: -10, y0: -8, x1: 0, y1: 8 }, ports: [{ name: "in", at: [-10, 0], direction: [-1, 0] }], endsPath: true }),
  fitting("reducer", "Reducer", "RD", [polygon("panel", [-20, -10], [20, -4], [20, 4], [-20, 10])],
    [line([-20,0],[20,0]), polygon("panel",[-13,-9],[13,-4],[13,4],[-13,9])]),
  fitting("off-page-connector", "Off-page connector", "OP", [
    polygon("panel", [-30, -12], [18, -12], [30, 0], [18, 12], [-30, 12]), text([-4, 0], "Link", 10)],
    [line([-30,0],[-24,0]),polygon("panel",[-24,-10],[18,-10],[28,0],[18,10],[-24,10]),text([-3,0],"Link",10)], {
    bounds: { x0: -30, y0: -12, x1: 30, y1: 12 }, ports: [{ name: "port", at: [-30, 0], direction: [-1, 0] }] }),
  fitting("qd-coupling", "Quick-disconnect coupling", "QD", [
    line([-20, 0], [-12, 0]), line([12, 0], [20, 0]),
    ...only(["connected"], box(-12, -6, 0, 6, "body"), box(0, -6, 12, 6, "body")),
    ...only(["disconnected"], box(-16, -6, -4, 6, "body"), box(4, -6, 16, 6, "body"))],
    [line([-20,0],[-10,0]), line([10,0],[20,0]),
      ...only(["connected"],box(-12,-7,0,7,"body"),box(0,-5,12,5,"body")),
      ...only(["disconnected"],box(-16,-7,-4,7,"body"),box(4,-5,16,5,"body"))], {
    positions: [{ id: "connected", name: "Connected", role: "go" }, { id: "disconnected", name: "Disconnected", role: "stop" }] }),
];
