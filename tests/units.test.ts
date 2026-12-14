import { describe, expect, it } from "vitest";
import {
  DEFAULT_ATMOSPHERE_PSIA, convertPressure, displayValue, numericValue, readValue, unitsFor, writeValue,
  type DisplayChoice, type PressureUnit, type UnitId, type UnitResult, type ValueKind,
} from "../src/core/units";

function valueOf<T>(result: UnitResult<T>): T {
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

function reasonOf(result: UnitResult<unknown>): string {
  if (result.ok) throw new Error("The value was accepted.");
  expect(result.reason).toMatch(/^[A-Z][^.!?]*[.]$/);
  return result.reason;
}

type Example = readonly [ValueKind, string, string, UnitId, number];
const examples: readonly Example[] = [
  ["pressure", "150 psig", "150", "psig", 150],
  ["pressureRating", " 10.3 bar g ", "10.3", "barg", 10.3],
  ["pressure", "-1 3/4 kPa(d)", "-1 3/4", "kPad", -1.75],
  ["pressure", "+.0200 MPa a", "+.0200", "MPaa", 0.02],
  ["size", "1 1/2 in", "1 1/2", "in", 1.5],
  ["size", '1-1/2"', "1-1/2", "in", 1.5],
  ["size", "DN 50", "50", "DN", 50],
  ["size", "NPS 2", "2", "NPS", 2],
  ["size", "NPS 1  1/4", "1  1/4", "NPS", 1.25],
  ["length", "2.4 m", "2.4", "m", 2.4],
  ["length", "25.4mm", "25.4", "mm", 25.4],
  ["length", "2,4 cm", "2,4", "cm", 2.4],
  ["length", " 002,4000 ft ", "002,4000", "ft", 2.4],
  ["length", "000.0500e+2 m", "000.0500e+2", "m", 5],
  ["length", "5'", "5", "ft", 5],
  ["length", `5' 6"`, `5' 6"`, "ft", 5.5],
  ["length", `0'  6-1/2"`, `0'  6-1/2"`, "ft", 6.5 / 12],
];

describe("reading a value", () => {
  it.each(examples)("reads %s input %s", (kind, input, text, unit, number) => {
    expect(valueOf(readValue(input, kind))).toEqual({ value: text, unit, marks: [] });
    expect(valueOf(numericValue(text))).toBe(number);
  });

  it("reads a unit in small or capital letters", () => {
    const read = (input: string, kind: ValueKind): unknown => { const r = readValue(input, kind); return r.ok ? [r.value.value, r.value.unit] : r.reason; };
    expect(read("150 PSIG", "pressure")).toEqual(["150", "psig"]);
    expect(read("10 kpa a", "pressure")).toEqual(["10", "kPaa"]);
    expect(read("dn 50", "size")).toEqual(["50", "DN"]);
    for (const kind of ["size", "pressure"] as const) expect(new Set(unitsFor(kind).map((u) => u.id.toLowerCase())).size).toBe(unitsFor(kind).length);
  });

  it("uses the current unit only when the field has no unit", () => {
    expect(valueOf(readValue("2.40", "length", "in"))).toEqual({ value: "2.40", unit: "in", marks: [] });
    expect(valueOf(readValue("2.40 m", "length", "in")).unit).toBe("m");
    expect(valueOf(readValue("150", "pressureRating", "psig")).unit).toBe("psig");
    expect(valueOf(readValue("2 1/2", "size", "NPS")).unit).toBe("NPS");
    expect(reasonOf(readValue("2", "length"))).toContain("unit");
    expect(reasonOf(readValue("2", "length", "psi"))).toContain("unit");
  });

  it("accepts a decimal comma only when the digits have one meaning", () => {
    for (const [text, n] of [["2,4", 2.4], [",005", 0.005], ["1234,567", 1234.567]] as const) {
      expect(valueOf(numericValue(text))).toBe(n);
    }
    for (const text of ["1,000", "-12,345", "+999,999", "1,000,000"]) {
      expect(reasonOf(readValue(text, "pressure", "psi"))).toContain("comma");
    }
  });

  it.each(["", "  ", "NaN", "Infinity", "-Infinity", "1e309", "1/0", "1 2/0", "2/3/4", "1.2.3", "2,3.4", "1 2", "1-2", "0x10"])(
    "refuses invalid number %j", (text) => {
      reasonOf(readValue(text, "size", "mm"));
      reasonOf(numericValue(text));
    },
  );

  it("reports numbers outside the calculation range", () => {
    for (const text of ["-1e-324", `1/${"9".repeat(310)}`, `0' 5e-324"`]) {
      reasonOf(numericValue(text));
      reasonOf(readValue(text, "length", "ft"));
    }
    expect(reasonOf(readValue("NaN", "size", "in"))).toContain("number");
    expect(valueOf(numericValue("0e-400"))).toBe(0);
    expect(reasonOf(convertPressure(1e-323, "Pa", "psi"))).toContain("small");
    for (const [text, message] of [["1e-323 Pa", "small"], ["1e308 MPa", "large"]] as const) {
      const v = valueOf(readValue(text, "pressure"));
      expect(reasonOf(displayValue("pressure", v, "US"))).toContain(message);
    }
  });

  it("checks the dimension and the sign of sizes and lengths", () => {
    for (const [kind, input] of [
      ["size", "-1/8 in"], ["size", "DN -5"], ["length", "-1-1/2 ft"], ["length", `-0' 6"`],
    ] as const) expect(reasonOf(readValue(input, kind))).toContain("zero");
    for (const [kind, input] of [
      ["size", `5' 6"`], ["length", "DN 50"], ["length", "1 psi"], ["pressure", "1 in"], ["pressureRating", "2 ft"],
      ["pressure", "1 mPa"], ["size", "1 yard"], ["length", `2' -6"`], ["length", `2' 6" m`],
    ] as const) reasonOf(readValue(input, kind));
    expect(valueOf(readValue("0 mm", "size")).value).toBe("0");
  });
});

describe("unit lists and pressure references", () => {
  const bases = ["psi", "bar", "kPa", "MPa", "Pa", "inHg", "mmHg"] as const;
  const refs = [["", "not stated"], ["g", "gauge"], ["a", "absolute"], ["d", "difference"]] as const;

  it("lists all the length and size units with their labels and systems", () => {
    const lengths = [["mm", "metric"], ["cm", "metric"], ["m", "metric"], ["in", "US"], ["ft", "US"]] as const;
    const listed = (kind: ValueKind) => unitsFor(kind).map(({ id, label, system }) => [id, label, system]);
    expect(listed("length")).toEqual(lengths.map(([id, system]) => [id, id, system]));
    expect(listed("size")).toEqual([...listed("length"), ["NPS", "NPS", "US"], ["DN", "DN", "metric"]]);
  });

  it.each(bases)("reads all four references of %s and lists them for pressures and ratings", (base) => {
    for (const [suffix, reference] of refs) {
      const id = `${base}${suffix}`;
      const label = base === "psi" || !suffix ? id : `${base} ${suffix}`;
      const system = base === "inHg" || base === "psi" ? "US" : "metric";
      for (const kind of ["pressure", "pressureRating"] as const) {
        const units = unitsFor(kind);
        expect(units).toHaveLength(28);
        expect(units.find((u) => u.id === id)).toMatchObject({ label, system, reference });
        for (const spelling of suffix ? [id, label, `${base} ${suffix}`, `${base}(${suffix})`] : [base]) {
          const v = valueOf(readValue(`2.00${spelling}`, kind));
          expect(v).toEqual({ unit: id, value: "2.00", marks: [] });
          expect(writeValue(v)).toBe(`2.00 ${label}`);
        }
      }
    }
  });

  it("uses the specified pressure factors without display rounding", () => {
    for (const [unit, pa] of [
      ["Pa", 1], ["kPa", 1000], ["MPa", 1000000], ["bar", 100000],
      ["psi", 6894.757293168361], ["inHg", 3386.389], ["mmHg", 133.322387415],
    ] as const) {
      expect(valueOf(convertPressure(1, unit, "Pa"))).toBe(pa);
      expect(valueOf(convertPressure(pa, "Pa", unit))).toBeCloseTo(1, 14);
    }
    expect(valueOf(convertPressure(1, "bar", "psi"))).toBeCloseTo(14.5038, 4);
    expect(valueOf(convertPressure(150, "psig", "barg"))).toBeCloseTo(10.34213593975, 10);
    expect(valueOf(convertPressure(-2, "bard", "kPad"))).toBe(-200);
  });

  it("uses the drawing's atmosphere for gauge and absolute pressure", () => {
    expect(valueOf(convertPressure(14.696, "psia", "psig"))).toBe(0);
    expect(valueOf(convertPressure(-14.696, "psig", "psia"))).toBe(0);
    expect(valueOf(convertPressure(0, "psig", "psia"))).toBe(DEFAULT_ATMOSPHERE_PSIA);
    const atmosphere = 12, absolute = (atmosphere + 150) * 6894.757293168361 / 100000;
    expect(valueOf(convertPressure(150, "psig", "bara", atmosphere))).toBeCloseTo(absolute, 13);
    expect(valueOf(convertPressure(absolute, "bara", "psig", atmosphere))).toBeCloseTo(150, 12);
    expect(valueOf(convertPressure(0, "Paa", "psig", atmosphere))).toBeCloseTo(-12, 12);
    expect(valueOf(convertPressure(5, "psig", "psia", 0))).toBe(5);
  });

  it("accepts vacuum down to zero absolute pressure and refuses lower values", () => {
    for (const kind of ["pressure", "pressureRating"] as const) {
      expect(valueOf(readValue("-14.696 psig", kind)).value).toBe("-14.696");
      expect(reasonOf(readValue("-14.697 psig", kind))).toContain("vacuum");
      expect(reasonOf(readValue("-0.001 kPa a", kind))).toContain("Absolute");
      expect(reasonOf(readValue("-1 bar g", kind, undefined, 12))).toContain("vacuum");
      expect(valueOf(readValue("-1 bar g", kind, undefined, 15)).unit).toBe("barg");
      expect(valueOf(readValue("-100 Pa d", kind)).unit).toBe("Pad");
      expect(valueOf(readValue("-100 psi", kind)).unit).toBe("psi");
    }
    expect(reasonOf(convertPressure(-15, "psig", "barg"))).toContain("vacuum");
    expect(reasonOf(convertPressure(-1, "bara", "psig"))).toContain("Absolute");
    for (const invalid of [NaN, Infinity, -Infinity, -1]) {
      expect(reasonOf(convertPressure(0, "Paa", "psig", invalid))).toContain("atmospheric");
    }
    for (const invalid of [NaN, Infinity, -Infinity]) reasonOf(convertPressure(invalid, "psi", "psi"));
  });

  it("can read a perfect vacuum again in every gauge unit", () => {
    for (const from of bases) for (const to of bases) {
      const vacuum = valueOf(convertPressure(0, `${from}a`, `${to}g`));
      expect(valueOf(convertPressure(vacuum, `${to}g`, `${from}a`))).toBe(0);
      const other = valueOf(convertPressure(vacuum, `${to}g`, `${from}g`));
      expect(valueOf(convertPressure(other, `${from}g`, "psia"))).toBe(0);
    }
  });

  it("keeps unstated references and differences through unit changes", () => {
    const units: readonly PressureUnit[] = ["psi", "psid", "psig", "psia"];
    for (const from of units) for (const to of units) {
      if (from === to || ([from, to].includes("psig") && [from, to].includes("psia"))) continue;
      expect(reasonOf(convertPressure(1, from, to))).toMatch(/reference|difference/);
    }
    expect(valueOf(convertPressure(1, "psi", "kPa"))).toBeCloseTo(6.894757293168361, 14);
    expect(valueOf(convertPressure(-1, "psid", "kPad"))).toBeCloseTo(-6.894757293168361, 14);
  });
});

describe("display and storage", () => {
  const conversions: readonly (readonly [ValueKind, string, DisplayChoice, string, UnitId])[] = [
    ["pressure", "150 psig", "metric", "10.3 bar g", "barg"],
    ["pressureRating", "14 psia", "metric", "96.5 kPa a", "kPaa"],
    ["pressure", "1 bar", "US", "14.5 psi", "psi"],
    ["pressure", "1.00000 bar", "US", "14.5038 psi", "psi"],
    ["pressure", "14.503773773020923 psig", "metric", "1 bar g", "barg"],
    ["pressure", "-2 psig", "metric", "-13.8 kPa g", "kPag"],
    ["pressure", "-150 psid", "metric", "-10.3 bar d", "bard"],
    ["pressure", "0 psi", "metric", "0 kPa", "kPa"],
    ["pressure", "-0 psid", "metric", "0 kPa d", "kPad"],
    ["length", "2.4 m", "US", "7.87 ft", "ft"],
    ["length", "2,4000 m", "US", "7.874 ft", "ft"],
    ["length", "304.7 mm", "US", "12 in", "in"],
    ["length", "304.8 mm", "US", "1 ft", "ft"],
    ["length", "1 in", "metric", "25.4 mm", "mm"],
    ["length", "39 in", "metric", "991 mm", "mm"],
    ["length", "40 in", "metric", "1.02 m", "m"],
    ["length", `5' 6"`, "metric", "1.68 m", "m"],
    ["length", `5' 6.0000"`, "metric", "1.6764 m", "m"],
    ["length", "1 1/2 in", "metric", "38.1 mm", "mm"],
    ["size", "2 m", "US", "78.7 in", "in"],
    ["size", "100 in", "metric", "2540 mm", "mm"],
    ["size", "1.2345 in", "metric", "31.356 mm", "mm"],
    ["size", "000.0012400 in", "metric", "0.031496 mm", "mm"],
    ["size", "1e-8 in", "metric", "0.000000254 mm", "mm"],
    ["length", "1e27 in", "metric", "25400000000000000000000000 m", "m"],
  ];
  it.each(conversions)("shows %s %s in %s as %s", (kind, input, choice, text, unit) => {
    const v = valueOf(readValue(input, kind));
    expect(valueOf(displayValue(kind, v, choice))).toEqual({ text, unit, converted: true });
  });

  it("uses the typed number and unit label in its own system", () => {
    for (const [kind, input] of examples) {
      const v = valueOf(readValue(input, kind));
      const system = unitsFor(kind).find((u) => u.id === v.unit)!.system;
      for (const choice of ["as typed", system] as const) {
        expect(valueOf(displayValue(kind, v, choice))).toEqual({ text: writeValue(v), unit: v.unit, converted: false });
      }
    }
  });

  it("switches nominal names only for listed pairs", () => {
    const nps = ["1/8", "1/4", "3/8", "1/2", "3/4", "1", "1 1/4", "1 1/2", "2", "2 1/2", "3",
      "4", "5", "6", "8", "10", "12", "14", "16", "18", "20", "24"];
    const dn = [6, 8, 10, 15, 20, 25, 32, 40, 50, 65, 80, 100, 125, 150, 200, 250, 300, 350, 400, 450, 500, 600];
    for (const [i, name] of nps.entries()) {
      const us = valueOf(readValue(`NPS ${name}`, "size")), metric = valueOf(readValue(`DN ${dn[i]}`, "size"));
      expect(valueOf(displayValue("size", us, "metric"))).toEqual({ text: writeValue(metric), unit: "DN", converted: true });
      expect(valueOf(displayValue("size", metric, "US"))).toEqual({ text: writeValue(us), unit: "NPS", converted: true });
    }
    const alternate = valueOf(readValue("NPS 1-1/2", "size"));
    expect(valueOf(displayValue("size", alternate, "metric")).text).toBe("DN 40");
    for (const text of ["NPS 15e-1", "NPS 001,5000", "NPS 6/4"]) {
      expect(valueOf(displayValue("size", valueOf(readValue(text, "size")), "metric")).text).toBe("DN 40");
    }
    for (const [input, choice] of [
      ["NPS 7.00", "metric"], ["DN 017", "US"], ["DN 50.000000000000001", "US"],
      ["NPS 2.00000000000000001", "metric"], ["NPS 2 1/100000000000000000", "metric"],
    ] as const) {
      const v = valueOf(readValue(input, "size"));
      expect(valueOf(displayValue("size", v, choice))).toEqual({ text: input, unit: v.unit, converted: false });
    }
  });

  it("writes and reads the exact number, unit and marks after a display change", () => {
    for (const [kind, input, text, unit] of examples) {
      for (const marks of [[], ["design"], ["measured", "approximate", "shop test", 'A["B"]', "measured"]]) {
        const v = Object.freeze({ ...valueOf(readValue(input, kind)), marks: Object.freeze(marks) });
        const encoded = writeValue(v);
        for (const choice of ["metric", "US", "as typed"] as const) valueOf(displayValue(kind, v, choice));
        expect(valueOf(readValue(encoded, kind))).toEqual({ value: text, unit, marks });
        expect(writeValue(v)).toBe(encoded);
      }
    }
    expect(writeValue(valueOf(readValue("150 psig", "pressure")))).toBe("150 psig");
    expect(writeValue(valueOf(readValue("1 1/2 in", "size")))).toBe("1 1/2 in");
    const vacuum = valueOf(readValue('-20 psig ["design"]', "pressure", undefined, 20));
    expect(valueOf(displayValue("pressure", vacuum, "metric")).text).toBe("-1.38 bar g");
    expect(valueOf(readValue(writeValue(vacuum), "pressure", undefined, 20))).toEqual(vacuum);
    for (const suffix of ['["design"', "[1]", '["design"] text']) {
      expect(reasonOf(readValue(`1 in ${suffix}`, "size"))).toContain("marks");
    }
  });
});
