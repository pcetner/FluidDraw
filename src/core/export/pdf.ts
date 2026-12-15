import { childState, isUse } from "../child";
import type { Schematic } from "../file";
import { write } from "../file";
import { flowOf } from "../flow";
import { equalData } from "../json";
import { childLink } from "../model";
import { fluidColor, partNames } from "../names";
import { findPosition, findStyle, partType } from "../parts";
import { stateRef } from "../references";
import { revisionCopy, revisionDamaged, revisions, withoutHistory } from "../revision";
import { compareFlowRates, compareStates, positionOf } from "../states";
import { palette, renderSvg, symbolElements } from "../svg";
import type { DisplayChoice } from "../units";
import { PdfDocument } from "./pdf-document";
import { SheetLayout, column, tableRow, type Row, type Section } from "./pdf-layout";
import { fitGraphic, svgGraphic, type Graphic } from "./pdf-svg";

export type Paper = "letter" | "tabloid";
export interface PdfOptions {
  date:Date;
  paper?:Paper;
  states?:readonly string[];
  flow?:boolean;
  units?:DisplayChoice;
  /** "open" draws the parts of collapsed sections. Without it, each section is as the drawing has it. */
  sections?:"open"|"saved";
}

/** The date on the calendar of the person who makes the file. */
const day=(d:Date) => [d.getFullYear(),d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,"0")).join("-");

function matchingRevision(file:Schematic) {
  const history=revisions(file).reverse();
  if (!history.length) return;
  const now=JSON.parse(write(withoutHistory(file)));
  return history.find(r=>!revisionDamaged(file,r) && equalData(now,JSON.parse(write(revisionCopy(file,r.label)))));
}

function differences(file:Schematic,from:string,to:string,prefix=""): string[] {
  if (from===to) return [];
  const names=partNames(file.doc,file);
  const changes=compareStates(file.states,from,to,file.doc.parts,file.doc).map(c=>{
    const p=file.doc.parts.find(p=>p.id===c.part)!;
    return prefix+names.get(c.part)+" "+(findPosition(p.type,c.to,file.doc)?.name ?? c.to).toLowerCase();
  });
  for (const rate of compareFlowRates(file.states,from,to)) changes.push(prefix+"Pipe "+rate.line+" "+rate.to);
  for (const use of file.doc.parts.filter(isUse)) {
    const a=childState(use,from), b=childState(use,to), copy=use[childLink].copy;
    if (a===b) continue;
    changes.push(prefix+use.name+" / "+stateRef(copy,b).name,...differences(copy,a,b,prefix+use.name+" / "));
  }
  return changes;
}

function legend(file:Schematic,layout:SheetLayout): Section[] {
  const color=palette("light"), fluids=new Map<string,{name:string; color:string}>();
  const types=new Map<string,{name:string; count:number; symbol:Graphic}>();
  function visit(local:Schematic) {
    const used=new Set(local.doc.lines.map(l=>l.fluid));
    for (const fluid of local.fluids.filter(f=>used.has(f.id))) {
      const ink=fluidColor(fluid,color("water"),color("air"),color) ?? color("ink");
      fluids.set(JSON.stringify([fluid.name,ink]),{name:fluid.name,color:ink});
    }
    for (const p of local.doc.parts) {
      const type=partType(p,local.doc), key=JSON.stringify([type.type,type.name,local.style]);
      const found=types.get(key);
      if (found) found.count++;
      else {
        const pos=positionOf(local.states,local.states[0]!.id,p,local.doc)?.position;
        const shapes=symbolElements(local,{...p,angle:0},pos,color);
        const b=type.bounds, weight=Math.max(1.8,(b.x1-b.x0)*.65/38,(b.y1-b.y0)*.65/24);
        const symbol=svgGraphic('<g stroke="'+color("ink")+'" stroke-width="'+weight+'" stroke-linecap="round" stroke-linejoin="round">'+shapes.join("").replaceAll(color("paper"),"#ffffff")+"</g>",layout.pdf);
        types.set(key,{name:type.name,count:1,symbol});
      }
      if (isUse(p) && p[childLink].display==="in-place") visit(p[childLink].copy);
    }
  }
  visit(file);
  return [{name:"Fluid lines",rows:[...fluids.values()].map(f=>tableRow(layout,f.name,{color:f.color}))},
    {name:"Part types and counts",rows:[...types.values()].map(t=>tableRow(layout,t.name,{symbol:t.symbol,count:t.count}))}];
}

/** Make one drawing set and report any replacements or small print. All dates come from the caller. */
export function pdfExport(file:Schematic,options:PdfOptions) {
  const paper=options.paper ?? "letter", tabloid=paper==="tabloid";
  if (!tabloid && paper!=="letter") throw new Error("Choose Letter or Tabloid paper.");
  const pdf=new PdfDocument(), w=tabloid ? 1224 : 792, h=tabloid ? 792 : 612;
  const layout=new SheetLayout(pdf,w,h), date=day(options.date);
  const selected=options.states && new Set(options.states.map(s=>stateRef(file,s).id));
  const states=file.states.filter(s=>!selected || selected.has(s.id));
  if (!states.length) throw new Error("Choose at least one drawing state.");
  const saved=matchingRevision(file), revision=saved ? ["Revision "+saved.label,day(new Date(saved.date)),saved.author].filter(Boolean).join("  ·  ") : "Not a saved revision";
  const style=findStyle(file.style)!.name, overflow:Row[]=[];
  const first=file.states[0]!.name;
  function rows(text:string) {
    return layout.wrap(text,layout.colWidth-10,10).map(line=>tableRow(layout,line));
  }
  const drawings=states.map(state=>{
    const svg=renderSvg(file,state.id,"light",options.units,undefined,options.flow ? flowOf(file,state.id) : undefined,options.sections);
    const graphic=svgGraphic(svg,pdf);
    const changes=differences(file,file.states[0]!.id,state.id);
    const summary=changes.length ? "Changes from "+first+": "+changes.join(", ")+".": "";
    let note=summary;
    if (pdf.text(summary).width*8>w-100) {
      overflow.push(...rows(state.name),...changes.flatMap(rows));
      note="See the cover for the changes from "+first+".";
    }
    // A CSS pixel at the SVG's natural size is 72/96 of a PDF point.
    const placed=fitGraphic(graphic,38,38,w-76,h-152,Math.min(72/96,24/(graphic.maxText || 1)));
    if (!tabloid && placed.scale*graphic.minText<5)
      pdf.notes.add('Some text on the "'+state.name+'" sheet is smaller than 5 points. Choose Tabloid for a larger drawing area.');
    return placed.ops+(note ? "\n"+layout.label(note,40,h-94,w-80,8) : "");
  });
  const [fluids,parts]=legend(file,layout).map(section=>[section]);
  const left=column(layout,[
    {name:"Drawing sheets",rows:states.map((s,i)=>tableRow(layout,s.name,{sheet:i+1}))},
    ...fluids!,
    {name:"Revision changes",rows:saved?.changes.flatMap(rows) ?? []},
    {name:"Changes from "+first,rows:overflow},
  ],42);
  const right=column(layout,parts!,w/2+12);
  const covers=Math.max(left.length,right.length), total=covers+states.length;
  const pages=Array.from({length:covers},(_,i)=>[
    layout.label(i ? "Drawing index (continued)" : "Drawing index",42,53,w-84,12,true),
    layout.label(file.title,42,82,w-84,24,true),
    layout.label(date+"   ·   "+revision,42,105,w-84,10),
    ...(left[i] ?? []).map(draw=>draw(covers)),...(right[i] ?? []).map(draw=>draw(covers)),
    layout.frame(file.title,"Cover sheet",revision,date,style,i+1,total),
  ].join("\n"));
  for (const [i,content] of drawings.entries()) pages.push(content+"\n"+layout.frame(file.title,"State: "+states[i]!.name,revision,date,style,covers+i+1,total));
  return {bytes:pdf.finish(pages,w,h,file.title,options.date),notes:[...pdf.notes]};
}

export function exportPdf(file:Schematic,options:PdfOptions): Uint8Array<ArrayBuffer> {
  return pdfExport(file,options).bytes;
}
