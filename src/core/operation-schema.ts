import { ANGLES } from "./geometry";
import { FILE_ID, MAX_COORDINATE, MAX_TITLE } from "./file";
import { COLOR, MAX_FLUID_LETTER, MAX_FLUID_NAME, MAX_NAME } from "./names";
import { FORBIDDEN_NAMES } from "./json";
import { MAX_STATE_NAME } from "./states";
import type { Shape, Vec } from "./model";
import { readOwnType } from "./read-library";
import { LINE_FIELDS, PART_FIELDS } from "./values";
import { array, choice, fail, nil, number, object, oneOf, optional, record, string } from "./schema";
import type { Input, Schema } from "./schema";

const ref = string, angle = choice(ANGLES);
// References resolve against the root of edit_schematic's inputSchema.
export const editDefinitions: Record<string, unknown> = {};
function defined<T>(name: string, schema: Schema<T>): Schema<T> {
  editDefinitions[name] = schema.json;
  return {json: {$ref: "#/$defs/" + name}, read: schema.read};
}
// The file and naming modules enforce these limits. Publish them so a client
// can construct a valid call before it sends it.
const textField = (constraints: Record<string, unknown>) => ({...string, json: {...string.json, ...constraints}});
const nameField = (maxLength: number) => textField({minLength: 1, maxLength});
const stateName = nameField(MAX_STATE_NAME), partName = nameField(MAX_NAME);
export const titleField = textField({maxLength: MAX_TITLE});
const point = defined<Vec>("point", {json: {type: "array", minItems: 2, maxItems: 2,
  items: {type: "number", minimum: -MAX_COORDINATE, maximum: MAX_COORDINATE}}, read(v, w) {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === "number" && Math.abs(n) <= MAX_COORDINATE))
    fail(`Give ${w} as two coordinates between ${-MAX_COORDINATE} and ${MAX_COORDINATE}, for example [120, 0].`);
  return [v[0], v[1]];
}});
const directions = ["right_of", "left_of", "above", "below"] as const;
const gap = optional({...number, json: {...number.json, minimum: 0}, read(v: unknown, w: string) {
  const n = number.read(v, w);
  return n >= 0 ? n : fail("Give the gap as zero or a positive number.");
}});
const relations = directions.map((key) => object({[key]: ref, gap}));
const relative = {type:"object", properties:{...Object.fromEntries(directions.map(key => [key, ref.json])), gap:gap.json},
  oneOf:directions.map(key => ({required:[key]})), additionalProperties:false};
const at = defined("placement", {...oneOf(point, ...relations), json:{oneOf:[point.json, relative]}});
const portEnd = defined("port", object({part: ref, port: string}));
const tee = defined("tee", object({line: ref, at: optional(point)}));
const end = defined("end", oneOf(portEnd, object({junction: ref}), object({point}), tee));
const entry = defined("entry", oneOf(string, object({value: string, marks: optional(array(string))})));
const values = defined("values", oneOf(entry, array(entry), nil));
export type PropertyInput = Input<typeof values>;
function fields<const T extends string>(keys: readonly T[]) {
  return Object.fromEntries(keys.map((key) => [key, optional(values)])) as Record<T, ReturnType<typeof optional<Input<typeof values>>>>;
}
const lineFields = {...fields(LINE_FIELDS), fluid: optional(oneOf(string, nil))};
const partFields = fields(PART_FIELDS);
const part = {type: string, angle: optional(angle), name: optional(partName)};
const link = {port: optional(string), gap, line: optional(defined("lineValues", object(lineFields)))};
const side = choice(["above", "below", "left", "right"] as const);
export type Side = Input<typeof side>;
const lineList = array(ref);

function op<const N extends string, P extends Record<string, Schema<unknown>>>(name: N, props: P) {
  const schema = object({op: {...choice([name]), json:{const:name}}, ...props});
  // Every alternative describes an object. Close it once at the enclosing
  // oneOf after the matching alternative has evaluated its fields.
  const {properties} = schema.json;
  const required = (schema.json.required as string[]).filter(key => key !== "op");
  return {...schema, json: {properties, required}};
}
function placed<const N extends string, P extends Record<string, Schema<unknown>>>(name: N, props: P) {
  const base = op(name, {...props, at});
  return {json: base.json, read(value: unknown, where: string) {
    if (record(value) && !("at" in value)) {
      const direction = directions.find((key) => Object.hasOwn(value, key));
      if (direction) {
        const {[direction]: other, gap, ...rest} = value;
        return base.read({...rest, at: {[direction]: other, gap}}, where);
      }
    }
    return base.read(value, where);
  }};
}
const atPort = op("add_part", {...part, from: portEnd, ...link});
const atTee = op("add_part", {...part, from: tee, side, ...link});
const atPosition = placed("add_part", part);
const shapes = defined<readonly Shape[]>("shapes", {
  json: {type: "array", minItems: 1, maxItems: 256, items: {type: "object"},
    description: "Use polyline(points), polygon(points,fill), circle(centre,radius,fill), path(start,steps,fill,closed?), or text(at,text,size). Steps are points or {to,radius,clockwise}. Fill is panel, ink, body, or none. Use dash for dashes and in for visible positions."},
  // Shape validation also needs the bounds and positions of the target type.
  read: (v, w) => Array.isArray(v) ? v : fail(`Give ${w} as a list of shapes.`),
});
const typeDefinition = defined("ownType", {
  json: {type: "object", required: ["id", "name", "group", "letters", "bounds", "ports", "shapes"],
    properties: {shapes: shapes.json},
    description: "Groups are pumps-tanks, valves, instruments, treatment, or own. Bounds use x0,y0,x1,y1. Ports use name, at, and outward direction. Paths group ports. Positions use id, name, role, and optional normal."},
  read: readOwnType,
});
const symbolKey = {type: string, style: choice(["custom", "isa", "iso1219"] as const)};
const renamedPorts: Schema<Record<string,string>> = {
  json: {type:"object",additionalProperties:{type:"string"},description:"Old port names to new names."},
  read(value,where) {
    if (!record(value)) fail(`Give ${where} as an object that maps old port names to new names.`);
    return Object.fromEntries(Object.entries(value).map(([from,to])=>[from,string.read(to,where+"."+from)]));
  }
};
const specs = {
  add_type: op("add_type", {type: typeDefinition}),
  change_type: op("change_type", {type: typeDefinition,renamedPorts:optional(renamedPorts)}),
  delete_type: op("delete_type", {type: string}),
  set_symbol: op("set_symbol", {...symbolKey, shapes}),
  restore_symbol: op("restore_symbol", symbolKey),
  add_part: {
    json: {...op("add_part", part).json, oneOf: [
      {properties:{at:at.json}, required:["at"]},
      {properties:object(link).json.properties, oneOf:[
        {properties:{from:portEnd.json}, required:["from"]},
        {properties:{from:tee.json, side:side.json}, required:["from","side"]},
      ]},
    ]},
    read(value: unknown, where: string) {
      if (!record(value) || !("from" in value)) return atPosition.read(value, where);
      return record(value.from) && "line" in value.from ? atTee.read(value, where) : atPort.read(value, where);
    },
  },
  connect: op("connect", {from: end, to: end, ...lineFields}),
  insert_part: op("insert_part", {part: ref, line: ref, at: optional(point)}),
  delete: op("delete", {id: ref}),
  move_part: placed("move_part", {part: ref}),
  turn_part: oneOf(op("turn_part", {part: ref, by: choice([90, -90])}), op("turn_part", {part: ref, angle})),
  rename_part: op("rename_part", {part: ref, name: oneOf(partName, nil)}),
  set_line: op("set_line", {line: oneOf(ref, {...lineList, json: {...lineList.json, minItems: 1}}), ...lineFields}),
  set_part: op("set_part", {part: ref, ...partFields}),
  add_fluid: op("add_fluid", {name: nameField(MAX_FLUID_NAME), letter: nameField(MAX_FLUID_LETTER),
    id: optional(textField({pattern: FILE_ID.source, not: {enum: [...FORBIDDEN_NAMES]}})), color: optional(textField({pattern: COLOR.source}))}),
  add_state: op("add_state", {name: stateName}),
  rename_state: op("rename_state", {state: ref, name: stateName}),
  delete_state: op("delete_state", {state: ref}),
  set_position: op("set_position", {state: ref, part: ref, position: oneOf(string, nil)}),
  set_title: op("set_title", {title: titleField}),
};

type Spec = typeof specs;
export type Operation = Input<Spec[keyof Spec]>;
export type Connection = Input<typeof end>;
export type Placement = Input<typeof at>;
export const operationSchema: Schema<Operation> = {
  json: {type: "object", required:["op"], unevaluatedProperties: false, oneOf: Object.entries(specs).map(([key, s]) => {
    // Both setters require op, a target, and at least one property to set.
    return key === "set_line" || key === "set_part" ? {...s.json, minProperties: 3} : s.json;
  })},
  read(value, where) {
    if (!record(value) || typeof value.op !== "string" || !Object.hasOwn(specs, value.op))
      fail(`Give ${where} an op field with one of ${Object.keys(specs).join(", ")}.`);
    return specs[value.op as keyof Spec].read(value, where);
  },
};
export const operationsInput = {type: "array", items: operationSchema.json};
