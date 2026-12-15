// A drawing keeps the typed number. Only a converted display uses a rounded number.

export type ValueKind = "size" | "pressure" | "pressureRating" | "length" | "capacity";
export type UnitSystem = "metric" | "US";
export type DisplayChoice = "as typed" | UnitSystem;
export type PressureReference = "gauge" | "absolute" | "difference" | "not stated";

const millimetres = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 } as const;
const pascals = { psi: 6894.757293168361, bar: 100000, kPa: 1000, MPa: 1000000, Pa: 1, inHg: 3386.389, mmHg: 133.322387415 } as const;
const references = { "": "not stated", g: "gauge", a: "absolute", d: "difference" } as const;
type LengthUnit = keyof typeof millimetres;
type PressureBase = keyof typeof pascals;
export type PressureUnit = `${PressureBase}${keyof typeof references}`;
const litres = {gal:3.785411784, L:1, "m³":1000, mL:.001, "ft³":28.316846592} as const;
type VolumeUnit = keyof typeof litres;
export type UnitId = LengthUnit | PressureUnit | VolumeUnit | "DN" | "NPS";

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

const lengthUnits = (Object.keys(millimetres) as LengthUnit[]).map((id) => ({
  id, label: id, system: id === "in" || id === "ft" ? "US" : "metric",
} as const));
const sizeUnits = [...lengthUnits, { id: "NPS", label: "NPS", system: "US" }, { id: "DN", label: "DN", system: "metric" }] as const;
const pressureUnits = (Object.keys(pascals) as PressureBase[]).flatMap((base) =>
  (Object.keys(references) as (keyof typeof references)[]).map((suffix) => ({
    id: `${base}${suffix}`, label: suffix && base !== "psi" ? `${base} ${suffix}` : `${base}${suffix}`,
    system: base === "psi" || base === "inHg" ? "US" : "metric",
    base, suffix, reference: references[suffix],
  } as const)));
const volumeUnits = (Object.keys(litres) as VolumeUnit[]).map(id => ({id, label:id,
  system:id === "gal" || id === "ft³" ? "US" : "metric"} as const));
const allUnits = [...sizeUnits, ...pressureUnits, ...volumeUnits];
const pressureUnit = (id: UnitId) => pressureUnits.find((unit) => unit.id === id);

export function unitsFor(kind: ValueKind): readonly Unit[] {
  if (kind === "capacity") return volumeUnits;
  if (kind === "size") return sizeUnits;
  if (kind === "length") return lengthUnits;
  return pressureUnits;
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

/** Convert a pressure without rounding. The atmosphere is in absolute psi. */
export function convertPressure(
  amount: number, from: PressureUnit, to: PressureUnit, atmospherePsia = DEFAULT_ATMOSPHERE_PSIA,
): UnitResult<number> {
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

  let text = field, id: string | undefined = currentUnit ?? (kind === "capacity" ? "gal" : undefined);
  const nominal = /^(DN|NPS)\s*/i.exec(field);
  const compound = feetAndInches.test(field);
  if (compound) {
    if (kind !== "length") return problem("Use feet and inches together only for a length.");
    id = "ft";
  } else if (nominal) {
    id = nominal[1];
    text = field.slice(nominal[0].length);
  } else {
    const suffix = kind === "capacity" ? /(?:[a-z]+³?|(?:ft|m)3)$/i.exec(field)
      : /(?<=[\d\s.,])(?:[A-Za-z]+(?:\s*\([gad]\)|\s+[gad])?|['"])$/.exec(field);
    if (suffix) {
      const label = suffix[0];
      id = label === '"' ? "in" : label === "'" ? "ft" : label.replace(/[\s()]/g, "");
      if (kind === "capacity") id = id.replace(/3$/, "³").replace(/^gallons?$/i,"gal");
      text = field.slice(0, suffix.index).trimEnd();
    }
  }
  const number = kind === "capacity" ? capacityNumber(text) : compound ? numericValue(text) : scalar(text);
  if (!number.ok) return number;
  // Small or capital letters make no difference, but mPa is a thousandth of a pascal and not MPa.
  const unit = id?.startsWith("mPa") ? undefined : unitsFor(kind).find((u) => u.id.toLowerCase() === id?.toLowerCase());
  if (!unit) return problem(`Choose a unit from the ${kind === "pressureRating" ? "pressure rating" : kind} list.`);
  const pressure = pressureUnit(unit.id);
  if (pressure) {
    const checked = convertPressure(number.value, pressure.id, pressure.id, atmospherePsia);
    if (!checked.ok) return checked;
  } else if (number.value < 0) {
    return problem(`Enter a ${kind} of zero or more.`);
  }
  return good({ value: text, unit: unit.id, marks });
}

// Capacity uses American thousands separators. Other value fields still accept decimal commas.
function capacityNumber(text: string): UnitResult<number> {
  if (!text.includes(",")) return scalar(text);
  if (!/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text))
    return problem("Separate thousands with commas and decimals with a period.");
  return scalar(text.replaceAll(",",""));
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

function significantFigures(text: string, n: number): number {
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
    const digits = decimals === undefined ? mantissa.replace(/0+$/, "") : mantissa.replace(/[.,]/, "");
    count = digits.replace(/^[+-]?0*/, "").length;
  }
  return Math.max(3, Math.min(21, count));
}

export interface DisplayValue {
  readonly text: string;
  readonly unit: UnitId;
  readonly converted: boolean;
}

export function displayValue(kind: ValueKind, value: UnitValue, choice: DisplayChoice): UnitResult<DisplayValue> {
  const source = unitsFor(kind).find((unit) => unit.id === value.unit);
  if (!source) return problem("Choose a unit for this kind of value.");
  const original = good({ text: labelled(value.value, source), unit: source.id, converted: false });
  if (choice === "as typed" || choice === source.system) return original;
  const number = kind === "capacity" ? capacityNumber(value.value) : numericValue(value.value);
  if (!number.ok) return number;
  const n = number.value;
  const id = value.unit;
  if (id === "NPS" || id === "DN") {
    const pair = nominalPairs.find(([nps, dn]) => {
      if (id === "DN") return n === dn;
      const size = scalar(nps);
      return size.ok && size.value === n;
    });
    if (!pair || !exactNominal(value.value, n)) return original;
    return id === "NPS" ? good({ text: `DN ${pair[1]}`, unit: "DN", converted: true })
      : good({ text: `NPS ${pair[0]}`, unit: "NPS", converted: true });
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
    converted = pressureIn(n, pressure.base, base);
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
  const rounded = new Intl.NumberFormat("en-US", { useGrouping: kind === "capacity", maximumSignificantDigits: significantFigures(digits, n) });
  return good({ text: labelled(rounded.format(converted || 0), target), unit: target.id, converted: true });
}
