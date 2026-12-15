// Each input description also reads that input. The server publishes the same
// schema that the command line and the library use to accept operations.
export interface Schema<T> {
  json: Record<string, unknown>;
  read(value: unknown, where: string): T;
}
export type Input<S> = S extends Schema<infer T> ? T : never;
type Properties = Record<string, Schema<unknown>>;
type Fields<P extends Properties> = {[K in keyof P]: Input<P[K]>};

export function fail(message: string): never { throw new Error(message); }
export const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const string: Schema<string> = {json: {type: "string"}, read: (v, w) =>
  typeof v === "string" ? v : fail(`Give ${w} as text in double quotes.`)};
export const number: Schema<number> = {json: {type: "number"}, read: (v, w) =>
  typeof v === "number" && Number.isFinite(v) ? v : fail(`Give ${w} as a finite number.`)};
export const boolean: Schema<boolean> = {json:{type:"boolean"}, read:(v,w) =>
  typeof v === "boolean" ? v : fail("Use true or false for " + w + ".")};
export const nil: Schema<null> = {json: {type: "null"}, read: (v, w) => v === null ? null : fail(`Use null for ${w} to clear it.`)};
export function choice<const T extends string | number>(items: readonly T[]): Schema<T> {
  return {json: {enum: items}, read: (v, w) => items.includes(v as T) ? v as T : fail(`Choose ${w} from ${items.join(", ")}.`)};
}
export function array<T>(item: Schema<T>): Schema<T[]> {
  return {json: {type: "array", items: item.json}, read: (v, w) => {
    if (!Array.isArray(v)) fail(`Give ${w} as a list in square brackets.`);
    return v.map((entry, i) => item.read(entry, `${w}[${i}]`));
  }};
}
export function optional<T>(schema: Schema<T>): Schema<T | undefined> & {optional: true} {
  return {optional: true, json: schema.json, read: (v, w) => v === undefined ? undefined : schema.read(v, w)};
}
export function object<P extends Properties>(props: P): Schema<Fields<P>> {
  const required = Object.keys(props).filter((k) => !("optional" in props[k]!));
  return {json: {type: "object", properties: Object.fromEntries(Object.entries(props).map(([k, s]) => [k, s.json])),
    required, additionalProperties: false}, read: (v, w) => {
    if (!record(v)) fail(`Give ${w} as an object in braces.`);
    for (const key of Object.keys(v)) if (!Object.hasOwn(props, key)) fail(`Remove the unknown field "${key}" from ${w}. Allowed fields: ${Object.keys(props).join(", ")}.`);
    for (const key of required) if (!Object.hasOwn(v, key)) fail(`Supply the missing field "${key}" in ${w}.`);
    return Object.fromEntries(Object.entries(props).map(([k, s]) => [k, s.read(v[k], w + "." + k)])) as Fields<P>;
  }};
}
/** A closed record of required strings. The count rules out extra keys. */
export function requiredText<const K extends string>(...keys: K[]): Schema<Record<K,string>> {
  const fields = Object.fromEntries(keys.map(k => [k,string])) as Record<K,Schema<string>>;
  const schema = object(fields);
  return {...schema,json:{type:"object",properties:schema.json.properties,required:keys,maxProperties:keys.length}};
}
export function oneOf<const S extends readonly Schema<unknown>[]>(...schemas: S): Schema<Input<S[number]>> {
  return {json: {oneOf: schemas.map((s) => s.json)}, read: (v, w) => {
    const messages: string[] = [];
    for (const s of schemas) {
      try { return s.read(v, w) as Input<S[number]>; }
      catch (error) { messages.push((error as Error).message); }
    }
    return fail(`Choose one supported form for ${w}. ${messages.join(" ")}`);
  }};
}
