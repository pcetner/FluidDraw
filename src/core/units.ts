// A drawing keeps the typed number. Only a converted display uses a rounded number.

const rangeQuantities = {pressureRange:"pressure", temperatureRange:"temperature", flowRange:"flow",
  levelRange:"level", conductivityRange:"conductivity"} as const;
export type RangeKind = keyof typeof rangeQuantities;
export type ValueKind = "size" | "pressure" | "pressureRating" | "length" | "capacity" | "head" | "bore"
  | "flow" | "setPressure" | "filterRating" | "temperature" | "level" | "conductivity" | RangeKind;
export const isRange = (kind: ValueKind): kind is RangeKind => Object.hasOwn(rangeQuantities,kind);
/** Kinds that measure the same thing, such as a set pressure and a pressure range, use the same units. */
export const unitGroup = (kind: ValueKind): ValueKind => isRange(kind) ? rangeQuantities[kind]
  : kind === "pressureRating" || kind === "setPressure" ? "pressure" : kind;
export type UnitSystem = "metric" | "US";
export type DisplayChoice = "as typed" | UnitSystem;
export type PressureReference = "gauge" | "absolute" | "difference" | "not stated";

// NIST SP 811, appendix B. The international inch is exactly 25.4 mm.
export const millimetres = { "µm": .001, mm: 1, cm: 10, dm: 100, m: 1000, km: 1e6, in: 25.4, ft: 304.8, yd: 914.4, mi: 1609344 } as const;
// These definitions are exact before floating-point evaluation. One pound is 0.45359237 kg.
// Both columns use conventional densities (1000 and 13595.1 kg/m³) and standard gravity.
const gravity = 9.80665, psi = .45359237 * gravity / .0254 ** 2, mmHg = 13.5951 * gravity;
const pascals = {
  psi, ksi: 1000 * psi, psf: psi / 144, Pa: 1, hPa: 100, kPa: 1000, MPa: 1e6, mbar: 100, bar: 1e5,
  atm: 101325, torr: 101325 / 760, mmHg, inHg: 25.4 * mmHg, mmH2O: gravity, cmH2O: 10 * gravity,
  inH2O: 25.4 * gravity, ftH2O: 304.8 * gravity, mH2O: 1000 * gravity, "kgf/cm²": 10000 * gravity,
} as const;
const references = { "": "not stated", g: "gauge", a: "absolute", d: "difference" } as const;
type LengthUnit = keyof typeof millimetres;
type PressureBase = keyof typeof pascals;
export type PressureUnit = `${PressureBase}${keyof typeof references}`;
// The US liquid gallon is exactly 231 cubic inches. The imperial gallon is exactly 4.54609 L.
// Oil barrels contain 42 US gallons. An acre-foot contains 43560 international cubic feet.
const gallon = 3.785411784;
const cubes = Object.fromEntries(Object.entries(millimetres).map(([u, mm]) => [u + "³", (mm / 100) ** 3])) as Record<`${LengthUnit}³`, number>;
const litres = { L: 1, mL: .001, "µL": 1e-6, cL: .01, dL: .1, hL: 100, kL: 1000, ML: 1e6,
  gal: gallon, "imp gal": 4.54609, qt: gallon / 4, pt: gallon / 8, "fl oz": gallon / 128,
  cup: gallon / 16, bbl: 42 * gallon, "acre-ft": 43560 * cubes["ft³"], ...cubes };
type VolumeUnit = keyof typeof litres;
// NIST SP 811, Appendix B. Flow factors are liters per second, from the exact volume and time definitions.
export const litresPerSecond = {gpm:gallon/60, gph:gallon/3600, "L/min":1/60, "L/s":1, "L/h":1/3600, gpd:gallon/86400, MGD:1e6*gallon/86400, "m³/d":1000/86400,
  "m³/h":1000/3600, "m³/s":1000, "m³/min":1000/60, "mL/min":.001/60, "mL/s":.001,
  cfm:cubes["ft³"]/60, "ft³/s":cubes["ft³"], scfm:cubes["ft³"]/60, "std L/min":1/60};
export type FlowUnit = keyof typeof litresPerSecond;
export type UnitId = LengthUnit | PressureUnit | VolumeUnit | FlowUnit | "DN" | "NPS" | "mesh" | "°F" | "°C" | "%" | "µS/cm" | "mS/cm";

export interface UnitValue {
  /** A length in feet and inches keeps both numbers and both unit signs here. */
  readonly value: string;
  readonly unit: UnitId;
  readonly marks: readonly string[];
}

export interface Unit {
  readonly id: UnitId;
  readonly label: string;
  readonly system: UnitSystem;
  readonly reference?: PressureReference;
}

export type UnitResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };
const good = <T>(value: T): UnitResult<T> => ({ ok: true, value });
const problem = (reason: string) => ({ ok: false, reason }) as const;
const finite = (n: number) => Number.isFinite(n) ? good(n) : problem("Enter a finite number.");

export const DEFAULT_ATMOSPHERE_PSIA = 14.696;

const usLength = (id: string) => ["in", "ft", "yd", "mi"].includes(id);
const lengthUnits = (Object.keys(millimetres) as LengthUnit[]).map((id) => ({
  id, label: id, system: usLength(id) ? "US" : "metric",
} as const));
const sizeUnits = [...lengthUnits, { id: "NPS", label: "NPS", system: "US" }, { id: "DN", label: "DN", system: "metric" }] as const;
const pressureUnits = (Object.keys(pascals) as PressureBase[]).flatMap((base) =>
  (Object.keys(references) as (keyof typeof references)[]).map((suffix) => ({
    id: `${base}${suffix}`, label: suffix && base !== "psi" ? `${base} ${suffix}` : `${base}${suffix}`,
    system: ["psi", "ksi", "psf", "inHg", "inH2O", "ftH2O"].includes(base) ? "US" : "metric",
    base, suffix, reference: references[suffix],
  } as const)));
const volumeUnits = (Object.keys(litres) as VolumeUnit[]).map(id => ({id, label:id,
  system: (id.endsWith("³") ? usLength(id.slice(0,-1)) : ["gal","imp gal","qt","pt","fl oz","cup","bbl","acre-ft"].includes(id)) ? "US" : "metric"} as const));
const unit = (id: UnitId, system: UnitSystem = "metric"): Unit => ({id,label:id,system});
const flowAliases: Readonly<Record<string, FlowUnit>> = {"gal/min":"gpm","gal/h":"gph","gal/d":"gpd","ft3/min":"cfm",lpm:"L/min",lps:"L/s"};
const flowUnits = (Object.keys(litresPerSecond) as FlowUnit[]).map(id => unit(id, ["gpm","gph","gpd","MGD","cfm","ft³/s","scfm"].includes(id) ? "US" : "metric"));
const temperatureUnits = [unit("°F","US"),unit("°C")], conductivityUnits = [unit("µS/cm"),unit("mS/cm")];
const levelUnits = [unit("in","US"),unit("ft","US"),unit("m"),unit("%")];
const filterUnits = [unit("µm"),unit("mesh"),...lengthUnits.filter(u => u.id !== "µm")];
const allUnits = [...sizeUnits, ...pressureUnits, ...volumeUnits, ...flowUnits, ...temperatureUnits, ...conductivityUnits, unit("%"),unit("mesh")];
const pressureUnit = (id: UnitId) => pressureUnits.find((unit) => unit.id === id);

export function unitsFor(kind: ValueKind): readonly Unit[] {
  if (isRange(kind)) return unitsFor(rangeQuantities[kind]);
  if (kind === "flow") return flowUnits;
  if (kind === "temperature") return temperatureUnits;
  if (kind === "conductivity") return conductivityUnits;
  if (kind === "level") return levelUnits;
  if (kind === "filterRating") return filterUnits;
  if (kind === "capacity") return volumeUnits;
  if (kind === "size") return sizeUnits;
  if (kind === "length" || kind === "head" || kind === "bore") return lengthUnits;
  return pressureUnits;
}

const flow: readonly UnitId[] = ["gpm","L/min","m³/h","gph","cfm","scfm","L/s"];
const pressureChoices: readonly UnitId[] = ["psig","barg","kPag","psia","bara"];
export const commonUnits: Record<ValueKind, readonly UnitId[]> = {
  flow, flowRange:flow, head:["ft","m"], bore:["in","mm"], filterRating:["µm","mesh","mm","in"],
  setPressure:pressureChoices, pressureRange:pressureChoices,
  temperature:temperatureUnits.map(u=>u.id), temperatureRange:temperatureUnits.map(u=>u.id),
  conductivity:conductivityUnits.map(u=>u.id), conductivityRange:conductivityUnits.map(u=>u.id),
  level:levelUnits.map(u=>u.id), levelRange:levelUnits.map(u=>u.id),
  capacity: ["gal", "L", "m³", "ft³", "in³"], length: ["ft", "in", "m", "mm"],
  size: ["in", "mm", "DN", "NPS"], pressure: pressureChoices,
  pressureRating: pressureChoices,
};

const lengths: Record<LengthUnit, string[]> = {
  "µm": ["um", "micrometer", "micron"], mm: ["millimeter"], cm: ["centimeter"], dm: ["decimeter"],
  m: ["meter"], km: ["kilometer"], in: ['"', "inch", "inches"], ft: ["'", "foot", "feet"], yd: ["yard"], mi: ["mile"],
};
const volumes = {
  L: ["liter"], mL: ["milliliter"], "µL": ["ul", "microliter"], cL: ["centiliter"], dL: ["deciliter"],
  hL: ["hectoliter"], kL: ["kiloliter"], ML: ["megaliter"], "cm³": ["cc"],
  gal: ["gallon", "us gal", "us gallon", "us liquid gallon"], "imp gal": ["imperial gal", "imperial gallon", "imp gallon", "uk gal", "uk gallon"],
  qt: ["quart", "us quart"], pt: ["pint", "us pint"], "fl oz": ["fluid ounce", "fluid oz", "us fl oz", "us fluid ounce"],
  cup: ["us cup"], bbl: ["barrel", "oil barrel"], "acre-ft": ["acre foot", "acre feet"],
};
const pressures: Record<PressureBase, string[]> = {
  psi: ["lb/in2", "lbs/in2", "lbf/in2", "pound per square inch", "pounds per square inch", "pound-force per square inch", "pounds-force per square inch"],
  ksi: ["kip per square inch", "kips per square inch", "kilopounds per square inch"],
  psf: ["lb/ft2", "lbf/ft2", "pounds per square foot", "pound per square foot", "pound-force per square foot", "pounds-force per square foot"],
  Pa: ["pascal"], hPa: ["hectopascal"], kPa: ["kilopascal"], MPa: ["megapascal", "N/mm2"], mbar: ["millibar"], bar: [],
  atm: ["atmosphere", "standard atmosphere"], torr: [], mmHg: ["millimeters of mercury"], inHg: ["inches of mercury"],
  mmH2O: ["millimeters of water"], cmH2O: ["centimeters of water"], inH2O: ["inches of water"],
  ftH2O: ["feet of water"], mH2O: ["meters of water"],
  "kgf/cm²": ["kg/cm2", "kgfcm2", "kilogram-force per square centimeter", "kilograms-force per square centimeter"],
};
function spelling(text: string): string {
  return text.replace(/(?<=[a-z])-(?=[a-z])/gi, "").replace(/[.\s]/g, "").replace(/μ/g, "µ").replace(/(?:\*\*|\^)(?=[23])/g, "")
    .replace(/²|₂/g, "2").replace(/³/g, "3").replace(/metre/gi, "meter").replace(/litre/gi, "liter").toLowerCase();
}
function aliases<U extends string>(entries: Partial<Record<U, string[]>>) {
  const map = new Map<string, U>();
  for (const id of Object.keys(entries) as U[]) {
    for (const name of [id, ...entries[id]!]) {
      const word = spelling(name);
      map.set(word, id);
      if (/(?:meter|micron|mile|yard|liter|gallon|quart|pint|ounce|cup|barrel|bar|pascal|atmosphere|torr|gal|bbl|qt|pt)$/i.test(name)) map.set(word + "s", id);
      map.set(word.replace(/(meter)s(?=of)/, "$1").replace(/^inchesof/, "inchof").replace(/^feetof/, "footof"), id);
    }
  }
  return map;
}
const lengthNames = aliases(lengths), volumeNames = aliases(volumes), pressureNames = aliases(pressures);
function lengthName(text: string): LengthUnit | undefined {
  return /^Mm\.?$/.test(text) ? undefined : lengthNames.get(spelling(text));
}
function volumeName(text: string): VolumeUnit | undefined {
  const symbol = text.replace(/[.\s]/g, "");
  if (/^ml$/i.test(symbol)) return symbol === "Ml" ? undefined : symbol === "ML" ? "ML" : "mL";
  if (/^cups?\.?$/i.test(text)) return "cup";
  const cube = /^(?:cubic|cu\.?)\s*(.+)$/i.exec(text) ?? /^(.+?)\s*(?:\^3|\*\*3|³|3)$/.exec(text);
  if (!cube) return volumeNames.get(spelling(text));
  const side = lengthName(cube[1]!.trim());
  return side && `${side}³`;
}
function pressureName(text: string): PressureUnit | undefined {
  const baseOf = (s: string) => {
    const id = pressureNames.get(spelling(s));
    const symbol = s.replace(/[.\s]/g, "").replace(/₂/g, "2");
    if (id === "MPa" && /^mP/.test(symbol)) return;
    if (id?.startsWith("m") && symbol.toLowerCase() === id.toLowerCase() && symbol.startsWith("M") &&
        (symbol !== symbol.toUpperCase() || id !== "mmHg")) return;
    return id;
  };
  const bare = baseOf(text);
  if (bare) return bare;
  const ref = /\s*(?:\(\s*(gauge|gage|absolute|abs|difference|differential|diff|[gad])\s*\)|(gauge|gage|absolute|abs|difference|differential|diff|[gad]))$/i.exec(text);
  if (!ref) return;
  const base = baseOf(text.slice(0,ref.index).trim());
  const suffix = (ref[1] ?? ref[2])![0]!.toLowerCase() as "g" | "a" | "d";
  return base && `${base}${suffix}`;
}

function unitName(kind: ValueKind, text: string): UnitId | undefined {
  if (kind === "capacity") return volumeName(text);
  if (kind === "size" && /^(DN|NPS)$/i.test(text)) return text.toUpperCase() as "DN" | "NPS";
  if (kind === "flow") {
    const name = spelling(text);
    if (Object.hasOwn(flowAliases,name)) return flowAliases[name];
    if (/^ML[ /]/.test(text)) return;
  }
  if (kind === "conductivity" && /^[uµμ]s\/cm$/i.test(text)) return "µS/cm";
  if (kind === "conductivity" && /^M/.test(text)) return;
  if (kind === "filterRating") return /^mesh$/i.test(text) ? "mesh" : lengthName(text);
  if (kind === "level") {
    const id = text === "%" ? "%" : lengthName(text);
    return levelUnits.some(u => u.id === id) ? id : undefined;
  }
  if (kind === "flow" || kind === "temperature" || kind === "conductivity")
    return unitsFor(kind).find(u => spelling(u.label) === spelling(text))?.id;
  if (kind === "length" || kind === "size" || kind === "head" || kind === "bore") return lengthName(text);
  return pressureName(text);
}

// ----------------------------------------------------------- typed numbers

const feetAndInches = /^([+-]?)(\d+)\s*'([^'"]+)"$/;
export const isFeetAndInches = (text: string): boolean => feetAndInches.test(text.trim());
const fraction = /^([+-]?)(?:(\d+)(?:[ \t]+|-))?(\d+)\/(\d+)$/;
const decimal = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/;

function scalar(text: string): UnitResult<number> {
  const parts = fraction.exec(text);
  if (parts) {
    const denominator = Number(parts[4]);
    if (denominator === 0) return problem("Use a fraction with a nonzero denominator.");
    if (!Number.isFinite(denominator)) return problem("The denominator is too large to calculate.");
    const magnitude = Number(parts[2] ?? 0) + Number(parts[3]) / denominator;
    return finite(parts[1] === "-" ? -magnitude : magnitude);
  }
  if (/^[+-]?\d{1,3}(?:,\d{3})+(?:[eE][+-]?\d+)?$/.test(text)) {
    return problem("Use a decimal point or remove the comma to show which number you mean.");
  }
  if (!decimal.test(text)) return problem("Enter a finite number or a fraction.");
  const n = Number(text.replace(",", "."));
  if (n === 0 && /[1-9]/.test(text.split(/[eE]/)[0]!)) return problem("This number is too small to calculate.");
  return finite(n);
}

/** Read a number for calculation. A length with both unit signs gives feet. */
export function numericValue(text: string): UnitResult<number> {
  const trimmed = text.trim();
  const parts = feetAndInches.exec(trimmed);
  if (!parts) return scalar(trimmed);
  const inchText = parts[3]!.trim();
  if (/^[+-]/.test(inchText)) return problem("Put the sign before the feet.");
  const inches = scalar(inchText);
  if (!inches.ok) return inches;
  const feet = Number(parts[2]) + inches.value / 12;
  if (feet === 0 && inches.value !== 0) return problem("This length is too small to calculate.");
  return finite(parts[1] === "-" ? -feet : feet);
}

// --------------------------------------------------------------- pressure

function pressureIn(amount: number, from: PressureBase, to: PressureBase): number {
  return pascals[from] < pascals[to] ? amount / (pascals[to] / pascals[from]) : amount * (pascals[from] / pascals[to]);
}

// Treat both sides of a rounded vacuum as zero absolute. A fraction has no decimal places to round to.
function typedPressure(n: number, text: string, unit: PressureUnit, atmosphere: number): number {
  const p = pressureUnit(unit)!;
  if (p.reference !== "gauge" || n >= 0 || !decimal.test(text)) return n;
  const limit = -pressureIn(atmosphere, "psi", p.base);
  const [mantissa, exponent] = text.split(/[eE]/);
  const places = (mantissa!.split(/[.,]/)[1]?.length ?? 0) - Number(exponent ?? 0);
  if (!Number.isFinite(limit)) return n;
  // Round the decimal digits directly, including halfway cases and scientific notation.
  const [coefficient, power] = Math.abs(limit).toExponential().split("e");
  const digits = coefficient!.replace(".", ""), keep = Number(power) + places + 1;
  if (keep >= digits.length || keep < 0) return n;
  const magnitude = BigInt(digits.slice(0,keep)) + (digits[keep]! >= "5" ? 1n : 0n);
  const rounded = -Number(`${magnitude}e${-places}`);
  return n === rounded ? limit : n;
}

/** Convert a pressure without rounding. The atmosphere is in absolute psi. */
export function convertPressure(
  amount: number | string, from: PressureUnit, to: PressureUnit, atmospherePsia = DEFAULT_ATMOSPHERE_PSIA,
): UnitResult<number> {
  if (typeof amount === "string") {
    const text = amount.trim(), n = scalar(text);
    if (!n.ok) return n;
    amount = typedPressure(n.value, text, from, atmospherePsia);
  }
  if (!Number.isFinite(amount)) return problem("Enter a finite pressure.");
  const source = pressureUnit(from)!, target = pressureUnit(to)!;
  if (source.reference !== target.reference) {
    if (source.reference === "not stated" || target.reference === "not stated") {
      return problem("A pressure with no stated reference must keep that reference.");
    }
    if (source.reference === "difference" || target.reference === "difference") {
      return problem("A pressure difference can only convert to another pressure difference.");
    }
  }
  const gauge = source.reference === "gauge";
  if ((gauge || target.reference === "gauge") && (!Number.isFinite(atmospherePsia) || atmospherePsia < 0)) {
    return problem("Enter a finite atmospheric pressure of zero or more in absolute psi.");
  }
  const atmosphere = pressureIn(atmospherePsia, "psi", source.base);
  if (source.reference === "absolute" && amount < 0) return problem("Absolute pressure must be zero or more.");
  if (gauge && amount < -atmosphere) return problem("This gauge pressure is below a perfect vacuum at the given atmospheric pressure.");
  const adjusted = source.reference === target.reference ? amount : gauge ? amount + atmosphere : amount - atmosphere;
  const converted = pressureIn(adjusted, source.base, target.base);
  if (!Number.isFinite(converted)) return problem("The converted pressure is too large to calculate.");
  if (converted === 0 && adjusted !== 0) return problem("The converted pressure is too small to calculate.");
  if (target.reference === "gauge") {
    // Use the same vacuum limit that a reader of the target unit will use.
    const vacuum = -pressureIn(atmospherePsia, "psi", target.base);
    if (amount === (gauge ? -atmosphere : 0)) return finite(vacuum || 0);
    return finite(Math.max(vacuum, converted));
  }
  return finite(converted);
}

// ---------------------------------------------------------- read and write

/** Read a field or a saved value. A field with no unit uses its current unit. */
export function readValue(input: string, kind: ValueKind, currentUnit?: UnitId, atmospherePsia = DEFAULT_ATMOSPHERE_PSIA): UnitResult<UnitValue> {
  const bracket = input.indexOf("[");
  const field = (bracket < 0 ? input : input.slice(0, bracket)).trim();
  let marks: string[] = [];
  if (bracket >= 0) {
    try {
      const list: unknown = JSON.parse(input.slice(bracket));
      if (!Array.isArray(list) || !list.every((mark) => typeof mark === "string")) return problem("Give the marks as a list of words in double quotes.");
      marks = list;
    } catch {
      return problem("Give the marks as a list of words in double quotes.");
    }
  }
  if (!field) return problem("Enter a number.");

  if (isRange(kind)) {
    const ends = field.split(/\s+to\s+/i);
    if (ends.length !== 2) return problem("Enter the lower and upper limits, for example 0 to 100.");
    const quantity = rangeQuantities[kind];
    const upper = readValue(ends[1]!,quantity,currentUnit,atmospherePsia);
    if (!upper.ok) return upper;
    const lower = readValue(ends[0]!,quantity,upper.value.unit,atmospherePsia);
    if (!lower.ok) return lower;
    if (lower.value.unit !== upper.value.unit) return problem("Use the same unit for both limits.");
    const a = numericValue(lower.value.value), b = numericValue(upper.value.value);
    if (!a.ok || !b.ok || a.value > b.value) return problem("Enter the lower limit first.");
    return good({value:lower.value.value+" to "+upper.value.value, unit:upper.value.unit, marks});
  }

  let text = field, name: string | undefined = currentUnit ?? (kind === "capacity" ? "gal" : undefined);
  const nominal = /^(DN|NPS)\s*/i.exec(field);
  const compound = feetAndInches.test(field);
  if (compound) {
    if (kind !== "length" && kind !== "head" && kind !== "bore") return problem("Use feet and inches together only for a length.");
    name = "ft";
  } else if (nominal) {
    name = nominal[1];
    text = field.slice(nominal[0].length);
  } else {
    const split = /^([+-]?(?:[\d.,]+(?:[eE][+-]?\d+)?)(?:(?:[ \t]+|-)\d+)?(?:\/\d+)?)\s*([^\d\s.,/+-].*)$/.exec(field);
    if (split && !decimal.test(field)) {
      text = split[1]!;
      name = split[2]!;
    }
  }
  const number = kind === "capacity" ? capacityNumber(text) : compound ? numericValue(text) : scalar(text);
  if (!number.ok) return number;
  const id = name && unitName(kind, name);
  const what = kind.replace(/[A-Z]/g,c => " "+c.toLowerCase());
  if (!id) {
    const examples = kind === "capacity" ? "gal, in³, or bbl" : kind === "size" ? "in, mm, or DN"
      : kind === "length" ? "ft, m, or mm" : unitsFor(kind) === pressureUnits ? "psig, bar, or inHg" : commonUnits[kind].join(", ");
    return problem(name ? `“${name}” is not a unit for ${what}. Use a unit such as ${examples}.` : `Enter a unit for ${what}, such as ${examples}.`);
  }
  const pressure = pressureUnit(id);
  if (pressure) {
    const checked = convertPressure(typedPressure(number.value, text, pressure.id, atmospherePsia), pressure.id, pressure.id, atmospherePsia);
    if (!checked.ok) return checked;
  } else if (number.value < 0 && kind !== "temperature" && kind !== "level") {
    return problem(`Enter a ${kind} of zero or more.`);
  }
  return good({ value: text, unit: id, marks });
}

// Capacity uses American thousands separators. Other value fields still accept decimal commas.
function capacityNumber(text: string): UnitResult<number> {
  if (!text.includes(",")) return scalar(text);
  if (!/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text))
    return problem("Separate thousands with commas and decimals with a period.");
  return scalar(text.replaceAll(",",""));
}

/** State rates keep the typed value and use liters per second for conservation. */
export function parseFlowRate(text: unknown, currentUnit?: UnitId) {
  if (typeof text !== "string" || text.includes("[")) return problem("Enter a flow rate with a unit, such as 20 gpm.");
  const parsed = readValue(text,"flow",currentUnit);
  const positive = "Use a flow rate greater than zero.";
  if (!parsed.ok) {
    const bare = numericValue(text);
    return problem(text.trimStart().startsWith("-") || bare.ok && bare.value <= 0 ? positive : parsed.reason);
  }
  const number = numericValue(parsed.value.value);
  if (!number.ok) return number;
  const unit = parsed.value.unit as FlowUnit, rate = number.value * litresPerSecond[unit];
  if (rate <= 0) return problem(positive);
  if (!Number.isFinite(rate)) return problem("Use a smaller flow rate.");
  return good({...parsed.value,unit,rate});
}

export function readFlowRate(text: unknown) {
  const parsed = parseFlowRate(text);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.value;
}

export function readCapacity(text: string): UnitValue {
  const parsed = readValue(text,"capacity");
  if (!parsed.ok) throw new Error(parsed.reason);
  if (text.includes("[")) throw new Error("Enter the capacity as a number and a volume unit.");
  return parsed.value;
}

function labelled(text: string, unit: Unit): string {
  if (unit.id === "DN" || unit.id === "NPS") return `${unit.label} ${text}`;
  if (unit.id === "ft" && feetAndInches.test(text)) return text;
  return `${text} ${unit.label}`;
}

/** Keep marks after the unit as a list of quoted words. */
export function writeValue(value: UnitValue): string {
  const field = labelled(value.value, allUnits.find((unit) => unit.id === value.unit)!);
  return value.marks.length ? `${field} ${JSON.stringify(value.marks)}` : field;
}

// ---------------------------------------------------------------- display

/** The two names of each nominal pipe size. */
const nominalPairs: readonly (readonly [string, number])[] = [
  ["1/8", 6], ["1/4", 8], ["3/8", 10], ["1/2", 15], ["3/4", 20], ["1", 25], ["1 1/4", 32],
  ["1 1/2", 40], ["2", 50], ["2 1/2", 65], ["3", 80], ["4", 100], ["5", 125], ["6", 150],
  ["8", 200], ["10", 250], ["12", 300], ["14", 350], ["16", 400], ["18", 450], ["20", 500], ["24", 600],
];

/** Check the typed digits when the numeric value matches a table entry. */
function exactNominal(text: string, n: number): boolean {
  const parts = fraction.exec(text);
  if (parts) {
    // All listed sizes are whole multiples of one eighth.
    const denominator = BigInt(parts[4]!);
    const numerator = BigInt(parts[2] ?? 0) * denominator + BigInt(parts[3]!);
    return numerator * 8n === BigInt(n * 8) * denominator;
  }
  const digits = (s: string) => s.split(/[eE]/)[0]!.replace(/[+.,]/g, "").replace(/^0+|0+$/g, "");
  return digits(text) === digits(String(n));
}

function significantFigures(text: string, n: number, forEdit = false): number {
  if (n === 0) return 3;
  const feet = feetAndInches.exec(text);
  const last = feet ? feet[3]!.trim() : text;
  const ratio = fraction.exec(last);
  const [mantissa = "", exponent = "0"] = last.split(/[eE]/);
  const decimals = mantissa.split(/[.,]/)[1];
  // Count from the first digit of the total to the last place the user gave.
  // In a fraction the last place is one step of the denominator.
  const magnitude = Math.log10(Math.abs(n)) + (feet ? Math.log10(12) : 0);
  let count: number;
  if (ratio) count = 1 + Math.floor(magnitude + Math.log10(Number(ratio[4])));
  else if (feet) count = 1 + Math.floor(magnitude) + (decimals?.length ?? 0) - Number(exponent);
  else {
    const digits = decimals === undefined && !forEdit ? mantissa.replace(/0+$/, "") : mantissa.replace(/[.,]/, "");
    count = digits.replace(/^[+-]?0*/, "").length;
  }
  return Math.max(3, Math.min(15, count + (forEdit ? 1 : 0)));
}

function nominalText(source: UnitValue, n: number, target: UnitId): string | undefined {
  if ((source.unit !== "DN" || target !== "NPS") && (source.unit !== "NPS" || target !== "DN")) return;
  for (const [nps, dn] of nominalPairs) {
    if (source.unit === "DN" && dn === n && exactNominal(source.value, n)) return nps;
    const size = scalar(nps);
    if (source.unit === "NPS" && size.ok && size.value === n && exactNominal(source.value, n)) return String(dn);
  }
}

// A rounded integer such as -101000 Pa g loses the place of its last significant digit.
// Scientific notation keeps a rounded vacuum readable even for large numbers in small units.
function roundedPressure(text: string, n: number, digits: number, target: UnitId, atmosphere: number): string {
  const p = pressureUnit(target);
  if (p?.reference === "gauge" && n === -pressureIn(atmosphere, "psi", p.base) &&
      typedPressure(Number(text), text, p.id, atmosphere) !== n) return Number(text).toExponential(digits - 1);
  return text;
}

// Standard gas rates share a reference condition. Actual gas volume needs pressure and temperature to relate it to that condition.
export const standardFlow = (unit: UnitId) => unit === "scfm" || unit === "std L/min";

/** Compute the optional conversion button's value, including validation at the drawing's atmosphere. */
export function convertValue(kind: ValueKind, source: UnitValue, target: UnitId, atmosphere = DEFAULT_ATMOSPHERE_PSIA, unstated = false): UnitValue | undefined {
  const units = unitsFor(kind);
  if (source.unit === target || !units.some(u => u.id === source.unit) || !units.some(u => u.id === target)) return;
  if (isRange(kind)) {
    const [a,b] = source.value.split(" to ");
    if (!a || !b) return;
    const convert = (value: string) => convertValue(rangeQuantities[kind],{...source,value},target,atmosphere,unstated);
    const lower = convert(a), upper = convert(b);
    return lower && upper && {...lower,value:lower.value+" to "+upper.value};
  }
  if ([source.unit,target].some(u => u === "mesh" || u === "%")) return;
  const number = kind === "capacity" ? capacityNumber(source.value) : numericValue(source.value);
  if (!number.ok) return;
  const n = number.value;
  let value: string;
  if ([source.unit, target].some(id => id === "NPS" || id === "DN")) {
    const text = nominalText(source, n, target);
    if (!text) return;
    value = text;
  } else {
    const pressure = pressureUnit(source.unit);
    let out: number;
    if (pressure) {
      if (!unstated && (pressure.reference === "not stated" || pressureUnit(target)?.reference === "not stated")) return;
      const result = convertPressure(source.value, pressure.id, target as PressureUnit, atmosphere);
      if (!result.ok) return;
      out = result.value;
    } else if (kind === "temperature") {
      // NIST SP 811, Appendix B. The ice point is 32 °F and one Celsius degree spans 1.8 Fahrenheit degrees.
      out = target === "°C" ? (n-32)/1.8 : n*1.8+32;
    } else {
      if (kind === "flow" && standardFlow(source.unit) !== standardFlow(target)) return;
      const factor = kind === "flow" ? litresPerSecond[source.unit as FlowUnit] / litresPerSecond[target as FlowUnit]
        : kind === "conductivity" ? source.unit === "mS/cm" ? 1000 : .001
        : kind === "capacity" ? litres[source.unit as VolumeUnit] / litres[target as VolumeUnit]
        : millimetres[source.unit as LengthUnit] / millimetres[target as LengthUnit];
      out = n * factor;
      if ((n < 0 && kind !== "level") || (out === 0 && n !== 0)) return;
    }
    if (!Number.isFinite(out)) return;
    const text = kind === "capacity" ? source.value.replaceAll(",", "") : source.value;
    const digits = significantFigures(text, n, true);
    const rounded = new Intl.NumberFormat("en-US", {useGrouping:false, maximumSignificantDigits:digits}).format(out);
    value = roundedPressure(String(Number(rounded)), out, digits, target, atmosphere);
  }
  const checked = readValue(value, kind, target, atmosphere);
  return checked.ok ? { value, unit: target, marks: source.marks } : undefined;
}

export interface DisplayValue {
  readonly text: string;
  readonly unit: UnitId;
  readonly converted: boolean;
}

export function displayValue(kind: ValueKind, value: UnitValue, choice: DisplayChoice, atmosphere = DEFAULT_ATMOSPHERE_PSIA): UnitResult<DisplayValue> {
  const source = unitsFor(kind).find((unit) => unit.id === value.unit);
  if (!source) return problem("Choose a unit for this kind of value.");
  const original = good({ text: labelled(value.value, source), unit: source.id, converted: false });
  if (choice === "as typed" || (choice === source.system && source.id !== "imp gal")) return original;
  if (isRange(kind)) {
    const [low,high] = value.value.split(" to ");
    if (!low || !high) return problem("Enter the lower and upper limits.");
    const quantity = rangeQuantities[kind];
    const upper = displayValue(quantity,{...value,value:high},choice,atmosphere);
    if (!upper.ok || !upper.value.converted) return upper.ok ? original : upper;
    const target = upper.value.unit;
    // Display both limits in the same unit, even when automatic scaling would choose two units.
    const converted = convertValue(kind,value,target,atmosphere,true);
    return converted ? good({text:writeValue({...converted,marks:[]}),unit:target,converted:true}) : original;
  }
  if (["flow","head","bore","filterRating","level","temperature","conductivity"].includes(kind)) {
    const target = kind === "flow" && standardFlow(source.id) ? choice === "US" ? "scfm" : "std L/min"
      : commonUnits[kind].find(id => unitsFor(kind).some(u => u.id === id && u.system === choice));
    const converted = target && convertValue(kind,value,target,atmosphere);
    return converted ? good({text:writeValue({...converted,marks:[]}),unit:converted.unit,converted:true}) : original;
  }
  const number = kind === "capacity" ? capacityNumber(value.value) : numericValue(value.value);
  if (!number.ok) return number;
  const n = number.value;
  const id = value.unit;
  if (id === "NPS" || id === "DN") {
    const unit = id === "DN" ? "NPS" : "DN";
    const text = nominalText(value, n, unit);
    return text ? good({ text: `${unit} ${text}`, unit, converted: true }) : original;
  }

  let target: Unit, converted: number;
  const pressure = pressureUnit(id);
  if (kind === "capacity") {
    const scale = litres[id as VolumeUnit];
    const unit = choice === "US" ? "gal" : n*scale >= 1000 ? "m³" : "L";
    target = volumeUnits.find(u => u.id === unit)!;
    converted = n*(scale/litres[unit]);
  } else if (pressure) {
    const base = choice === "US" ? "psi" : Math.abs(n) < pascals.bar / pascals[pressure.base] ? "kPa" : "bar";
    target = pressureUnit(`${base}${pressure.suffix}`)!;
    const result = convertPressure(value.value, pressure.id, target.id as PressureUnit, atmosphere);
    if (!result.ok) return result;
    converted = result.value;
  } else {
    const scale = millimetres[id as LengthUnit];
    const mm = n * scale;
    const to = choice === "metric" ? (kind === "length" && mm >= 1000 ? "m" : "mm")
      : (kind === "length" && mm >= millimetres.ft ? "ft" : "in");
    target = lengthUnits.find((unit) => unit.id === to)!;
    converted = n * (scale / millimetres[to]);
  }
  if (!Number.isFinite(converted)) return problem("The converted number is too large to display.");
  if (converted === 0 && n !== 0) return problem("The converted number is too small to display.");
  const digits = kind === "capacity" ? value.value.replaceAll(",","") : value.value;
  const precision = significantFigures(digits, n);
  const rounded = new Intl.NumberFormat("en-US", { useGrouping: kind === "capacity", maximumSignificantDigits: precision });
  const text = roundedPressure(rounded.format(converted || 0), converted, precision, target.id, atmosphere);
  const checked = readValue(text, kind, target.id, atmosphere);
  if (!checked.ok) return checked;
  return good({ text: labelled(text, target), unit: target.id, converted: true });
}
