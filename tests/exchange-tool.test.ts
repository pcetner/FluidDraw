import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import { expect, it, onTestFinished } from "vitest";
import source from "../examples/filter-skid.fluid.json?raw";
import { exportDrawing } from "../src/core/export";
import { exportPdf } from "../src/core/export/pdf";
import { load } from "./access-fixtures";

it("returns the page's export list from both command-line and MCP processes", async () => {
  const root = await mkdtemp(join(tmpdir(), "fluiddraw-exchange-test-"));
  onTestFinished(() => rm(root, {recursive: true, force: true}));
  const bundle = join(root, "fluiddraw.js"), path = "example.fluid.json";
  await build({configFile: resolve("vite.tool.config.ts"), build: {outDir: root}, logLevel: "error"});
  await writeFile(join(root, path), source);
  const file = load(source);
  function run(args: string[], input?: string) {
    const p = spawnSync(process.execPath, [bundle, ...args, "--root", root], {input, encoding: "utf8", timeout: 10000});
    expect(p.status, p.stderr || p.error?.message).toBe(0);
    return JSON.parse(p.stdout);
  }
  for (const format of ["dexpi", "proteus", "epanet"] as const) {
    const state = "Shutdown", out = format === "epanet" ? "skid.inp" : format + ".xml";
    const expected = exportDrawing(file, format, {state});
    const report = run(["export", path, "--format", format, "--state", state, "--out", out]);
    expect(report.notes).toEqual(expected.notes);
    expect((await readFile(report.out, "utf8")).length).toBeGreaterThan(1000);
    const params = {_meta: {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}},
      name: "render_schematic", arguments: {path, format, state}};
    const response = run(["mcp"], JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call", params}) + "\n");
    const data = JSON.parse(response.result.content[0].text);
    expect(data.notes).toEqual(expected.notes);
    expect(data.text).toContain(format === "epanet" ? "CLOSED ; Pump" : "<?xml");
  }
  const pdf = run(["export", path, "--format", "pdf", "--paper", "tabloid", "--states", '["Shutdown"]', "--flow", "show", "--out", "skid.pdf"]);
  const bytes = await readFile(pdf.out, "latin1");
  expect(bytes).toContain("/Count 2");
  expect(bytes).toContain("/MediaBox [0 0 1224 792]");
  const params = {_meta: {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}},
    name:"render_schematic",arguments:{path,format:"pdf",paper:"tabloid",states:["Shutdown"],flow:"show"}};
  const reply = run(["mcp"], JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params})+"\n");
  const report = JSON.parse(reply.result.content[0].text);
  expect(report.notes).toEqual(pdf.notes);
  for (const actual of [bytes,Buffer.from(report.base64,"base64").toString("latin1")]) {
    const stamp = /\/CreationDate \(D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z\)/.exec(actual)!;
    const date = new Date(Date.UTC(+stamp[1]!,+stamp[2]!-1,+stamp[3]!,+stamp[4]!,+stamp[5]!,+stamp[6]!));
    const expected = exportPdf(file,{date,paper:"tabloid",states:["Shutdown"],flow:true});
    expect(actual).toEqual(Buffer.from(expected).toString("latin1"));
  }
}, 20000);


