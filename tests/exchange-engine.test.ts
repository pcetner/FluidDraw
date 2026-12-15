import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Project, Workspace } from "epanet-js";
import { EpanetEngine } from "epanet-js/engines/v2.2";
import { expect, it } from "vitest";
import skid from "../examples/filter-skid.fluid.json?raw";
import skids from "../examples/water-system-with-skid.fluid.json?raw";
import { exportDrawing } from "../src/core/export";
import { load } from "./access-fixtures";

const supply = JSON.stringify({format:"fluiddraw",version:1,parts:[],lines:[
  {id:"pipe",fluid:"water",from:{point:[0,0],use:"supply"},to:{point:[80,0],use:"drain"}}]});

it.each([["filter skid", skid], ["water system with two skids", skids], ["marked supply and drain", supply]])("solves the exported %s with EPANET 2.2 in both unit systems", async (_name, source) => {
  const file = load(source), workspace = new Workspace();
  const engine = createRequire(import.meta.url).resolve("epanet-js/engines/v2.2");
  const wasmBinary = readFileSync(join(dirname(engine), "EpanetEngine.wasm"));
  await workspace.loadModuleVersion(() => EpanetEngine({wasmBinary}));
  expect(workspace.version).toBe(20200);
  for (const units of ["US", "metric"] as const) {
    const project = new Project(workspace);
    workspace.writeFile("skid.inp", exportDrawing(file, "epanet", {units}).text);
    project.open("skid.inp", "report.rpt", "skid.bin");
    try { project.solveH(); } finally { project.close(); }
    expect(workspace.readFile("report.rpt")).toContain("Analysis ended");
  }
});

