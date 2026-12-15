import { afterAll, beforeAll, expect, it } from "vitest";
import { build } from "vite";
import { execFile, spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, symlink, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { loopOps } from "./access-fixtures";
import { pumpBanks } from "./layout-workload";

let folder: string, root: string, bundle: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "fluiddraw-test-"));
  root = join(folder, "drawings");
  await mkdir(root);
  const outDir = join(folder, "build");
  await build({configFile: resolve("vite.tool.config.ts"), build: {outDir}, logLevel: "error"});
  bundle = join(outDir, "fluiddraw.js");
});
afterAll(async () => {
  // This is the unique directory returned by mkdtemp for this suite.
  if (folder && dirname(resolve(folder)) === resolve(tmpdir()) && basename(folder).startsWith("fluiddraw-test-"))
    await rm(folder, {recursive: true, force: true});
});
function cli(args: string[], input?: string) {
  const run = spawnSync(process.execPath, [bundle, ...args, "--root", root], {input, encoding: "utf8", timeout: 10000});
  if (run.error) throw run.error;
  return {code: run.status, out: run.stdout, err: run.stderr};
}

it("reports the drawing errors that a child brings with it",async()=>{
  await writeFile(join(root,"mixed.fluid.json"),JSON.stringify({format:"fluiddraw",version:1,title:"Mixed",parts:[
    {id:"v",type:"ball-valve",at:[0,0]}],lines:[{id:"a",from:{point:[-80,0]},to:{part:"v",port:"a"},fluid:"water"},
    {id:"b",from:{part:"v",port:"b"},to:{point:[80,0]},fluid:"air"}]}));
  cli(["save_revision","mixed.fluid.json","--label","1"]);
  expect(cli(["new","holder.fluid.json"]).code).toBe(0);
  const added = cli(["add_child","holder.fluid.json","mixed.fluid.json","1","--name","Skid"]);
  expect(added.out).toMatch(/^Saved [^]*Error/);
  expect(added.code).toBe(cli(["check","holder.fluid.json"]).code);
  expect(added.code).not.toBe(0);
});

it("adds a pinned child through the command line and changes the use independently",async()=>{
  const child="source.fluid.json", parent="parent.fluid.json";
  expect(cli(["new",child,"--title","Filter skid"]).code).toBe(0);
  expect(cli(["edit",child,"-"],JSON.stringify([{op:"add_state",name:"Isolated"}])).code).toBe(0);
  expect(cli(["save_revision",child,"--label","3"]).code).toBe(0);
  expect(cli(["new",parent]).code).toBe(0);
  expect(cli(["add_child",parent,child,"3","--name","Skid A","--x","240"]).code).toBe(0);
  expect(cli(["set_child_state",parent,"Skid A","Default State","Isolated"]).code).toBe(0);
  expect(cli(["set_child_display",parent,"Skid A","in-place"]).code).toBe(0);
  expect(cli(["list_children",parent]).out).toContain("revision 3, in-place). Default State uses Isolated");
  const content=await readFile(join(root,parent),"utf8");
  expect(cli(["add_child",parent,child,"unknown"]).code).not.toBe(0);
  expect(await readFile(join(root,parent),"utf8")).toBe(content);
  expect(cli(["save_revision",parent,"--label","1"]).code).toBe(0);
  const original = await readFile(join(root,child),"utf8");
  for (const [source,label] of [[child,"3"],[parent,"1"]]) {
    expect(cli(["add_child",child,source!,label!])).toMatchObject({code:1,err:expect.stringContaining("A drawing cannot be inserted into itself")});
    expect(await readFile(join(root,child),"utf8")).toBe(original);
  }
});

for (const [parts,lines,limit] of [[100,150,700],[300,400,2000]] as const) {
  it.each(["tidy","arrange"])("%s saves "+parts+" parts and "+lines+" pipes within budget", async mode => {
    const times: number[] = [];
    for (let trial=0;trial<3;trial++) {
      const path = mode+"-"+parts+"-"+trial+".fluid.json", dest = join(root,path);
      const raw = pumpBanks(parts,lines,trial*19000), before = JSON.parse(raw);
      expect(before.parts).toHaveLength(parts);
      expect(before.lines).toHaveLength(lines);
      await writeFile(dest,raw,{flag:"wx"});
      const start = performance.now(), run = cli(["layout",path,"--mode",mode]);
      times.push(performance.now()-start);
      expect(run.code,run.err).toBe(0);
      const after = JSON.parse(await readFile(dest,"utf8"));
      expect(after.parts.some((p: {at:number[]},i: number) =>
        p.at.some((v,k) => v!==before.parts[i].at[k]))).toBe(true);
    }
    console.log(mode,parts,lines,"ms",times.map(Math.round));
    expect(times.sort((a,b) => a-b)[1]).toBeLessThan(limit);
  },30000);
}

it("runs the command-line examples and returns the documented exit codes", async () => {
  expect(cli(["--help"]).out).toContain("fluiddraw mcp");
  expect(cli(["format"]).out).toBe(await readFile("docs/format.md", "utf8"));
  expect(cli(["types"]).out).toContain("solenoid-valve has ports in, out");
  const name = "cli.fluid.json";
  expect(cli(["new", name, "--title", "Initial"]).code).toBe(0);
  const original = await readFile(join(root, name));
  expect(cli(["new", name]).code).toBe(1);
  expect(await readFile(join(root, name))).toEqual(original);
  expect(cli(["edit", name, "-"], JSON.stringify([...loopOps, {op: "delete", id: "bad"}]))).toMatchObject({code: 2, err: expect.stringMatching(/Operation \d+ failed/)});
  expect(await readFile(join(root, name))).toEqual(original);
  await writeFile(join(root, "ops.json"), JSON.stringify(loopOps));
  expect(cli(["edit", name, "ops.json"])).toMatchObject({code: 0, out: expect.stringContaining("WPU-001")});
  expect(cli(["save_revision", name, "--label", "A", "--author", "Lee"]).out).toBe("Saved revision A.\nFirst revision.\n");
  expect(cli(["revisions", name]).out).toMatch(/Revision A .*Lee/);
  expect(cli(["compare", name, "A", "now"]).out).toBe("No changes.\n");
  expect(cli(["edit", name, "-"], '[{"op":"set_title","title":"Review"},{"op":"move_part","part":"p1","at":[0,40]}]').code).toBe(0);
  expect(cli(["save_revision", name, "--changes", "Review copy."]).out).toContain("Review copy.");
  const comparison = cli(["compare", name, "A", "2"]).out;
  expect(comparison).toContain("from Initial to Review");
  expect(comparison).toContain("Moved WPU-001 from (0, 0) to (0, 40).");
  expect(cli(["check", name])).toEqual({code: 0, out: "No problems found.\n", err: ""});
  expect(cli(["describe", name]).out).toContain("WBV-001 port a");
  expect(cli(["render", name, "--state", "missing"]).code).toBe(2);
  expect(cli(["render", name, "--out", "cli.svg"]).code).toBe(0);
  expect(await readFile(join(root, "cli.svg"), "utf8")).toContain("<svg");
  expect(cli(["new", "blank.fluid.json"]).code).toBe(0);
  const differences = cli(["diff", "blank.fluid.json", name]).out;
  expect(differences).toContain("WPU-001 (p1) was added.");
  expect(differences).toContain("The second file has 2 more revisions.");
  expect(differences).not.toContain("snapshot");
  expect(cli(["edit", name, "-"], '[{"op":"set_line","line":"l1","pressure":"30 psig","pressureRating":"20 psig"}]').code).toBe(1);
  expect(cli(["check", name])).toMatchObject({code: 1, out: expect.stringContaining("30 psig")});
  expect(cli(["check"]).code).toBe(2);
  expect(cli(["render", name, "--theme", "amber"]).code).toBe(2);
  expect(cli(["bad", name]).code).toBe(2);
}, 30000);

it("refuses escapes, wrong suffixes, duplicate keys, lossy numbers, future files and invalid text", async () => {
  const outside = join(folder, "outside");
  await mkdir(outside);
  await symlink(outside, join(root, "link"), process.platform === "win32" ? "junction" : "dir");
  for (const path of ["../outside/x.fluid.json", "link/x.fluid.json", "bad.txt"]) expect(cli(["new", path]).code).toBe(2);
  expect(await readdir(outside)).toEqual([]);
  for (const [i, bytes] of [
    Buffer.from('{"format":"fluiddraw","version":9}'),
    Buffer.from('{"format":"fluiddraw","version":1,"x":1,"x":2}'),
    Buffer.from('{"format":"fluiddraw","version":1,"future":1.0000000000000000001}'),
    Buffer.from('{"format":"fluiddraw","version":1,"parts":[{"id":"p1","type":"tank","at":[0.0000001,0]}]}'),
    Buffer.concat([Buffer.from('{"format":"fluiddraw","version":1,"title":"'), Buffer.from([0xff]), Buffer.from('"}')]),
  ].entries()) {
    const path = "bad-" + i + ".fluid.json";
    await writeFile(join(root, path), bytes);
    expect(cli(["edit", path, "-"], '[{"op":"set_title","title":"Lost"}]').code).toBe(1);
    expect(await readFile(join(root, path))).toEqual(bytes);
  }
  expect((await readdir(root)).filter((f) => f.endsWith(".lock") || f.endsWith(".tmp"))).toEqual([]);
  expect(cli(["new", "protected.fluid.json"]).code).toBe(0);
  expect(cli(["render", "protected.fluid.json", "--out", "../outside/stolen.svg"]).code).toBe(2);
});

it("takes over the lock of a process that stopped, and respects the lock of a process that runs", async () => {
  expect(cli(["new", "lock.fluid.json"]).code).toBe(0);
  const lock = join(root, "lock.fluid.json.lock"), rename = '[{"op":"set_title","title":"New"}]';
  await writeFile(lock, String(process.pid));
  expect(cli(["edit", "lock.fluid.json", "-"], rename)).toMatchObject({code: 1, err: expect.stringContaining("Another edit holds")});
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  await writeFile(lock, String(gone));
  expect(cli(["edit", "lock.fluid.json", "-"], rename).code).toBe(0);
  expect((await readdir(root)).filter((f) => f.includes(".lock"))).toEqual([]);
});

it("keeps every edit that it reports as done when many processes find the same old lock", async () => {
  expect(cli(["new", "crowd.fluid.json"]).code).toBe(0);
  await writeFile(join(root, "crowd.fluid.json.lock"), String(spawnSync(process.execPath, ["-e", ""]).pid));
  const names = Array.from({length: 8}, (_, i) => `State ${i}`);
  const codes = await Promise.all(names.map((name) => new Promise<number>((done) => {
    const child = spawn(process.execPath, [bundle, "edit", "crowd.fluid.json", "-", "--root", root], {stdio: ["pipe", "ignore", "ignore"]});
    child.on("exit", (code) => done(code ?? -1));
    child.stdin.end(JSON.stringify([{op: "add_state", name}]));
  })));
  const saved = JSON.parse(await readFile(join(root, "crowd.fluid.json"), "utf8")).states.map((s: {name: string}) => s.name);
  expect(saved.slice(1).sort()).toEqual(names.filter((_, i) => codes[i] === 0));
  expect((await readdir(root)).filter((f) => f.includes("crowd") && f !== "crowd.fluid.json")).toEqual([]);
}, 30000);

it("says which typed values an edit removed", () => {
  expect(cli(["new", "values.fluid.json"]).code).toBe(0);
  const run = (ops: object[]) => cli(["edit", "values.fluid.json", "-"], JSON.stringify(ops));
  expect(run([{op: "add_part", type: "tank", at: [0, 0]}, {op: "add_part", type: "tank", at: [300, 0]}, {op: "add_part", type: "pressure-gauge", at: [150, -80]},
    {op: "connect", from: {part: "p1", port: "right"}, to: {part: "p2", port: "left"}, length: "3 ft"}]).out).not.toContain("removed");
  expect(run([{op: "connect", from: {part: "p3", port: "process"}, to: {line: "l1", at: [150, 20]}}]).out)
    .toContain("Operation 1: The line is now two lines, so FluidDraw removed its length (3 ft).");
  expect(run([{op: "set_line", line: "l1", pressure: "10 psig"}, {op: "set_line", line: "l2", pressure: "20 psig"}, {op: "delete", id: "p3"}]).out).not.toContain("removed");
  expect(run([{op: "delete", id: "l3"}]).out).toContain("Joining lines removed pressure 20 psig.");
});

it("imports the same bundle as a library without starting the command line", () => {
  const url = pathToFileURL(bundle).href;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e",
    `const lib = await import(${JSON.stringify(url)}); const f = lib.newSchematic(); console.log(lib.diffText(lib.diff(f, f)));`], {encoding: "utf8"});
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout).toBe("No changes.\n");
});

it("publishes exactly one complete file when two clients create the same path", async () => {
  const create = (title: string) => new Promise<number | string>((done) => {
    execFile(process.execPath, [bundle, "new", "race.fluid.json", "--title", title, "--root", root],
      (err) => done(err?.code ?? 0));
  });
  expect((await Promise.all([create("First"), create("Second")])).sort()).toEqual([0, 1]);
  const saved = JSON.parse(await readFile(join(root, "race.fluid.json"), "utf8"));
  expect(["First", "Second"]).toContain(saved.title);
  expect(saved.states[0].name).toBe("Default State");
});

function mcp() {
  const child = spawn(process.execPath, [bundle, "mcp", "--root", root], {stdio: "pipe"});
  const output = createInterface({input: child.stdout})[Symbol.asyncIterator]();
  const exited = once(child, "exit");
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (text) => { stderr += text; });
  const send = (obj: object) => child.stdin.write(JSON.stringify(obj) + "\n");
  const read = async () => {
    const next = await output.next();
    if (next.done) throw new Error("The server exited. " + stderr);
    return JSON.parse(next.value);
  };
  let id = 0;
  return {child, read, send, async request(method: string, params: object = {}) {
    send({jsonrpc: "2.0", id: ++id, method, params});
    const reply = await read();
    expect(reply).toMatchObject({jsonrpc: "2.0", id});
    return reply;
  }, async end() {
    child.stdin.end();
    expect((await exited)[0], stderr).toBe(0);
    expect(stderr).toBe("");
  }};
}

it("shares the new line, part and tank units between the command line and the server", async () => {
  const path = "unit-choices.fluid.json", server = mcp();
  try {
    expect(cli(["new",path]).code).toBe(0);
    const ops = [...loopOps,
      {op:"set_line",line:"l1",length:"4 yards",pressure:"1 inH2O g"},
      {op:"set_part",part:"p2",size:"600 µm",pressureRating:"2 kgf/cm2 g"},
      {op:"configure_part",part:"p3",tank:{width:6,height:8,shape:"vertical",use:"holds-water",
        ports:[{name:"left",side:"left",place:2},{name:"right",side:"right",place:2}],capacity:"1 bbl",showCapacity:true}}];
    const edit = cli(["edit",path,"-"],JSON.stringify(ops));
    expect(edit.code,edit.err).toBe(0);
    expect(cli(["render",path,"--units","metric"]).out).toContain("159 L");
    const reply = await server.request("tools/call",{name:"edit_schematic",arguments:{path,operations:[
      {op:"set_line",line:"l1",length:"1 mile",pressure:"25 torr absolute"},
      {op:"set_part",part:"p2",size:"2 decimeters",pressureRating:"2 ksi g"}]},_meta:{
      "io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}});
    expect(reply.result.isError,JSON.stringify(reply.result)).not.toBe(true);
    const saved = JSON.parse(await readFile(join(root,path),"utf8"));
    expect(saved.lines.find((l: {id:string}) => l.id === "l1").pressure).toBe("25 torr absolute");
    expect(saved.parts.find((p: {id:string}) => p.id === "p2").pressureRating).toBe("2 ksi g");
  } finally { await server.end(); }
});

// Parse the image with the platform's XML parser. No Node package is needed.
function parseSvg(text: string) {
  const windows = process.platform === "win32";
  const script = windows
    ? "$ErrorActionPreference='Stop'; [Console]::InputEncoding=[Text.Encoding]::UTF8; $xml=[xml][Console]::In.ReadToEnd(); $xml.DocumentElement.NamespaceURI; $xml.GetElementsByTagName('script').Count; $xml.GetElementsByTagName('text') | ForEach-Object { $_.InnerText }"
    : "import sys,xml.etree.ElementTree as E; r=E.fromstring(sys.stdin.buffer.read()); print(r.tag); print(len(r.findall('.//{*}script'))); print(*[n.text for n in r.findall('.//{*}text')],sep='\\n')";
  const parsed = spawnSync(windows ? "powershell.exe" : "python3", windows ? ["-NoProfile", "-NonInteractive", "-Command", script] : ["-c", script], {input: text, encoding: "utf8"});
  expect(parsed.status, parsed.stderr).toBe(0);
  expect(parsed.stdout).toContain("http://www.w3.org/2000/svg");
  expect(parsed.stdout.split(/\r?\n/)[1]).toBe("0");
  return parsed.stdout;
}

it("negotiates a legacy session and builds, checks, describes, compares and draws a loop", async () => {
  const server = mcp();
  try {
    const init = await server.request("initialize", {protocolVersion: "1999-01-01", capabilities: {}, clientInfo: {name: "test", version: "1"}});
    expect(init.result).toMatchObject({protocolVersion: "2025-11-25", capabilities: {tools: {}}});
    expect(init.result.instructions).toMatch(/list_part_types.*new_schematic.*one edit_schematic.*render_schematic.*check_schematic.*Open file/);
    // Some clients ask for the tools before they send the notification.
    expect((await server.request("tools/list")).result.tools).toHaveLength(14);
    server.send({jsonrpc: "2.0", method: "notifications/initialized"});
    const reply = await server.request("tools/list");
    expect(Buffer.byteLength(JSON.stringify(reply))).toBeLessThan(15_000);
    expect(reply.result.nextCursor).toBeUndefined();
    const listing = reply.result.tools;
    expect(listing).toHaveLength(14);
    expect(listing.map((t:{name:string}) => t.name)).toEqual(expect.arrayContaining([
      "list_children","add_child","set_child_state","set_child_display"]));
    const edit = listing.find((t: {name: string}) => t.name === "edit_schematic");
    expect(edit.inputSchema.properties.operations.items.oneOf).toHaveLength(27);
    const schemaText = JSON.stringify(edit.inputSchema);
    expect(schemaText.match(/"right_of":/g)).toHaveLength(1);
    const references = [...schemaText.matchAll(/"\$ref":"([^"]+)"/g)].map(match => match[1]!);
    expect(references.length).toBeGreaterThan(0);
    for (const reference of references) {
      expect(reference).toMatch(/^#\w+$/);
      expect(edit.inputSchema.$defs[reference.slice(1)]?.$anchor).toBe(reference.slice(1));
    }
    expect(edit.description).toMatch(/^Place and connect.*"from":\{"part":"Tank"/);
    for (const guidance of [/port.to.port/i,/40/,/set_line.*list.*"all"/,/name or id/i,/one transaction/i])
      expect(edit.description).toMatch(guidance);
    const types = await server.request("tools/call", {name: "list_part_types"});
    expect(types.result.content[0].text).toContain("pump has ports in, out");
    const path = "protocol.fluid.json";
    const call = async (name: string, args: object) => (await server.request("tools/call", {name, arguments: {path, ...args}})).result;
    expect((await call("new_schematic", {title: "Cooling loop"})).isError).toBeUndefined();
    expect((await call("new_schematic", {})).isError).toBe(true);
    const changes = await call("edit_schematic", {operations: [...loopOps, {op: "rename_part", part: "p3", name: "<script>Tank</script>"},
      {op: "add_state", name: "Drain mode"}, {op: "set_position", state: "Drain mode", part: "p1", position: "stopped"}]});
    expect((await call("save_revision", {label:"A", changes:["Approved."]})).content[0].text).toContain("Approved.");
    expect((await call("revisions", {})).content[0].text).toContain("Revision A");
    expect((await call("compare", {from:"A",to:"now"})).content[0].text).toBe("No changes.");
    expect((await call("save_revision", {})).isError).toBe(true);
    const rows = changes.content[0].text.split("\n");
    expect(rows).toHaveLength(8);
    expect(rows).toContain("Part p1 WPU-001 (pump) at (0, 0)");
    expect(rows).toContain("Line l1: WPU-001 port out to WBV-001 port a");
    expect(rows).toContain("State s2 Drain mode");
    expect(rows.at(-1)).toBe("No problems found.");
    expect((await call("check_schematic", {})).content[0].text).toBe("No problems found.");
    expect((await call("describe_schematic", {})).content[0].text).toContain("out -> WBV-001 port a");
    const replyFlow=await call("describe_schematic", {flow:"Drain mode"});
    const flow=JSON.parse(replyFlow.content[0].text);
    expect(replyFlow.structuredContent).toEqual(flow);
    expect(flow).toMatchObject({state:"s2",lines:{l1:"none",l2:"none",l3:"none"}});
    expect(JSON.parse(cli(["flow",path,"--state","Drain mode"]).out)).toEqual(flow);
    expect(JSON.parse(cli(["flow",path]).out).lines).toEqual({l1:"forward",l2:"forward",l3:"forward"});
    expect(cli(["describe",path]).out).toContain("l1 carries flow from WPU-001 to WBV-001.");
    expect((await call("list_part_types", {})).content[0].text).toContain("pressure-gauge");
    expect((await call("compare_schematics", {other: path})).content[0].text).toBe("No changes.");
    const working = JSON.parse(await readFile(join(root,path), "utf8"));
    await writeFile(join(root,"working.fluid.json"), JSON.stringify({...working, revisions:[]}));
    expect((await call("compare_schematics", {other:"working.fluid.json"})).content[0].text).toBe("The second file has 1 fewer revision.");
    const svg = (await call("render_schematic", {state: "Drain mode", theme: "dark"})).content[0].text;
    expect(parseSvg(svg)).toContain("<script>Tank</script>");
    const dest = (await call("render_schematic", {out: "loop.svg", state: "Drain mode", theme: "dark"})).content[0].text;
    expect(await readFile(dest, "utf8")).toBe(svg);
    await call("edit_schematic", {operations:[{op:"delete",id:"p2"},{op:"set_position",part:"p1",state:"Drain mode",position:"running"}]});
    expect((await call("compare", {from:"A",to:"now"})).content[0].text).toBe(
      "Removed the ball valve WBV-001 between WPU-001 and <script>Tank</script>, and joined the pipe.\n" +
      "Changed the position of WPU-001 in Drain mode from Stopped to Running.");
    expect((await call("edit_schematic", {operations: [{op: "turn_part", part: "p8", by: 90}]}))).toMatchObject({isError: true, content: [{type: "text", text: expect.stringContaining("Operation 1 failed.")}]});
    expect((await call("describe_schematic", {path: "../escape.fluid.json"})).isError).toBe(true);
  } finally { await server.end(); }
}, 15000);

it("creates a section through the server and renders it open or collapsed from the command line",async () => {
  const server = mcp(), path = "sections.fluid.json";
  const call = async (name: string,args: object) => {
    const reply = await server.request("tools/call",{name,arguments:{path,...args},_meta:{
      "io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}});
    expect(reply.result.isError).not.toBe(true);
    return reply.result.content[0].text;
  };
  try {
    await call("new_schematic",{});
    const created = await call("edit_schematic",{operations:[...loopOps,{op:"make_section",id:"skid",name:"Pump skid",members:["p1","p2"]}]});
    expect(created).toContain('Added section "Pump skid" (skid).');
    await call("save_revision",{label:"A"});
    expect(cli(["edit",path,"-"],JSON.stringify([{op:"set_section",section:"skid",collapsed:true,portNames:{l2:"Feed"}}])).code).toBe(0);
    expect(cli(["render",path]).out).toContain('data-part-path="skid"');
    expect(cli(["render",path,"--sections","open"]).out).toContain('data-part-path="p2"');
    expect(await call("describe_schematic",{})).toContain("Its boundary pipes are l2, l3.");
    expect(await call("compare",{from:"A",to:"now"})).toContain("Collapsed the section Pump skid.");
    await call("edit_schematic",{operations:[{op:"remove_section",section:"skid"}]});
    expect(cli(["describe",path]).out).not.toContain("Pump skid");
  } finally { await server.end(); }
});

it("serves the child commands over the Model Context Protocol",async()=>{
  const server=mcp(), parent="mcp-parent.fluid.json", child="mcp-child.fluid.json";
  const call=async(name:string,args:object)=>{
    const reply=await server.request("tools/call",{name,arguments:args,_meta:{
      "io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}});
    expect(reply.result.isError).not.toBe(true);
    return reply.result.content[0].text;
  };
  try {
    await call("new_schematic",{path:parent});
    await call("new_schematic",{path:child,title:"Filter skid"});
    await call("edit_schematic",{path:child,operations:[{op:"add_state",name:"Service"}]});
    await call("save_revision",{path:child,label:"3"});
    await call("add_child",{path:parent,source:child,revision:"3",name:"Skid",x:200,y:80});
    await call("set_child_state",{path:parent,child:"Skid",parentState:"Default State",childState:"Service"});
    await call("set_child_display",{path:parent,child:"Skid",display:"in-place"});
    expect(await call("list_children",{path:parent})).toContain("Default State uses Service");
    expect(await call("describe_schematic",{path:parent})).toContain("Skid / ");
    expect(await call("check_schematic",{path:parent})).toBe("No problems found.");
  } finally {await server.end();}
});

it("builds the shipped filter skid with one edit call and reports a refusal without changing the file", async () => {
  const server = mcp(), path = "skid.fluid.json";
  const call = async (name: string, args: object) => (await server.request("tools/call", {
    name, arguments: {path, ...args}, _meta: {"io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {}},
  })).result;
  try {
    await call("new_schematic", {});
    const operations = JSON.parse(await readFile("examples/filter-skid.operations.json", "utf8"));
    const changes = await call("edit_schematic", {operations});
    expect(changes.content[0].text.split("\n")).toHaveLength(30);
    expect(changes.content[0].text).toContain("Junction j4 at (710, 20)");
    const saved = await readFile(join(root, path), "utf8");
    expect(saved).toBe((await readFile("examples/filter-skid.fluid.json", "utf8")).replaceAll("\r\n", "\n"));
    expect((await call("check_schematic", {})).content[0].text).toBe("No problems found.");
    expect(parseSvg((await call("render_schematic", {})).content[0].text)).toContain("Inlet pressure");
    const bad = await call("edit_schematic", {operations: [{op:"set_title",title:"Incomplete"},
      {op:"add_part",type:"pump",from:{part:"Tank",port:"right"}}]});
    expect(bad).toMatchObject({isError: true, content: [{type: "text", text: expect.stringMatching(/Operation 2.*occupied/)}]});
    expect(await readFile(join(root, path), "utf8")).toBe(saved);
    const warning = await call("edit_schematic", {operations: [{op:"add_part",type:"pump",at:[900,0],name:"Spare"}]});
    expect(warning.content[0].text).toMatch(/^Part p10 Spare \(pump\) at \(900, 0\)\nWarning: Spare \(p10\) has no connections/);
  } finally { await server.end(); }
}, 15000);

it("lists the loaded drawing's types through both program interfaces and restores a symbol without changing the file", async () => {
  const path = "exchanger.fluid.json";
  const original = (await readFile("examples/heat-exchanger.fluid.json", "utf8")).replaceAll("\r\n", "\n");
  await writeFile(join(root, path), original);
  expect(cli(["types", path]).out).toContain("heat-exchanger has ports water-in, water-out, glycol-out, glycol-in");
  expect(cli(["types"]).out).not.toContain("heat-exchanger");
  const server = mcp();
  try {
    const meta = {_meta: {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}}};
    const call = async (name: string, args: object) => (await server.request("tools/call", {...meta, name, arguments: {path, ...args}})).result;
    expect((await call("list_part_types", {})).content[0].text).toContain("heat-exchanger");
    const symbol = {type: "pump", style: "custom"};
    const shapes = [{kind: "text", at: [0, 0], size: 2, text: "<script>"}];
    expect((await call("edit_schematic", {operations: [{op: "set_symbol", ...symbol, shapes}]})).isError).toBeUndefined();
    expect(parseSvg((await call("render_schematic", {})).content[0].text)).toContain("<script>");
    expect((await call("edit_schematic", {operations: [{op: "restore_symbol", ...symbol}]})).isError).toBeUndefined();
    expect(await readFile(join(root, path), "utf8")).toBe(original);
  } finally { await server.end(); }
});

it("saves the layout from the command line and by part name through the server", async () => {
  const path = "layout.fluid.json", dest = join(root,path);
  await writeFile(dest,JSON.stringify({format:"fluiddraw",version:1,parts:[
    {id:"t",type:"tank",name:"Tank"},{id:"p",type:"pump",name:"Feed pump"}],
    lines:[{id:"l",from:{part:"t",port:"right"},to:{part:"p",port:"in"}}]}));
  expect(cli(["layout",path]).out).toContain("Placed 2 parts that had no position.");
  const tidy = JSON.parse(await readFile(dest,"utf8"));
  expect(tidy.parts[1].at[0]).toBeGreaterThan(tidy.parts[0].at[0]);
  const move = cli(["edit",path,"-"],JSON.stringify([{op:"move_part",part:"p",at:[50,460]}]));
  expect(move.code).toBe(0);
  const server = mcp();
  try {
    const reply = await server.request("tools/call",{name:"edit_schematic",
      arguments:{path,operations:[{op:"layout",parts:["Feed pump"]}]},
      _meta:{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}});
    expect(reply.result.content[0].text).toContain("Tidied the layout.");
    const after = JSON.parse(await readFile(dest,"utf8"));
    expect(after.parts[0]).toEqual(tidy.parts[0]);
    expect(after.parts[1].at).not.toEqual([50,460]);
    expect(after.lines).toEqual(tidy.lines);
    expect(cli(["layout",path,"Feed pump"]).code).toBe(0);
  } finally { await server.end(); }
});

it("handles broken JSON, split messages, several requests per chunk and modern discovery", async () => {
  const server = mcp();
  try {
    server.child.stdin.write('broken\n{"jsonrpc":"2.0","id":10,"method":"pi');
    server.child.stdin.write('ng"}\n{"jsonrpc":"2.0","id":11,"method":"unknown"}\n');
    expect((await server.read()).error.code).toBe(-32700);
    expect(await server.read()).toMatchObject({id: 10, result: {}});
    expect(await server.read()).toMatchObject({id: 11, error: {code: -32601}});
    const meta = (version: string) => ({_meta: {"io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {}}});
    expect((await server.request("server/discover", meta("2099-01-01"))).error).toMatchObject({code: -32022, data: {requested: "2099-01-01"}});
    const current = meta("2026-07-28");
    expect((await server.request("server/discover", current)).result).toMatchObject({supportedVersions: expect.arrayContaining(["2026-07-28"]), resultType: "complete"});
    expect((await server.request("tools/list", current)).result.tools).toHaveLength(14);
    expect((await server.request("tools/call", {...current, name: "check_schematic", arguments: {path: "../bad.fluid.json"}})).result.isError).toBe(true);
    expect((await server.request("initialize", {protocolVersion: "2025-03-26", capabilities: {}, clientInfo: {name: "test", version: "1"}})).result.protocolVersion).toBe("2025-03-26");
  } finally { await server.end(); }
});
