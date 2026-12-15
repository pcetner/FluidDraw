import { newSchematic } from "../src/core/file";
import { editDefinitions, operationsInput, titleField } from "../src/core/operation-schema";
import { operations } from "../src/core/operations";
import { describe, listPartTypes } from "../src/core/describe";
import { diff, diffText } from "../src/core/diff";
import { problems, problemText } from "../src/core/problems";
import { renderSvg } from "../src/core/svg";
import { endName, stateRef } from "../src/core/references";
import { findJunction, findLine, findPart } from "../src/core/model";
import { changeRows } from "../src/core/change-text";
import { damageMessage, revisions, revisionCopy, revisionDamaged, saveRevision } from "../src/core/revision";
import { array, choice, object, optional, string } from "../src/core/schema";
import type { Schema } from "../src/core/schema";
import { checkedText, editing, Files, save, Usage } from "./files";

interface Output {text: string; errors?: boolean; data?: object}
function tool<T>(description: string, schema: Schema<T>, run: (files: Files, args: T) => Promise<Output>) {
  return {description, inputSchema: schema.json, async call(files: Files, input: unknown) {
    let args: T;
    try { args = schema.read(input, "the arguments"); } catch (e) { throw new Usage((e as Error).message); }
    return run(files, args);
  }};
}
const path = string, source = object({path});
const ops: Schema<unknown> = {json: operationsInput, read: (v) => v}; // Each operation reports its own number.
const edit = object({path, operations: ops});
export const tools = {
  new_schematic: tool("Create an empty drawing at a new .fluid.json path.", object({path, title: optional(titleField)}), async (files, args) => {
    const file = newSchematic(args.title), dest = await files.path(args.path, ".fluid.json");
    let text: string;
    try { text = checkedText(file); } catch (e) { throw new Usage((e as Error).message); }
    await save(dest, text, {newFile: true});
    return {text: `Created "${file.title}" at ${dest}.`};
  }),
  describe_schematic: tool("Read the parts, connections, values and effective positions in every state.", source, async (files, args) => {
    const {file} = await files.load(args.path);
    return {text: describe(file), errors: problems(file).some((p) => p.severity === "error")};
  }),
  check_schematic: tool("Check a drawing and report each problem with its identifiers and a correction.", source, async (files, args) => {
    const list = problems((await files.load(args.path)).file);
    return {text: problemText(list), errors: list.some((p) => p.severity === "error")};
  }),
  edit_schematic: tool('Place and connect in one step: {"op":"add_part","type":"pump","from":{"part":"Tank","port":"right"},"port":"in","gap":80,"line":{"size":"1 in"}}. '
    + 'Omit port for the first port. Gap measures port to port (minimum 40, rounded out to the grid). '
    + 'For a gauge use from: {"line":"l4","at":[300,20]} and side: "above". Start a drawing with at: [0,0]. For body placement use at: {"right_of":"Tank","gap":80}. '
    + 'On connect, omit at on a tee to minimize route cost. Supply line properties directly on connect. set_line accepts one identifier, a list, or "all". '
    + 'Use part and state names or identifiers. Operations run as one transaction. Null clears a value or name, or follows the default in another state.',
  {...edit, json: {...edit.json, $defs: editDefinitions}}, async (files, args) => {
    const dest = await files.path(args.path, ".fluid.json");
    return editing(dest, async () => {
      const {file, bytes} = await files.load(dest);
      checkedText(file);
      const result = operations(file, args.operations);
      if (!result.ok) throw new Usage(result.message);
      if (result.file !== file) await save(dest, checkedText(result.file), {expected: bytes});
      const {doc} = result.file;
      const rows = result.created.map(({kind, id, name}) => {
        if (kind === "part") {
          const part = findPart(doc, id)!;
          return `Part ${id} ${name} (${part.type}) at (${part.at.join(", ")})`;
        }
        if (kind === "line") {
          const line = findLine(doc, id)!;
          return `Line ${id}: ${endName(result.file, line.from)} to ${endName(result.file, line.to)}`;
        }
        if (kind === "type") return `Part type ${id} is named "${name}".`;
        if (kind === "junction") return `Junction ${id} at (${findJunction(doc, id)!.at.join(", ")})`;
        return `${kind === "state" ? "State" : "Fluid"} ${id} ${name}`;
      });
      return {text: [...rows.map((row) => row.replace(/[\r\n\u2028\u2029]+/g, " ")), ...result.notes, problemText(result.problems)].join("\n"),
        data: {created: result.created, notes: result.notes, problems: result.problems},
        errors: result.problems.some((p) => p.severity === "error")};
    });
  }),
  render_schematic: tool("Draw a state as SVG. Omit out for image text.",
    object({path, state: optional(string), theme: optional(choice(["light", "dark"])), out: optional(path)}), async (files, args) => {
      const {file} = await files.load(args.path);
      let state;
      try { state = args.state === undefined ? file.states[0]! : stateRef(file, args.state); }
      catch (e) { throw new Usage((e as Error).message); }
      const svg = renderSvg(file, state.id, args.theme), errors = problems(file).some((p) => p.severity === "error");
      if (args.out === undefined) return {text: svg, errors};
      const dest = await files.path(args.out, ".svg");
      await save(dest, svg);
      return {text: dest, errors};
    }),
  revisions: tool("List saved revisions, newest first.", source, async (files, args) => {
    const {file} = await files.load(args.path);
    return {text: revisions(file).reverse().map(r => [`Revision ${r.label}  ${r.date}${r.author ? "  " + r.author : ""}`,
      ...(revisionDamaged(file,r) ? [damageMessage(r.label)] : []), ...r.changes].join("\n")).join("\n\n") || "No revisions yet."};
  }),
  save_revision: tool("Save a revision. Omit changes to use the draft.", object({path, label: optional(string), author: optional(string), changes: optional(array(string))}), async (files, args) => {
    const dest = await files.path(args.path, ".fluid.json");
    return editing(dest, async () => {
      const {file, bytes} = await files.load(dest);
      checkedText(file);
      const next = saveRevision(file, args);
      await save(dest, checkedText(next), {expected: bytes});
      const saved = revisions(next).at(-1)!;
      return {text: [`Saved revision ${saved.label}.`, ...saved.changes].join("\n")};
    });
  }),
  compare: tool("Compare two revision labels. Use now for the open drawing.", object({path, from: string, to: string}), async (files, args) => {
    const {file} = await files.load(args.path);
    return {text: changeRows(revisionCopy(file, args.from), revisionCopy(file, args.to)).map(r => r.text).join("\n") || "No changes."};
  }),
  compare_schematics: tool("Compare drawings by identifier, older file first.", object({path, other: path}), async (files, args) => {
    const first = await files.load(args.path), second = await files.load(args.other);
    return {text: diffText(diff(first.file, second.file)), errors: [first, second].some(({file}) => problems(file).some((p) => p.severity === "error"))};
  }),
  list_part_types: tool("List part types, ports, positions and body sizes. Supply a path to include the drawing's own types.", object({path: optional(path)}), async (files, args) => {
    const doc = args.path === undefined ? undefined : (await files.load(args.path)).file.doc;
    return {text: listPartTypes(doc)};
  }),
};
export const toolList = Object.entries(tools).map(([name, {description, inputSchema}]) => ({name, description, inputSchema}));
