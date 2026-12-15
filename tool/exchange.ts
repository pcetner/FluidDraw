import { exportDrawing, type Format } from "../src/core/export";
import { pdfExport, type Paper } from "../src/core/export/pdf";
import type { Schematic } from "../src/core/file";
import { array, choice, optional, string } from "../src/core/schema";
import type { UnitSystem } from "../src/core/units";
import { Files, save, Usage } from "./files";

export const exchangeOptions = {format: optional(choice(["dexpi", "proteus", "epanet", "pdf"])),
  states: optional(array(string)), paper: optional(choice(["letter", "tabloid"])),
  system: optional(string), units: optional(choice(["metric", "US"]))};

export async function exchange(files: Files, file: Schematic, format: Format | "pdf",
  options: {out?: string; state?: string; states?: string[]; paper?:Paper; flow?:"show"|"hide"; sections?:"open"|"saved"; units?: UnitSystem; system?: string}) {
  if (format === "pdf") {
    if (options.states !== undefined && options.state !== undefined) throw new Usage("Choose either state or states.");
    let result;
    try {
      result = pdfExport(file, {date:new Date(), paper:options.paper, units:options.units,
        states:options.states ?? (options.state === undefined ? undefined : [options.state]), flow:options.flow === "show", sections:options.sections});
    } catch (error) { throw new Usage((error as Error).message); }
    const out = options.out === undefined ? undefined : await files.path(options.out, ".pdf");
    if (out) await save(out, result.bytes);
    const data = {notes:result.notes,...(out ? {out} : {base64:Buffer.from(result.bytes).toString("base64")})};
    return {text:JSON.stringify(data),data};
  }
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

