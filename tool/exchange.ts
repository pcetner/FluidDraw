import { exportDrawing, type Format } from "../src/core/export";
import type { Schematic } from "../src/core/file";
import { choice, optional, string } from "../src/core/schema";
import type { UnitSystem } from "../src/core/units";
import { Files, save, Usage } from "./files";

export const exchangeOptions = {format: optional(choice(["dexpi", "proteus", "epanet"])),
  system: optional(string), units: optional(choice(["metric", "US"]))};

export async function exchange(files: Files, file: Schematic, format: Format,
  options: {out?: string; state?: string; units?: UnitSystem; system?: string}) {
  let result;
  try { result = exportDrawing(file, format, options); }
  catch (error) { throw new Usage((error as Error).message); }
  let data: {out?: string; text?: string; notes: string[]};
  if (options.out === undefined) data = result;
  else {
    const out = await files.path(options.out, format === "epanet" ? ".inp" : ".xml");
    await save(out, result.text);
    data = {out, notes: result.notes};
  }
  return {text: JSON.stringify(data), data};
}

