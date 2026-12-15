import { describe, expect, it } from "vitest";
import {
  DEFAULT_ATMOSPHERE_PSIA, convertPressure, convertValue, displayValue, numericValue, readValue, unitsFor, writeValue,
  type DisplayChoice, type PressureUnit, type UnitId, type UnitResult, type ValueKind,
} from "../src/core/units";

function valueOf<T>(result: UnitResult<T>): T {
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

function reasonOf(result: UnitResult<unknown>): string {
  if (result.ok) throw new Error("The value was accepted.");
  expect(result.reason).toMatch(/^(?:[A-Z]|“).+\.$/);
  return result.reason;
}

type Example = readonly [ValueKind, string, string, UnitId, number];
function conversion(kind: ValueKind, text: string, to: UnitId, atmosphere = DEFAULT_ATMOSPHERE_PSIA) {
  const from = valueOf(readValue(text, kind, undefined, atmosphere));
  return convertValue(kind, from, to, atmosphere);
}

describe("equipment units", () => {
  it("matches flow factors in liters per second and keeps standard gas separate",() => {
    const gallon = 231 * .0254 ** 3 * 1000, foot = .3048 ** 3 * 1000;
    const factors = {gpm:gallon/60,gph:gallon/3600,gpd:gallon/86400,MGD:1e6*gallon/86400,cfm:foot/60,
      "ft³/s":foot,"mL/min":.001/60,"mL/s":.001,"L/h":1/3600,"L/min":1/60,"L/s":1,
      "m³/d":1000/86400,"m³/h":1000/3600,"m³/min":1000/60,"m³/s":1000,scfm:foot/60,"std L/min":1/60};
    expect(unitsFor("flow").map(u=>u.id).sort()).toEqual(Object.keys(factors).sort());
    for (const [unit,factor] of Object.entries(factors)) {
      const standard = unit === "scfm" || unit === "std L/min";
      const target = standard ? unit === "scfm" ? "std L/min" : "scfm" : unit === "L/s" ? "L/min" : "L/s";
      expect(Number(conversion("flow","1.00000000000000 "+unit,target)?.value)/(factor/factors[target])).toBeCloseTo(1,13);
    }
    expect(conversion("flow","30 scfm","cfm")).toBeUndefined();
    expect(conversion("flow","30 cfm","std L/min")).toBeUndefined();
  });
  it("converts head, bore, filter opening and referenced settings",() => {
    expect(conversion("head","1.0000 ft","m")?.value).toBe("0.3048");
    expect(conversion("bore","1 in","mm")?.value).toBe("25.4");
    expect(conversion("filterRating","1 µm","mm")?.value).toBe("0.001");
    expect(valueOf(readValue("50 mesh","filterRating")).unit).toBe("mesh");
    expect(conversion("filterRating","50 mesh","µm")).toBeUndefined();
    expect(conversion("filterRating","10 µm","mesh")).toBeUndefined();
    expect(conversion("setPressure","0 psig","psia",12)?.value).toBe("12");
    expect(readValue("-1 psia","setPressure").ok).toBe(false);
  });
  it("checks and converts both limits using the instrument's quantity",() => {
    for (const [kind,text,target,expected] of [
      ["pressureRange","-5 to 0 psig","psia","7 to 12"],["temperatureRange","-40 to 212 °F","°C","-40 to 100"],
      ["temperatureRange","-40 to 100 °C","°F","-40 to 212"],["conductivityRange","0 to 2000 uS/cm","mS/cm","0 to 2"],
      ["flowRange","0 to 60 L/min","L/s","0 to 1"],["levelRange","-1 to 2 ft","in","-12 to 24"],
    ] as const) {
      const from = valueOf(readValue(text+' ["design"]',kind,undefined,12));
      expect(convertValue(kind,from,target,12)).toEqual({unit:target,value:expected,marks:["design"]});
    }
    expect(readValue("0 to 100 %","levelRange").ok).toBe(true);
    // A pressure without a stated reference keeps that reference, so only its scale changes.
    expect(valueOf(displayValue("pressureRange",valueOf(readValue("0 to 100 psi","pressureRange")),"metric"))).toEqual({text:"0 to 6.895 bar",unit:"bar",converted:true});
    expect(conversion("levelRange","0 to 100 %","ft")).toBeUndefined();
    expect(readValue("5 to 1 gpm","flowRange").ok).toBe(false);
    expect(readValue("0 to 1 ft","pressureRange").ok).toBe(false);
    expect(readValue("0 in to 1 m","levelRange").ok).toBe(false);
    expect(readValue("20 °C","temperatureRange").ok).toBe(false);
  });
});

describe("unit choices", () => {
  it("matches the length and volume definitions at full working precision", () => {
    const lengths = {"µm":.001, mm:1, cm:10, dm:100, m:1000, km:1e6, in:25.4, ft:304.8, yd:914.4, mi:1609344};
    const volumes = {L:1, mL:.001, "µL":1e-6, cL:.01, dL:.1, hL:100, kL:1000, ML:1e6, gal:3.785411784,
      "imp gal":4.54609, qt:.946352946, pt:.473176473, "fl oz":.0295735295625, cup:.2365882365,
      bbl:158.987294928, "acre-ft":1233481.83754752, "µm³":1e-15, "mm³":1e-6, "cm³":.001, "dm³":1,
      "m³":1000, "km³":1e12, "in³":.016387064, "ft³":28.316846592, "yd³":764.554857984, "mi³":4168181825440.579584};
    for (const [kind, factors, base, other] of [["length",lengths,"mm","m"], ["capacity",volumes,"L","kL"]] as const) {
      expect(unitsFor(kind).map(u => u.id).sort()).toEqual(Object.keys(factors).sort());
      for (const [unit, factor] of Object.entries(factors)) {
        const result = conversion(kind, "1.00000000000000 " + unit, unit === base ? other : base);
        const expected = unit === base ? .001 : factor;
        expect(Number(result?.value) / expected, unit).toBeCloseTo(1,13);
      }
    }
  });

  it("reads names, plurals, powers and pressure references without changing the typed number", () => {
    for (const [kind, unit, names] of [
      ["length","µm",["um","μm","microns","micrometres"]], ["size","mi",["mile","miles"]],
      ["capacity","in³",["in^3","in3","in**3","cu in","cu. in.","cubic inches","in³"]],
      ["capacity","ft³",["cubic feet","ft^3"]], ["capacity","gal",["gallons","gal.","US gal","U.S. gallons"]],
      ["capacity","imp gal",["imperial gallons","UK gal"]], ["capacity","cup",["cup","cups"]],
      ["capacity","fl oz",["fluid ounces","fl. oz."]], ["capacity","acre-ft",["acre-feet","acre foot"]],
      ["capacity","mL",["millilitres","ml","mL"]], ["capacity","ML",["megaliters","ML"]],
      ["capacity","µL",["µL","μl","ul","microlitres"]], ["pressure","barg",["bar(g)","barg","bar g","bar gauge","bar (gage)"]],
      ["pressure","psig",["psi gauge","PSIG","psi(g)"]], ["pressure","inH2O",["inch of water","inches of water","inH₂O"]],
      ["pressure","mmHga",["millimetres of mercury absolute","mmHg abs"]], ["pressure","kgf/cm²d",["kgf/cm2 diff","kgf/cm^2(d)"]],
      ["pressure","mbar",["millibars","Millibars"]], ["pressure","MPa",["megapascals","N/mm²"]],
    ] as const) {
      for (const name of names) expect(valueOf(readValue("01.00 " + name, kind))).toEqual({value:"01.00", unit, marks:[]});
    }
  });

  it("names units of the wrong dimension and refuses ambiguous prefixes", () => {
    for (const [kind, unit] of [["capacity","psi"],["length","ml"],["size","Mm"],["size","ms"],["capacity","Ml"],
      ["capacity","cu p"],["capacity","in^-3"],["pressure","mPa"],["pressure","mPa(g)"],["pressure","Mbar"],
      ["pressure","MmH2O"],["pressure","kgf/cm^-2"]] as const) {
      expect(reasonOf(readValue("5 " + unit, kind))).toContain(`“${unit}” is not a unit for ${kind}. Use a unit such as`);
    }
  });

  it("rounds a conversion to the precision of its input plus one, with at least three figures", () => {
    expect(conversion("capacity","5000 gal","L")?.value).toBe("18927");
    expect(conversion("capacity","5000 in³","L")?.value).toBe("81.935");
    expect(conversion("length","3 mm","cm")?.value).toBe("0.3");
    expect(conversion("length","2 ft","m")?.value).toBe("0.61");
    expect(conversion("length","0.1000000000000000000 ft","in")?.value).toBe("1.2");
    expect(conversion("length",`2' 6"`,"in")?.value).toBe("30");
    expect(conversion("size","DN 50","NPS")?.value).toBe("2");
    expect(conversion("size","NPS 6/4","DN")?.value).toBe("40");
    expect(conversion("size","NPS 1/3","DN")).toBeUndefined();
    expect(conversion("size","DN 50","mm")).toBeUndefined();
    expect(conversion("capacity","1e308 ML","µL")).toBeUndefined();
    for (const target of ["bar","barg","psia"] as const) expect(conversion("pressure","1 psi",target)).toBeUndefined();
    expect(conversion("pressure","1 psig","bar")).toBeUndefined();
    expect(conversion("pressure","-2 bar d","psig")).toBeUndefined();
    expect(conversion("pressure","-2 bar d","kPad")?.value).toBe("-200");
  });

  it("applies the vacuum limit at the precision typed and rechecks the converted number", () => {
    for (const input of ["-14.7 psig","-14.70 psig","-14,7 psig","-147e-1 psig","-1.01 bar g","-14.696 psig"]) {
      expect(conversion("pressure",input,"psia")?.value).toBe("0");
    }
    for (const input of ["-20 psig","-14.700 psig","-14.697 psig","-1.02 bar g","-0.001 psia"]) {
      expect(readValue(input,"pressure").ok,input).toBe(false);
    }
    for (const {id,reference} of unitsFor("pressure")) if (reference === "gauge") {
      const result = conversion("pressure","0 psia",id);
      expect(result,id).toBeDefined();
      expect(valueOf(readValue(writeValue(result!),"pressure")).unit).toBe(id);
      expect(convertValue("pressure",result!,"psia")?.value,id).toBe("0");
    }
    expect(conversion("pressure","-11.8 psig","Paa",11.83)?.value).toBe("0");
    expect(conversion("pressure","-10.56 psig","psia",10.555)?.value).toBe("0");
    expect(conversion("pressure","-10.55 psig","psia",10.555)?.value).toBe("0.005");
    const half = conversion("pressure","0 psia","psig",2.675)!;
    expect(half.value).toBe("-2.68");
    expect(convertValue("pressure",half,"psia",2.675)?.value).toBe("0");
    expect(readValue("-11.84 psig","pressure",undefined,11.83).ok).toBe(false);
  });
});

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
      ["pressure", "1 mPa"], ["size", "1 quart"], ["length", `2' -6"`], ["length", `2' 6" m`],
    ] as const) reasonOf(readValue(input, kind));
    expect(valueOf(readValue("0 mm", "size")).value).toBe("0");
  });
});

describe("unit lists and pressure references", () => {
  const bases = ["psi","ksi","psf","bar","mbar","Pa","hPa","kPa","MPa","atm","torr","mmHg","inHg",
    "mmH2O","cmH2O","inH2O","ftH2O","mH2O","kgf/cm²"] as const;
  const refs = [["", "not stated"], ["g", "gauge"], ["a", "absolute"], ["d", "difference"]] as const;

  it("lists all the length and size units with their labels and systems", () => {
    const lengths = [["µm","metric"], ["mm","metric"], ["cm","metric"], ["dm","metric"], ["m","metric"], ["km","metric"],
      ["in","US"], ["ft","US"], ["yd","US"], ["mi","US"]] as const;
    const listed = (kind: ValueKind) => unitsFor(kind).map(({ id, label, system }) => [id, label, system]);
    expect(listed("length")).toEqual(lengths.map(([id, system]) => [id, id, system]));
    expect(listed("size")).toEqual([...listed("length"), ["NPS", "NPS", "US"], ["DN", "DN", "metric"]]);
  });

  it.each(bases)("reads all four references of %s and lists them for pressures and ratings", (base) => {
    for (const [suffix, reference] of refs) {
      const id = `${base}${suffix}`;
      const label = base === "psi" || !suffix ? id : `${base} ${suffix}`;
      const system = ["psi","ksi","psf","inHg","inH2O","ftH2O"].includes(base) ? "US" : "metric";
      for (const kind of ["pressure", "pressureRating"] as const) {
        const units = unitsFor(kind);
        expect(units).toHaveLength(bases.length * refs.length);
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
      ["psi", 6894.757293168361], ["inHg", 3386.388640341], ["mmHg", 133.322387415],
      ["ksi", 6894757.29316836], ["psf", 47.8802589803358], ["mbar", 100], ["hPa", 100],
      ["atm", 101325], ["torr", 133.32236842105263], ["mmH2O", 9.80665], ["cmH2O", 98.0665],
      ["mH2O", 9806.65], ["inH2O", 249.08891], ["ftH2O", 2989.06692], ["kgf/cm²", 98066.5],
    ] as const) {
      expect(valueOf(convertPressure(1, unit, "Pa")) / pa).toBeCloseTo(1, 14);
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
      expect(reasonOf(readValue("-1.0 bar g", kind, undefined, 12))).toContain("vacuum");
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
    expect(valueOf(displayValue("pressure", vacuum, "metric", 20)).text).toBe("-1.38 bar g");
    expect(valueOf(readValue(writeValue(vacuum), "pressure", undefined, 20))).toEqual(vacuum);
    for (const suffix of ['["design"', "[1]", '["design"] text']) {
      expect(reasonOf(readValue(`1 in ${suffix}`, "size"))).toContain("marks");
    }
  });
});
