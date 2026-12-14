// Reads JSON text. Unlike JSON.parse, it says where the text is wrong in plain
// words, and it refuses what would change or drop data without notice: a field
// that is there twice, a field name that can harm the program, and a number
// that is too large to keep. It never throws.

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type JsonObject = { readonly [key: string]: Json };

/** Compare data by value. The order of object keys carries no meaning. */
export function equalData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key)
    && equalData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

export type Parsed =
  | { readonly ok: true; readonly value: Json }
  | { readonly ok: false; readonly problems: readonly string[] };

/** Data can be nested this deep. */
export const MAX_DEPTH = 64;
/** Field names that are never accepted, because they can change how objects behave. */
export const FORBIDDEN_NAMES: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
/** Reading stops after this many problems. */
const MAX_NOTES = 200;

/** The text is not JSON at the place that the message names. */
class Stop extends Error {
  constructor(message: string, readonly syntax = true) { super(message); }
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

// Decimal spellings can differ without losing digits (for example 1.00e2
// and 100). Compare significant digits and the power of ten independently.
function decimalKey(token: string): string {
  const [base = "", exponent = "0"] = token.toLowerCase().split("e");
  const digits = base.replace(/[-.]/g, "").replace(/^0+/, "");
  if (!digits) return "0";
  const significant = digits.replace(/0+$/, "");
  const scale = Number(exponent) - (base.split(".")[1]?.length ?? 0) + digits.length - significant.length;
  return (base.startsWith("-") ? "-" : "") + significant + "e" + scale;
}

export function parseJson(text: string, exactNumbers = false): Parsed {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;   // some editors put a mark at the start
  const notes: string[] = [];

  const where = (at: number): string => {
    let line = 1, start = 0;
    for (let k = text.indexOf("\n"); k !== -1 && k < at; k = text.indexOf("\n", k + 1)) { line++; start = k + 1; }
    return `Line ${line}, column ${at - start + 1}`;
  };
  const found = (at: number): string => {
    if (at >= text.length) return "the text ends";
    const code = text.codePointAt(at)!;
    if (code === 0x22) return 'there is a double quote (")';
    if (code < 0x20 || code === 0x7f) return "there is a character that cannot be shown";
    return `there is "${String.fromCodePoint(code)}"`;
  };
  const stop = (message: string): never => { throw new Stop(message); };
  const fail = (need: string, hint = ""): never => stop(`${where(i)}: ${need}, but ${found(i)}.${hint}`);
  const note = (message: string): void => {
    notes.push(message);
    if (notes.length >= MAX_NOTES) throw new Stop("The file has more problems of this kind. The rest was not read.", false);
  };
  const space = (): void => {
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) i++; else return;
    }
  };
  /** A hint for the most common mistakes of a person who edits the text by hand. */
  const hint = (): string => {
    const c = text[i];
    if (c === "'") return ' Use double quotes (") around text.';
    if (c === "/") return " JSON has no comments. Remove the comment.";
    if (c === "}" || c === "]") {
      let k = i - 1;
      while (k >= 0 && " \n\r\t".includes(text[k]!)) k--;
      if (text[k] === ",") return " Remove the comma before it.";
    }
    return "";
  };

  function string(): string {
    const start = i;
    i++;
    let out = "", from = i;
    for (;;) {
      if (i >= text.length) stop(`${where(start)}: the text that starts here has no closing double quote.`);
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        out += text.slice(from, i);
        i++;
        return out;
      }
      if (c === 0x5c) {
        out += text.slice(from, i);
        const e = text[i + 1] ?? "";
        if (e === "u") {
          const hex = text.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) stop(`${where(i)}: "\\u" must be followed by 4 digits or letters a to f, for example \\u00e9.`);
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else if (e in ESCAPES) {
          out += ESCAPES[e];
          i += 2;
        } else {
          stop(`${where(i)}: a backslash inside text must be written as two backslashes (\\\\).`);
        }
        from = i;
      } else if (c === 0x0a || c === 0x0d) {
        stop(`${where(start)}: the text that starts here has no closing double quote on its line.`);
      } else if (c < 0x20) {
        stop(`${where(i)}: the text in quotes has a tab or another character that is not allowed there. Remove it, or write \\t for a tab.`);
      } else {
        i++;
      }
    }
  }

  function number(): number {
    const start = i;
    NUMBER.lastIndex = i;
    const match = NUMBER.exec(text);
    if (!match) return fail("a number must be here");
    i += match[0].length;
    if (/[0-9a-zA-Z.+-]/.test(text[i] ?? "")) {
      stop(`${where(start)}: this is not a number that JSON allows. Examples of numbers: 12, -0.5, 1e3.`);
    }
    const token = match[0];
    const value = Number(token);
    const short = token.length > 24 ? `${token.slice(0, 24)}...` : token;
    if (!Number.isFinite(value)) {
      note(`${where(start)}: the number ${short} is too large.`);
      return 0;
    }
    if (/^-?\d{16,}$/.test(token) && BigInt(token) !== BigInt(value)) {
      note(`${where(start)}: the whole number ${short} is too long to keep exactly. Use at most 15 digits, or write it as text in quotes.`);
    }
    if (exactNumbers && decimalKey(token) !== decimalKey(String(value))) {
      note(`${where(start)}: the number ${short} would lose digits. Use fewer digits or quote it as text.`);
    }
    return value;
  }

  function value(depth: number): Json {
    if (depth > MAX_DEPTH) stop(`${where(i)}: the data is nested more than ${MAX_DEPTH} levels deep. FluidDraw does not read such a file.`);
    const c = text[i];
    if (c === "{") {
      const out: { [key: string]: Json } = {};
      i++;
      space();
      if (text[i] === "}") { i++; return out; }
      for (;;) {
        space();
        if (text[i] !== '"') fail("a field name in double quotes must be here", hint());
        const keyAt = i;
        const key = string();
        space();
        if (text[i] !== ":") fail(`there must be a ":" after the field name "${key}"`);
        i++;
        space();
        const item = value(depth + 1);
        if (FORBIDDEN_NAMES.has(key)) note(`${where(keyAt)}: the field name "${key}" is not allowed. Give the field another name, or remove it.`);
        else if (Object.hasOwn(out, key)) note(`${where(keyAt)}: the field "${key}" is there twice in one object. Remove one of the two.`);
        else out[key] = item;
        space();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; return out; }
        fail('there must be a "," or a "}" here', text[i] === '"' ? ' A "," is missing between two fields.' : "");
      }
    }
    if (c === "[") {
      const out: Json[] = [];
      i++;
      space();
      if (text[i] === "]") { i++; return out; }
      for (;;) {
        space();
        out.push(value(depth + 1));
        space();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return out; }
        fail('there must be a "," or a "]" here');
      }
    }
    if (c === '"') return string();
    if (c === "-" || (c !== undefined && c >= "0" && c <= "9")) return number();
    for (const [word, constant] of [["true", true], ["false", false], ["null", null]] as const) {
      if (text.startsWith(word, i)) {
        i += word.length;
        if (/[0-9a-zA-Z_]/.test(text[i] ?? "")) { i -= word.length; break; }
        return constant;
      }
    }
    return fail("a value must be here (text in double quotes, a number, a list, an object, true, false or null)", hint());
  }

  try {
    space();
    if (i >= text.length) return { ok: false, problems: ["The file is empty."] };
    const result = value(1);
    space();
    if (i < text.length) stop(`${where(i)}: the data ends before this place, but more text follows. Remove the rest.`);
    return notes.length > 0 ? { ok: false, problems: notes } : { ok: true, value: result };
  } catch (error) {
    if (error instanceof Stop) return { ok: false, problems: [...notes, error.syntax ? `The file is not valid JSON. ${error.message}` : error.message] };
    return { ok: false, problems: [...notes, "The file is not valid JSON."] };
  }
}
