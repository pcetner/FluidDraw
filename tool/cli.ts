import { readFile, realpath } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { stdin } from "node:process";
import { tools } from "./actions";
import { Files, Usage } from "./files";
import { serve } from "./mcp";
import { parseJson } from "../src/core/json";
import format from "../docs/format.md?raw";
export { newSchematic, read, write } from "../src/core/file";
export { problems } from "../src/core/problems";
export { describe, listPartTypes } from "../src/core/describe";
export { flowOf } from "../src/core/flow";
export { operations } from "../src/core/operations";
export { renderSvg } from "../src/core/svg";
export { exportDrawing, fluidSystems } from "../src/core/export";
export { exportPdf, pdfExport } from "../src/core/export/pdf";
export { diff, diffText } from "../src/core/diff";

const help = `FluidDraw reads and writes local schematic files. Each command accepts --root <folder>.
  fluiddraw new loop.fluid.json --title "Cooling loop"
  fluiddraw check loop.fluid.json
  fluiddraw describe loop.fluid.json
  fluiddraw flow loop.fluid.json [--state "Drain mode"]
  fluiddraw render loop.fluid.json --state "Drain mode" --theme dark --units metric --flow show --sections open --out drawing.svg
  fluiddraw export loop.fluid.json --format dexpi|proteus|epanet [--state name] [--system line-id] [--units metric|US] [--out file]
  fluiddraw export loop.fluid.json --format pdf [--paper letter|tabloid] [--state name | --states json-list] [--flow show|hide] [--sections open|saved] [--out file.pdf]
  fluiddraw diff old.fluid.json loop.fluid.json
  fluiddraw list_children loop.fluid.json
  fluiddraw add_child loop.fluid.json skid.fluid.json 3 --name "Filter skid A" --x 200 --y 100
  fluiddraw set_child_state loop.fluid.json "Filter skid A" "Default State" "Shutdown"
  fluiddraw set_child_display loop.fluid.json "Filter skid A" in-place
  fluiddraw revisions loop.fluid.json
  fluiddraw save_revision loop.fluid.json [--label A] [--author "Sam"] [--changes "One change per line."]
  fluiddraw compare loop.fluid.json A now
  fluiddraw edit loop.fluid.json operations.json
  fluiddraw layout loop.fluid.json [--mode tidy|arrange] [part-name ...]
  fluiddraw types [drawing.fluid.json]
  fluiddraw format
  fluiddraw mcp --root .
Use - in place of operations.json to read the list from standard input.
Omit --out to print the result. A PDF is returned as base64 with notes. Use --help to print these examples.`;
function argumentsOf(args: string[], flags: string[]) {
  const options: Record<string, string> = {}, positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("--")) { positional.push(arg); continue; }
    const key = arg.slice(2);
    if (!flags.includes(key) || Object.hasOwn(options, key)) throw new Usage(`Unknown or repeated option ${arg}. Use --help to see the commands.`);
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) throw new Usage(`Supply a value after ${arg}.`);
    options[key] = value;
  }
  return {options, positional};
}

async function main(args: string[]) {
  if (!args.length) throw new Usage(help);
  if (args.includes("--help") || args[0] === "help") { console.log(help); return 0; }
  const [cmd, ...rest] = args;
  const flags = cmd === "add_child" ? ["name","x","y"] : cmd === "export" ? ["format", "state", "states", "paper", "flow", "sections", "system", "units", "out"] : cmd === "render" ? ["state", "theme", "units", "flow", "sections", "out"] : cmd === "new" ? ["title"] : cmd === "save_revision" ? ["label", "author", "changes"] : [];
  const {options, positional} = argumentsOf(rest, [...flags, ...(cmd==="layout" ? ["mode"] : cmd==="flow" ? ["state"] : []), "root"]);
  const count = cmd === "set_child_state" ? 4 : ["set_child_display","add_child","compare"].includes(cmd!) ? 3 : cmd === "edit" || cmd === "diff" ? 2 : cmd === "types" ? Math.min(1, positional.length) : ["format", "mcp"].includes(cmd!) ? 0 : 1;
  if (cmd === "layout" && !positional.length) throw new Usage("Give the drawing path followed by any part names.");
  if (cmd !== "layout" && positional.length !== count) throw new Usage(`The ${cmd} command takes ${count} positional arguments.\n${help}`);
  const files = await Files.under(options.root), [path, other] = positional;
  const {root: _root, ...params} = options;
  let output;
  switch (cmd) {
    case "layout": output = await tools.edit_schematic.call(files, {path, operations:[{op:"layout", ...params, ...(positional.length > 1 && {parts:positional.slice(1)})}]}); break;
    case "list_children": output = await tools.list_children.call(files,{path}); break;
    case "add_child": output = await tools.add_child.call(files,{path,source:other,revision:positional[2],name:params.name,
      x:params.x===undefined?undefined:Number(params.x),y:params.y===undefined?undefined:Number(params.y)}); break;
    case "set_child_display": output=await tools.set_child_display.call(files,{path,child:other,display:positional[2]}); break;
    case "set_child_state": output=await tools.set_child_state.call(files,{path,child:other,parentState:positional[2],childState:positional[3]}); break;
    case "new": output = await tools.new_schematic.call(files, {path, ...params}); break;
    case "describe": output = await tools.describe_schematic.call(files, {path}); break;
    case "flow": output = await tools.describe_schematic.call(files, {path,flow:params.state ?? true}); break;
    case "check": output = await tools.check_schematic.call(files, {path}); break;
    case "render": output = await tools.render_schematic.call(files, {path, ...params}); break;
    case "export":
      if (!params.format) throw new Usage("Choose --format pdf, dexpi, proteus, or epanet.");
      if (params.states !== undefined) {
        const result = parseJson(params.states);
        if (!result.ok) throw new Usage("Give --states as a JSON list of state names or identifiers.");
        output = await tools.render_schematic.call(files, {path, ...params, states:result.value});
      } else output = await tools.render_schematic.call(files, {path, ...params});
      break;
    case "diff": output = await tools.compare_schematics.call(files, {path, other}); break;
    case "revisions": output = await tools.revisions.call(files, {path}); break;
    case "save_revision": output = await tools.save_revision.call(files, {path, ...params, changes: params.changes?.split(/\r?\n/)}); break;
    case "compare": output = await tools.compare.call(files, {path, from: other, to: positional[2]}); break;
    case "edit": {
      let bytes;
      if (other === "-") {
        const chunks: Buffer[] = [];
        for await (const chunk of stdin) chunks.push(chunk);
        bytes = Buffer.concat(chunks);
      } else bytes = await readFile(await files.path(other!, ".json"));
      const parsed = parseJson(new TextDecoder("utf-8", {fatal: true}).decode(bytes), true);
      if (!parsed.ok) throw new Usage(parsed.problems.join("\n"));
      output = await tools.edit_schematic.call(files, {path, operations: parsed.value});
      break;
    }
    case "mcp": await serve(files); return 0;
    case "types": output = await tools.list_part_types.call(files, {path}); break;
    case "format": process.stdout.write(format); return 0;
    default: throw new Usage(`Unknown command "${cmd}".\n${help}`);
  }
  process.stdout.write((output.data ? JSON.stringify(output.data, null, 2) : output.text.trimEnd()) + "\n");
  return output.errors ? 1 : 0;
}

const entry = process.argv[1];
if (entry && [resolve(entry), await realpath(entry).catch(() => "")].some((p) => p && pathToFileURL(p).href === import.meta.url)) {
  main(process.argv.slice(2)).then((status) => { process.exitCode = status; }).catch((e: Error) => {
    console.error(e.message);
    process.exitCode = e instanceof Usage ? 2 : 1;
  });
}
