import { childLink } from "../src/core/model";
import { childState, displayChild, isUse, makeUse, setChildState, uses } from "../src/core/child";
import { partRef } from "../src/core/references";
import { settle } from "../src/core/names";
import type { Schematic } from "../src/core/file";
import { number } from "../src/core/schema";
import { newSchematic } from "../src/core/file";
import { editDefinitions, operationsInput, titleField } from "../src/core/operation-schema";
import { operations } from "../src/core/operations";
import { describe, listPartTypes } from "../src/core/describe";
import { flowOf } from "../src/core/flow";
import { diff, diffText } from "../src/core/diff";
import { problems, problemText } from "../src/core/problems";
import { renderSvg } from "../src/core/svg";
import { endName, stateRef } from "../src/core/references";
import { findJunction, findLine, findPart } from "../src/core/model";
import { changeRows } from "../src/core/change-text";
import { damageMessage, revisions, revisionCopy, revisionDamaged, saveRevision } from "../src/core/revision";
import { array, boolean, choice, object, oneOf, optional, requiredText, string } from "../src/core/schema";
import type { Schema } from "../src/core/schema";
import { checkedText, editing, Files, save, Usage } from "./files";
import { exchange, exchangeOptions } from "./exchange";

interface Output {text: string; errors?: boolean; data?: object}
function tool<T>(description: string, schema: Schema<T>, run: (files: Files, args: T) => Promise<Output>) {
  return {description, inputSchema: schema.json, async call(files: Files, input: unknown) {
    let args: T;
    try { args = schema.read(input, "the arguments"); } catch (e) { throw new Usage((e as Error).message); }
    return run(files, args);
  }};
}
const path = string, source = requiredText("path");
const ops: Schema<unknown> = {json: operationsInput, read: (v) => v}; // Each operation reports its own number.
const edit = object({path, operations: ops});
async function changeChild(files: Files, path: string, change:(file:Schematic)=>Schematic) {
  const dest=await files.path(path,".fluid.json");
  return editing(dest,async()=>{
    const {file,bytes}=await files.load(dest);
    const next=change(file);
    await save(dest,checkedText(next),{expected:bytes});
    const list=problems(next);
    return {text:["Saved "+next.title+".",...(list.length ? [problemText(list)] : [])].join("\n"), errors:list.some(p=>p.severity==="error")};
  });
}
function childRef(file:Schematic, ref:string) {
  const part=partRef(file,ref);
  if (!isUse(part)) throw new Usage("Choose a child schematic by name or identifier.");
  return part;
}
export const tools = {
  new_schematic: tool("Create a .fluid.json drawing.", object({path, title: optional(titleField)}), async (files, args) => {
    const file = newSchematic(args.title), dest = await files.path(args.path, ".fluid.json");
    let text: string;
    try { text = checkedText(file); } catch (e) { throw new Usage((e as Error).message); }
    await save(dest, text, {newFile: true});
    return {text: `Created "${file.title}" at ${dest}.`};
  }),
  describe_schematic: tool("Read parts, lines, states and sections. Set flow to a state name or true for default-state flow as JSON.",
  object({path,flow:optional(oneOf(boolean,string))}), async (files, args) => {
    const {file, message} = await files.load(args.path);
    if (args.flow === true || typeof args.flow === "string") {
      const state=stateRef(file,args.flow===true ? file.states[0]!.id : args.flow);
      const data={state:state.id,...flowOf(file,state.id)};
      return {text:JSON.stringify(data), data};
    }
    return {text: [message,describe(file)].filter(Boolean).join("\n"), errors: problems(file).some((p) => p.severity === "error")};
  }),
  check_schematic: tool("Find drawing problems and corrections.", source, async (files, args) => {
    const {file, message} = await files.load(args.path), list = problems(file);
    return {text: [message,problemText(list)].filter(Boolean).join("\n"), errors: list.some((p) => p.severity === "error")};
  }),
  edit_schematic: tool('Place and connect {"op":"add_part","type":"pump","from":{"part":"Tank","port":"right"}}. '
    + 'Tee from {"line":"l4"} with side "above". Port-to-port gap 40 (tanks 10). '
    + 'Part name or id. set_line: id, list or "all". Null clears. One transaction.',
  {...edit, json: {...edit.json, $defs: editDefinitions}}, async (files, args) => {
    const dest = await files.path(args.path, ".fluid.json");
    return editing(dest, async () => {
      const {file, bytes, message} = await files.load(dest);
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
        if (kind === "section") return `Added section "${name}" (${id}).`;
        if (kind === "note") return "Added " + name.toLowerCase() + " " + id + ".";
        if (kind === "type") return `Part type ${id} is named "${name}".`;
        if (kind === "junction") return `Junction ${id} at (${findJunction(doc, id)!.at.join(", ")})`;
        return `${kind === "state" ? "State" : "Fluid"} ${id} ${name}`;
      });
      const notes = message ? [message, ...result.notes] : result.notes;
      return {text: [...rows.map((row) => row.replace(/[\r\n\u2028\u2029]+/g, " ")), ...notes, problemText(result.problems)].join("\n"),
        data: {created: result.created, notes, problems: result.problems},
        errors: result.problems.some((p) => p.severity === "error")};
    });
  }),
  render_schematic: tool("Export SVG, PDF drawing sheets, or an exchange file with notes.",
    object({path, state: optional(string), theme: optional(choice(["light", "dark"])), flow: optional(choice(["hide", "show"])), sections:optional(choice(["open","saved"])), out: optional(path), ...exchangeOptions}), async (files, args) => {
      const {file} = await files.load(args.path);
      if (args.format !== "pdf" && (args.states !== undefined || args.paper !== undefined))
        throw new Usage("Choose PDF to use paper or states.");
      if (args.format) return exchange(files, file, args.format, args);
      let state;
      try { state = args.state === undefined ? file.states[0]! : stateRef(file, args.state); }
      catch (e) { throw new Usage((e as Error).message); }
      const svg = renderSvg(file, state.id, args.theme,args.units,undefined,args.flow === "show" ? flowOf(file,state.id) : undefined,args.sections), errors = problems(file).some((p) => p.severity === "error");
      if (args.out === undefined) return {text: svg, errors};
      const dest = await files.path(args.out, ".svg");
      await save(dest, svg);
      return {text: dest, errors};
    }),
  revisions: tool("List revisions, newest first.", source, async (files, args) => {
    const {file} = await files.load(args.path);
    return {text: revisions(file).reverse().map(r => [`Revision ${r.label}  ${r.date}${r.author ? "  " + r.author : ""}`,
      ...(revisionDamaged(file,r) ? [damageMessage(r.label)] : []), ...r.changes].join("\n")).join("\n\n") || "No revisions yet."};
  }),
  save_revision: tool("Save a revision.", object({path, label: optional(string), author: optional(string), changes: optional(array(string))}), async (files, args) => {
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
  compare: tool("Compare revision labels or now.", requiredText("path","from","to"), async (files, args) => {
    const {file} = await files.load(args.path);
    return {text: changeRows(revisionCopy(file, args.from), revisionCopy(file, args.to)).map(r => r.text).join("\n") || "No changes."};
  }),
  compare_schematics: tool("Compare drawings, older first.", requiredText("path","other"), async (files, args) => {
    const first = await files.load(args.path), second = await files.load(args.other);
    return {text: diffText(diff(first.file, second.file)), errors: [first, second].some(({file}) => problems(file).some((p) => p.severity === "error"))};
  }),
  list_part_types: tool("List types, ports and positions.", object({path: optional(path)}), async (files, args) => {
    const doc = args.path === undefined ? undefined : (await files.load(args.path)).file.doc;
    return {text: listPartTypes(doc)};
  }),
  list_children: tool("List child uses, pinned revisions, display, and state selections.",source,async(files,args)=>{
    const {file}=await files.load(args.path);
    return {text:uses(file).map(p=>p.id+" "+p.name+" ("+p[childLink].copy.title+", revision "+p[childLink].revision+", "+p[childLink].display+"). "+
      file.states.map(s=>s.name+" uses "+p[childLink].copy.states.find(c=>c.id===childState(p,s.id))!.name).join(". ")).join("\n") || "No child schematics."};
  }),
  add_child: tool("Insert a saved child revision at x and y.",object({path,source:path,revision:string,name:optional(string),x:optional(number),y:optional(number)}),async(files,args)=>{
    const source=(await files.load(args.source)).file;
    return changeChild(files,args.path,file=>{
      const n=file.lastId.part+1;
      const part=makeUse(file,source,args.revision,"p"+n,[args.x ?? 0,args.y ?? 0],args.name);
      return {...file,lastId:{...file.lastId,part:n},doc:settle({...file.doc,parts:[...file.doc.parts,part]},file)};
    });
  }),
  set_child_state: tool("Choose the child state for one parent state.",object({path,child:string,parentState:string,childState:string}),async(files,args)=>
    changeChild(files,args.path,file=>{
      const p=childRef(file,args.child);
      return {...file,doc:setChildState(file.doc,p,stateRef(file,args.parentState).id,stateRef(p[childLink].copy,args.childState).id)};
    })),
  set_child_display: tool("Show a schematic as a block or in place.",object({path,child:string,display:choice(["block","in-place"])}),async(files,args)=>
    changeChild(files,args.path,file=>({...file,doc:displayChild(file.doc,childRef(file,args.child),args.display)}))),
};
export const toolList = Object.entries(tools).map(([name, {description, inputSchema}]) => ({name, description, inputSchema}));
