import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { newSchematic, read, write } from "../src/core/file";
import { exportPdf, pdfExport } from "../src/core/export/pdf";
import { PdfDocument } from "../src/core/export/pdf-document";
import { svgGraphic } from "../src/core/export/pdf-svg";
import { geometry } from "../src/core/export/pdf-path";
import { newNote } from "../src/core/notes";
import { partTypes, styles } from "../src/core/parts";
import { defaultTank } from "../src/core/part-geometry";
import { tankLooks } from "../src/core/tank-looks";
import type { Part, TankGeometry } from "../src/core/model";
import { saveRevision } from "../src/core/revision";
import { drainMode } from "./access-fixtures";

const date=new Date("2024-02-29T12:02:03Z");
const ascii=(bytes:Uint8Array)=>new TextDecoder().decode(bytes);
const reader=spawnSync("python",["-c","import pymupdf"]).status===0;
function extract(bytes:Uint8Array): {title:string; date:string; pages:string[]} {
  const proc=spawnSync("python",["tests/pdf_reader.py","-"],{input:bytes,maxBuffer:8*1024*1024});
  expect(proc.status,proc.stderr.toString()).toBe(0);
  return JSON.parse(proc.stdout.toString());
}

it.each([["letter",792,612],["tabloid",1224,792]] as const)("writes exact byte offsets, lengths and landscape %s pages",(paper,w,h)=>{
  const bytes=exportPdf(drainMode,{date,paper}), s=ascii(bytes);
  expect(bytes).toEqual(exportPdf(drainMode,{date,paper}));
  const offset=Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1]);
  const rows=s.slice(offset).split("\n");
  expect(rows[0]).toBe("xref");
  const count=Number(rows[1]!.split(" ")[1]);
  expect(rows[2]).toBe("0000000000 65535 f ");
  for (let id=1; id<count; id++) {
    const row=rows[id+2]!;
    expect(row).toMatch(/^\d{10} 00000 n $/);
    expect(s.slice(Number(row.slice(0,10)))).toMatch(new RegExp("^"+id+" 0 obj\\n"));
  }
  for (const m of s.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
    expect(s.slice(m.index+m[0].length+Number(m[1]))).toMatch(/^\nendstream/);
  }
  expect(s).toContain("/Count 3");
  expect(s).toContain("/MediaBox [0 0 "+w+" "+h+"]");
  expect(s.match(/\/Type \/Page /g)).toHaveLength(3);
  expect(s).toContain("/CreationDate (D:20240229120203Z)");
  expect(s).not.toContain("/Subtype /Image");
});

it("converts every symbol position, style and tank look",()=>{
  for (const style of styles) {
    const parts:Part[]=[], set:Record<string,string>={};
    function add(type:string,tank?:TankGeometry) {
      const i=parts.length,id="p"+i;
      parts.push({id,type,tank,angle:i%2 ? 90 : 0,at:[(i%8)*150,Math.floor(i/8)*140]});
      return id;
    }
    for (const t of partTypes) {
      if (!t.positions?.length) add(t.type);
      for (const pos of t.positions ?? []) set[add(t.type)]=pos.id;
    }
    for (const shape of Object.keys(tankLooks) as TankGeometry["shape"][]) add("tank",{...defaultTank,shape,doubleWall:true});
    const file=newSchematic();
    const bytes=exportPdf({...file,doc:{...file.doc,parts},style:style.id,states:[{...file.states[0]!,set}]},{date});
    expect(ascii(bytes)).toContain("/BaseFont /Helvetica-Bold");
    if (reader) expect(extract(bytes).pages.at(-1)).toContain("State: Default State");
  }
},20000);

it("rejects unknown SVG graphics and attributes and converts clipped, transformed cubic curves",()=>{
  const pdf=new PdfDocument();
  for (const xml of ['<image/>','<rect filter="blur"/>','<text direction="rtl"/>','<path d="M0 0 Q2 2 3 3"/>',
    '<g transform="skewX(20)"/>','<g><text></g>']) expect(()=>svgGraphic(xml,pdf)).toThrow();
  const g=svgGraphic('<svg><defs><clipPath id="c"><rect x="0" y="0" width="40" height="40"/></clipPath></defs>'+
    '<g transform="translate(10 20) rotate(90)" clip-path="url(#c)"><path d="M0 0 C2 2 4 4 6 6 A9 6 30 1 0 12 12 Z" opacity="0.4"/></g></svg>',pdf);
  expect(g.ops).toMatch(/W n[\s\S]+ gs[\s\S]+ c\n[\s\S]+h\nf/);
  const quarter=geometry("path",{d:"M1 0A1 1 0 0 1 0 1"}).ops.join("\n");
  expect(quarter).toContain("1 0.5522847498 0.5522847498 1 0 1 c");
});

it("handles an empty drawing, duplicate selections, invalid states and an empty selection",()=>{
  expect(ascii(exportPdf(newSchematic(),{date}))).toContain("/Count 2");
  expect(ascii(exportPdf(drainMode,{date,states:["s2","Drain mode"]}))).toContain("/Count 2");
  expect(()=>exportPdf(drainMode,{date,states:["missing"]})).toThrow(/no state/);
  expect(()=>exportPdf(drainMode,{date,states:[]})).toThrow(/at least one/);
});

it.skipIf(!reader)("composites overlapping shapes before applying group opacity and honors the clip",()=>{
  const pdf=new PdfDocument();
  const drawing=svgGraphic('<g transform="translate(10 10)"><defs><clipPath id="edge">'+
    '<rect x="0" y="0" width="32" height="20"/></clipPath></defs><g opacity="0.5" clip-path="url(#edge)">'+
    '<rect x="0" y="0" width="20" height="20" fill="#f00"/><rect x="10" y="0" width="30" height="20" fill="#f00"/></g></g>',pdf);
  const bytes=pdf.finish([drawing.ops],100,100,"Opacity",date);
  const sample=spawnSync("python",["-c",[
    "import pymupdf,sys",
    "page=pymupdf.open(stream=sys.stdin.buffer.read())[0]",
    "pix=page.get_pixmap()",
    "a,b,c=[pix.pixel(x,15) for x in (15,25,46)]",
    "assert a==b and a[0]==255 and 125<=a[1]<=130 and c==(255,255,255), (a,b,c)",
  ].join("\n")],{input:bytes});
  expect(sample.status,sample.stderr.toString()).toBe(0);
});

it.skipIf(!reader)("fits thick strokes and note text that extend past the SVG viewport",()=>{
  const file=newSchematic();
  const note={...newNote("text",[-300,-900],"n",false),text:"WWWWWW",textSize:60,width:500,height:84,weight:900};
  const ellipse={...newNote("ellipse",[100,50],"e"),width:180,height:40,dashed:true,fill:"#deac4f"};
  const line={...newNote("line",[160,20],"l"),width:-360,height:-80,dashed:true};
  const pdf=exportPdf({...file,doc:{...file.doc,notes:[note,ellipse,line]}},{date});
  expect(extract(pdf).pages[1]).toContain(note.text);
});

it.skipIf(!reader)("extracts engineering text, long names and a matching saved revision on every sheet",()=>{
  const title="Station Ω ≤ ≥ → Δ − ³ ° € – "+ "Supply ".repeat(16).trim();
  const state="Drain "+"W".repeat(178);
  const named={...drainMode,title,states:[drainMode.states[0]!,{...drainMode.states[1]!,name:state}],
    doc:{...drainMode.doc,parts:drainMode.doc.parts.map((p,i)=>i ? p : {...p,name:"Pump Ω → tank"})}};
  const saved=saveRevision(named,{date,label:"A",author:"Sam",changes:["Rerouted the drain."]});
  const disk=read(write(saved));
  expect(disk.ok).toBe(true);
  if (!disk.ok) throw new Error(disk.problems.join(" "));
  const {bytes,notes}=pdfExport(disk.file,{date,flow:true});
  expect(notes).toEqual([]);
  const parsed=extract(bytes);
  expect(parsed.title).toBe(title);
  expect(parsed.date).toBe("D:20240229120203Z");
  expect(parsed.pages[0]).toContain("Rerouted the drain.");
  for (const [i,s] of parsed.pages.entries()) {
    expect(s).toContain(title);
    expect(s).toContain("Revision A  ·  2024-02-29  ·  Sam");
    expect(s).toContain("Sheet "+(i+1)+" of 3");
  }
  expect(parsed.pages[2]).toContain("State: "+state);
  expect(parsed.pages[1]!.split("Pump Ω → tank")).toHaveLength(2);
  const changed=pdfExport({...saved,title:"Station 🧪🧪"},{date});
  expect(changed.notes.filter(s=>s.includes("U+1F9EA"))).toHaveLength(1);
  expect(extract(changed.bytes).pages[0]).toContain("Not a saved revision");
});

it("fits 300 parts, reports small print and paginates revision changes",()=>{
  const file=newSchematic("Pump bank");
  const parts:Part[]=Array.from({length:300},(_,i)=>({id:"p"+(i+1),name:"Pump "+(i+1),type:"pump",
    at:[i%30*160,Math.floor(i/30)*120],angle:0}));
  const saved=saveRevision({...file,lastId:{...file.lastId,part:300},doc:{...file.doc,parts}},
    {date,changes:Array.from({length:64},(_,i)=>"Change "+(i+1)+".")});
  const {bytes,notes}=pdfExport(saved,{date});
  expect(notes.join(" ")).toContain("Choose Tabloid");
  const count=Number(/\/Count (\d+)/.exec(ascii(bytes))![1]);
  expect(count).toBeGreaterThan(3);
  if (reader) {
    const pages=extract(bytes).pages;
    expect(pages).toHaveLength(count);
    expect(pages[count-2]).toContain("Change 64.");
    expect(pages[count-1]).toContain("Pump 300");
    expect(pages[0]).toContain("Sheet 1 of "+count);
  }
},20000);

it("prints the last level of each tank and names the change",()=>{
  const parts=(Object.keys(tankLooks) as TankGeometry["shape"][]).map((shape,i):Part=>
    ({id:"t"+i,type:"tank",name:"Tank "+i,tank:{...defaultTank,shape,doubleWall:i%2===0},angle:i%2 ? 90 : 0,at:[i*200,0]}));
  const base={...newSchematic("Levels"),doc:{parts,lines:[],junctions:[]}};
  const levels={t0:{from:90,to:10,seconds:10},t1:0,...Object.fromEntries(parts.slice(2).map(p=>[p.id,35]))};
  const file={...base,states:[...base.states,{id:"drain",name:"Drain",set:{},levels}]};
  const bytes=exportPdf(file,{date});
  expect(ascii(bytes)).toContain("/ca 0.32");
  if (reader) expect(extract(bytes).pages.at(-1)).toContain("Tank 0 90% to 10% in 10 seconds");
});
