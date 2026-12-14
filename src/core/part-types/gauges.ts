import type { PartType, Port, Rect, Shape } from "../model";
import { arrow, circle, line, text } from "../shapes";
import { aiche, fluidPower, hansaFlex, hydraulicsOnline, isaText, process, projectMaterialsInstruments, tubesInternational } from "./sources";

// A gauge has one port, at the end of a short stem under the dial.
const bounds: Rect = { x0: -14, y0: -14, x1: 14, y1: 20 };
const ports: readonly Port[] = [{ name: "process", at: [0, 20], direction: [0, 1] }];
const dial: readonly Shape[] = [line([0, 14], [0, 20]), circle([0, 0], 14, "panel")];
const bubbleNote = "ISA-5.1 gives the letters P for pressure, T for temperature and I for indicate. The sources give the circle of an instrument at the place of the measurement and its letters. "
  + "No source draws a dial of its own for this instrument.";

export const pressureGauge: PartType = {
  type: "pressure-gauge",
  name: "Pressure gauge",
  group: "instruments",
  bounds,
  ports,
  symbols: {
    // A dial with a needle.
    custom: {
      status: "own design",
      sources: [],
      shapes: [...dial, line([0, 0], [7, -8]), circle([0, 0], 1.6, "ink")],
    },
    // A dial with an arrow that points up and to the left.
    iso1219: {
      status: "not checked against the standard",
      sources: [hydraulicsOnline, hansaFlex, tubesInternational, fluidPower.manometer],
      note: "The sources agree. One source ends the stem with a dot and a bar, which FluidDraw leaves out.",
      shapes: [...dial, ...arrow([7, 7], [-8, -8])],
    },
    // An instrument circle with the letters PI: pressure, indicator.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, aiche, projectMaterialsInstruments, process.instrument],
      note: bubbleNote,
      shapes: [...dial, text([0, 0], "PI", 12)],
    },
  },
};

export const temperatureGauge: PartType = {
  type: "temperature-gauge",
  name: "Temperature gauge",
  group: "instruments",
  bounds,
  ports,
  symbols: {
    // A dial with the letter T, drawn as two lines.
    custom: {
      status: "own design",
      sources: [],
      shapes: [...dial, line([-5, -7], [5, -7]), line([0, -7], [0, 7])],
    },
    // A dial with a thermometer: a line that ends in a black bulb.
    iso1219: {
      status: "not checked against the standard",
      sources: [hydraulicsOnline, hansaFlex, tubesInternational, fluidPower.thermometer],
      note: "The sources agree. One source ends the stem with a dot and a bar, which FluidDraw leaves out.",
      shapes: [...dial, line([0, -10], [0, 6]), circle([0, 6], 2.8, "ink")],
    },
    // An instrument circle with the letters TI: temperature, indicator.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, aiche, projectMaterialsInstruments, process.instrument],
      note: bubbleNote,
      shapes: [...dial, text([0, 0], "TI", 12)],
    },
  },
};
