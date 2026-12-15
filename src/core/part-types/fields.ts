import { builtInType, type Part, type TypeContext } from "../model";
import { commonUnits, readValue, type ValueKind } from "../units";

function field<K extends ValueKind>(name: string, kind: K, example: string) {
  return {name, kind, units:commonUnits[kind], example};
}
const text = (name: string, example: string) => ({name, kind:undefined, units:[], example});

export const fields = {
  capacity:field("Capacity","capacity","500 gal"),
  size:{...field("Size","size","1 in"), copy:true}, material:{...text("Material","Stainless steel"),copy:true},
  pressure:field("Pressure","pressure","150 psig"), pressureRating:{...field("Pressure rating","pressureRating","16 bar g"),copy:true},
  length:field("Length","length","3 ft"), makerModel:text("Maker and model","Acme 42"),
  ratedFlow:field("Rated flow","flow","10 gpm"), ratedHead:field("Rated head","head","30 ft"),
  dischargePressure:field("Discharge pressure","pressure","80 psig"), setPressure:field("Set pressure","setPressure","40 psig"),
  pressureRange:field("Range","pressureRange","0 to 100 psig"), temperatureRange:field("Range","temperatureRange","32 to 212 °F"),
  flowRange:field("Range","flowRange","0 to 10 gpm"), levelRange:field("Range","levelRange","0 to 100 %"),
  conductivityRange:field("Range","conductivityRange","0 to 100 µS/cm"),
  filterRating:field("Filter rating","filterRating","5 µm"), bore:field("Bore","bore","2 mm"),
  largeEndSize:field("Large end size","size","2 in"), smallEndSize:field("Small end size","size","1 in"),
};
// Tank geometry stores capacity as a single value. Other value fields can have marked entries.
export type Field = Exclude<keyof typeof fields,"capacity">;
export const fieldLabel = (key: Field, part = false) => part && key === "length" ? "Hose length" : fields[key].name;
export const LINE_FIELDS = ["size", "material", "pressure", "pressureRating", "length"] as const;
const standard = ["size","pressureRating","makerModel"] as const;
const setValve = ["size","setPressure","pressureRating","makerModel"] as const;
const filter = ["filterRating",...standard] as const;

export const controls = {
  capacity:fields.capacity.name, showCapacity:"Show the capacity on the drawing", holdsLiquid:"Holds liquid", visibleLength:"Visible length", drawing:"Drawing controls",
  symbolSize:"Symbol size", normal:"Position without power", connectorName:"Connector name", parentPort:"Parent port", namePosition:"Name position",
};
type Option = Field | keyof typeof controls;
const options: Readonly<Record<string, readonly Option[]>> = {
  pump:["ratedFlow","ratedHead","pressureRating","makerModel"],
  "aodd-pump":["ratedFlow","dischargePressure","makerModel"],
  tank:["capacity","showCapacity","holdsLiquid","pressureRating","makerModel","drawing"],
  "ball-valve":[...standard,"symbolSize"], "automated-ball-valve":[...standard,"symbolSize","normal"],
  "three-way-ball-valve":[...standard,"normal"], "solenoid-valve":[...standard,"normal"],
  "check-valve":standard, "relief-valve":setValve, "pressure-reducing-valve":setValve,
  "pressure-gauge":["pressureRange","size","makerModel","symbolSize"],
  "pressure-transducer":["pressureRange","size","makerModel"], "differential-pressure-sensor":["pressureRange","size","makerModel"], "temperature-gauge":["temperatureRange","size","makerModel"],
  "conductivity-sensor":["conductivityRange","size","makerModel"], "level-transmitter":["levelRange","size","makerModel"],
  "flow-meter":["flowRange","size","makerModel"], "flow-sensor":["flowRange","size","makerModel"],
  filter, "last-chance-filter":filter, "water-softener":["ratedFlow","size","makerModel"],
  "reverse-osmosis-unit":["ratedFlow","makerModel"], "flexible-hose":["visibleLength","length","size","pressureRating"],
  "hose-reel":["length",...standard], "pipe-cap":["size","pressureRating"], reducer:["largeEndSize","smallEndSize"],
  "off-page-connector":["connectorName","parentPort"], "qd-coupling":["size","makerModel"],
  orifice:["bore","size"], muffler:["size","makerModel"],
};
export function partOptions(type: string, doc?: TypeContext): readonly Option[] {
  const builtin = builtInType(type,doc);
  return builtin && Object.hasOwn(options,builtin) ? options[builtin]! : standard;
}
export const offersNormal = (part: Pick<Part,"type"|"normal">, doc: TypeContext): boolean =>
  part.normal !== undefined || builtInType(part.type,doc) === undefined || partOptions(part.type,doc).includes("normal");

/** A stated operating pressure applies only at the port it describes. */
export function operatingPressure(type: string | undefined, port: string) {
  if (type === "aodd-pump" && port === "out") return "dischargePressure";
  if ((type === "pressure-reducing-valve" && port === "out") || (type === "relief-valve" && port === "in")) return "setPressure";
}
export const isField = (id: string): id is Field => id !== "capacity" && Object.hasOwn(fields,id);
export const PART_FIELDS = Object.keys(fields).filter(isField).filter((key): key is Exclude<Field,"material"|"pressure"> =>
  key !== "material" && key !== "pressure");

const valueLists = new Map(Object.values(options).map(list => [list,list.filter(isField)]));
/** Include retired fields only while the part still has a value for them. */
export function partFields(type: string, doc?: TypeContext, saved?: object): readonly Field[] {
  const offered: readonly Field[] = valueLists.get(partOptions(type,doc)) ?? standard;
  if (!saved) return offered;
  const retired: Field[] = [];
  for (const key of Object.keys(saved)) {
    if (!isField(key) || key === "pressure" || key === "material") continue;
    if (offered.includes(key)) continue;
    // Validate the original shared fields even when an old file has a malformed entry.
    if ((standard as readonly Field[]).includes(key)) { retired.push(key); continue; }
    // Older files could carry unrelated extension data under the same name, such as a numeric length.
    const raw = (saved as Record<string,unknown>)[key], entries = Array.isArray(raw) ? raw : [raw];
    if (entries.length && entries.every(entry => {
      const text = typeof entry === "string" ? entry : entry?.value;
      return typeof text === "string" && (key !== "length" || readValue(text,"length").ok);
    })) retired.push(key);
  }
  return retired.length ? [...offered,...retired] : offered;
}
