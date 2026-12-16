import { tankSchema } from "./part-geometry";
import { readLevel } from "./levels";
import { textPositions } from "./notes";
import { partTypes } from "./parts";
import { ANGLES } from "./geometry";
import { FILE_ID, MAX_COORDINATE, MAX_TITLE } from "./file";
import { COLOR, MAX_FLUID_LETTER, MAX_FLUID_NAME, MAX_NAME } from "./names";
import { FORBIDDEN_NAMES } from "./json";
import { MAX_STATE_NAME } from "./states";
import type { Shape, Vec } from "./model";
import { readOwnType } from "./read-library";
import { partOptions } from "./part-types/fields";
import { LINE_FIELDS, PART_FIELDS } from "./values";
import { readFlowRate, unitsFor } from "./units";
import { array, boolean, choice, fail, nil, number, object, oneOf, optional, record, requiredText, string } from "./schema";
import type { Input, Schema } from "./schema";

const ref = string, angle = choice(ANGLES);
const percent = {type:"number",minimum:0,maximum:100};
const rate: Schema<string | null> = {
  json:{type:["string","null"],description:"A positive flow rate with a unit, such as 20 gpm."},
  read(value,where) {
    if (value === null) return null;
    const text = string.read(value,where);
    readFlowRate(text);
    return text;
  },
};
const level = {json:{oneOf:[percent,{type:"object",properties:{from:percent,to:percent,seconds:{type:"number",exclusiveMinimum:0}},
  required:["from","to","seconds"],additionalProperties:false},{type:"null"}]},read:(v:unknown) => v === null ? null : readLevel(v)};
// References resolve against the root of edit_schematic's inputSchema.
export const editDefinitions: Record<string, unknown> = {};
function defined<T>(name: string, schema: Schema<T>): Schema<T> {
  editDefinitions[name] = {...schema.json, $anchor: name};
  return {json: {$ref: "#" + name}, read: schema.read};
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
const portEnd = defined("port", requiredText("part","port"));
const tee = defined("tee", object({line: ref, at: optional(point)}));
const endUse = defined("endUse", choice(["supply","drain"] as const));
const changeUse = optional(oneOf(endUse, nil));
const end = defined("end", oneOf(portEnd, object({junction: ref}), object({point, use: optional(endUse)}), tee));
// A list of ids or short texts. One shared definition keeps the tool list small.
const textList = defined("list",array(string));
const entryForms = oneOf(string, object({value: string, marks: optional(textList)}));
const entry = defined("entry", {...entryForms, json:{...entryForms.json,
  description:`Length and size accept ${unitsFor("length").map(u => u.id).join(", ")}. Size also accepts DN and NPS. Pressure accepts ${unitsFor("pressure").filter(u => u.reference === "not stated").map(u => u.id).join(", ")}. Append g, a, or d for gauge, absolute, or difference. A bare unit leaves the reference unspecified.`}});
const values = defined("value", oneOf(entry, array(entry), nil));
export type PropertyInput = Input<typeof values>;
function fields<const T extends string>(keys: readonly T[]) {
  return Object.fromEntries(keys.map((key) => [key, optional(values)])) as Record<T, ReturnType<typeof optional<Input<typeof values>>>>;
}
function nullableText(text: Schema<string>) {
  return {...oneOf(text,nil), json:{...text.json, type:["string","null"]}};
}
const lineFields = {...fields(LINE_FIELDS), fluid: optional(nullableText(string))};
const partFields = fields(PART_FIELDS);
const sizes = choice(["normal","small","smallest"]);
const symbolSize = optional({...sizes, json:{...sizes.json, description:"Only ball valves accept smallest."}});
const settings = {mirrored:optional(boolean), tank: optional(tankSchema), symbolSize, connectorName: optional(string),
  visibleLength: optional({...number, json:{...number.json, description:"Hoses only: even, 2 to 200."}}),
  namePosition: optional(choice(["automatic","above","below","left","right"] as const))};
const partTypeId = defined("partType", textField({examples: partTypes.map(t => t.type)}));
const part = {...settings, type: partTypeId, angle: optional(angle), name: optional(partName)};
/** Reuse fields in open operation alternatives and in closed nested records. */
function commonFields(name: string, fields: Record<string, Schema<unknown>>) {
  editDefinitions[name] = {$anchor: name, properties: object(fields).json.properties};
  return {$ref: "#" + name};
}
// A single pattern describes all differently named fields with the same value grammar.
const valueProperties = (keys: readonly string[]) => ({["^("+keys.join("|")+")$"]:values.json});
editDefinitions.pipe = {$anchor:"pipe",properties:{fluid:lineFields.fluid.json},patternProperties:valueProperties(LINE_FIELDS)};
const pipeProperties = {$ref:"#pipe"};
const partSettings = commonFields("settings", settings);
const link = {port: optional(string), gap, line: optional({...object(lineFields),
  json: {type: "object", ...pipeProperties, unevaluatedProperties: false}})};
const side = choice(["above", "below", "left", "right"] as const);
export type Side = Input<typeof side>;
const lineList = textList;

function op<const N extends string, P extends Record<string, Schema<unknown>>>(name: N, props: P) {
  const schema = object({op: {...choice([name]), json:{const:name}}, ...props});
  // Every alternative describes an object. Close it once at the enclosing
  // oneOf after the matching alternative has evaluated its fields.
  const {properties} = schema.json;
  const required = (schema.json.required as string[]).filter(key => key !== "op");
  return {...schema, json: {properties, ...(required.length ? {required} : {})}};
}
function sharedOperation<const N extends string, P extends Record<string, Schema<unknown>>, F extends Record<string, Schema<unknown>>>(
  name: N, props: P, common: F, reference: {$ref: string},
) {
  const schema = op(name, {...props, ...common});
  return {...schema, json: {...op(name, props).json, ...reference}};
}
function placed<const N extends string, P extends Record<string, Schema<unknown>>, A extends Schema<unknown>>(name: N, props: P, position: A) {
  const base = op(name, {...props, at:position});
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
const atPosition = placed("add_part", part, optional(at));
const shapes = defined<readonly Shape[]>("shapes", {
  json: {type: "array", minItems: 1, maxItems: 256, items: {type: "object"},
    description: "polyline(points), polygon(points,fill), circle(centre,radius,fill), path(start,steps,fill), text(at,text,size). Arc: to,radius,clockwise. Fill: panel,ink,body,go,stop,none."},
  // Shape validation also needs the bounds and positions of the target type.
  read: (v, w) => Array.isArray(v) ? v : fail(`Give ${w} as a list of shapes.`),
});
const typeDefinition = defined("ownType", {
  json: {type: "object", required: ["id", "name", "group", "letters", "bounds", "ports", "shapes"],
    properties: {shapes: shapes.json},
    description: "Bounds: x0,y0,x1,y1. Ports: name,at,direction. Paths group ports by fluid. Positions: id,name,role,normal,paths. Position paths group ports open to each other."},
  read: readOwnType,
});
const symbolKey = {type: string, style: choice(["custom", "isa", "iso1219"] as const)};
const renamedPorts = defined<Record<string,string>>("renames", {
  json: {type:"object",additionalProperties:{type:"string"}},
  read(value,where) {
    if (!record(value)) fail(`Give ${where} as an object that maps old port names to new names.`);
    return Object.fromEntries(Object.entries(value).map(([from,to])=>[from,string.read(to,where+"."+from)]));
  }
});
const noteFields = object({id:string, kind:choice(["text","rectangle","ellipse","line"]), at:point,
  width:optional(number),height:optional(number),fill:optional(string),stroke:optional(string),weight:optional(number),
  dashed:optional(boolean),noOutline:optional(boolean),textPosition:optional(choice(textPositions)),
  textSize:optional(number),text:optional(string),layer:optional(choice(["front","back"]))});
const {id,kind,at:noteAt,layer} = (noteFields.json.properties as Record<string,unknown>);
const note = {...noteFields,json:{...noteFields.json,properties:{id,kind,at:noteAt,layer,
  textPosition:{type:"string",pattern:"^(top|middle|bottom)-(left|middle|right)$"}},
  patternProperties:{"^(width|height|weight|textSize)$":number.json,"^(fill|stroke|text)$":string.json,"^(dashed|noOutline)$":boolean.json}}};
const partValues = op("set_part",{part:ref,...partFields});
const fluidColorField = textField({pattern:COLOR.source});
const turnBy = choice([90,-90]);
const turnPart = {...oneOf(op("turn_part", {part:ref, by:turnBy}), op("turn_part", {part:ref, angle})),
  json:{...op("turn_part",{part:ref, by:optional(turnBy), angle:optional(angle)}).json,
    minProperties:3,maxProperties:3}};
// Notes, junctions and loose pipes outside the outline. The tool list has a size limit, so docs/format.md describes them.
const extraMembers = optional(textList);
const specs = {
  make_section: op("make_section",{id:optional(string),name:optional(string),members:optional(textList),extraMembers,outline:optional(ref),collapsed:optional(boolean)}),
  set_section: op("set_section",{section:ref,name:optional(string),members:optional(textList),extraMembers,collapsed:optional(boolean),portNames:optional(renamedPorts)}),
  remove_section: op("remove_section",{section:ref}),
  layout: op("layout", {parts: optional(textList), mode: optional(choice(["tidy","arrange"]))}),
  put_note: op("put_note",{note}),
  add_type: op("add_type", {type: typeDefinition}),
  change_type: op("change_type", {type: typeDefinition,renamedPorts:optional(renamedPorts)}),
  delete_type: op("delete_type", {type: string}),
  set_symbol: op("set_symbol", {...symbolKey, shapes}),
  restore_symbol: op("restore_symbol", symbolKey),
  add_part: {
    json: {...sharedOperation("add_part", {type: part.type, angle: part.angle, name: part.name}, settings, partSettings).json,
      dependentSchemas:{symbolSize:{properties:{type:{enum:partTypes.filter(t=>partOptions(t.type).includes("symbolSize")).map(t=>t.type)}},
        if:{properties:{type:{const:"pressure-gauge"}}},then:{properties:{symbolSize:{enum:["normal","small"]}}}}},
      oneOf:[{properties:{at:at.json},not:{required:["from"]}},
        {required:["from"],properties:object(link).json.properties,oneOf:[
          {properties:{from:portEnd.json}}, {properties:{from:tee.json,side:side.json},required:["side"]},
        ]}]},
    read(value: unknown, where: string) {
      if (!record(value) || !("from" in value)) return atPosition.read(value, where);
      return record(value.from) && "line" in value.from ? atTee.read(value, where) : atPort.read(value, where);
    },
  },
  connect: sharedOperation("connect", {from: end, to: end}, lineFields, pipeProperties),
  insert_part: op("insert_part", {part: ref, line: ref, at: optional(point)}),
  delete: op("delete", {id: ref}),
  move_part: placed("move_part", {part: ref}, at),
  turn_part: turnPart,
  rename_part: op("rename_part", {part: ref, name: nullableText(partName)}),
  set_line: sharedOperation("set_line", {line: oneOf(ref, {...lineList, json: {...lineList.json, minItems: 1}}),
    fromUse:changeUse, toUse:changeUse}, lineFields, pipeProperties),
  configure_part: sharedOperation("configure_part", {part:ref, renamedPorts:optional(renamedPorts)}, settings, partSettings),
  set_part: {...partValues,json:{...op("set_part",{part:ref}).json,patternProperties:valueProperties(PART_FIELDS)}},
  set_fluid_color: op("set_fluid_color",{fluid:ref,color:fluidColorField}),
  add_fluid: op("add_fluid", {name: nameField(MAX_FLUID_NAME), letter: nameField(MAX_FLUID_LETTER),
    id: optional(textField({pattern: "^(?!("+[...FORBIDDEN_NAMES].join("|")+")$)"+FILE_ID.source.slice(1)})), color: optional(fluidColorField)}),
  add_state: op("add_state", {name: stateName}),
  rename_state: op("rename_state", {state: ref, name: stateName}),
  delete_state: op("delete_state", {state: ref}),
  set_position: op("set_position", {state: ref, part: ref, position: nullableText(string)}),
  set_level: op("set_level", {state:ref,part:ref,level}),
  set_flow_rate: op("set_flow_rate", {state:ref,line:ref,rate}),
  set_title: op("set_title", {title: titleField}),
};

type Spec = typeof specs;
export type Operation = Input<Spec[keyof Spec]>;
export type Connection = Input<typeof end>;
export type Placement = Input<typeof at>;
export const operationSchema: Schema<Operation> = {
  json: {type: "object", required:["op"], unevaluatedProperties: false, oneOf: Object.entries(specs).filter(([key]) => key !== "set_fluid_color").map(([key, s]) => {
    if (key === "add_fluid") {
      const variants = [specs.add_fluid,specs.set_fluid_color].map(variant => {
        const {color: _color,...properties} = variant.json.properties as Record<string,unknown>;
        return {...variant.json,properties};
      });
      return {properties:{color:fluidColorField.json},oneOf:variants};
    }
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
