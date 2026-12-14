/// <reference types="node" />
import { spawnSync } from "node:child_process";
import { expect, it, vi } from "vitest";
import type { Rect } from "../src/core/model";
import { readShapes } from "../src/core/read-shapes";
import { outline } from "../src/core/shapes";
import { rectOf } from "../src/core/geometry";
import { importPicture, PICTURE_BYTES } from "../src/editor/svg-import-actions";
import { apply, identity, readPath, transforms } from "../src/editor/svg-path-actions";

const body: Rect = {x0:-30,y0:-20,x1:30,y1:20}, ns = "http://www.w3.org/2000/svg";
type Fixture = {tag:string; attrs:Record<string,string>; children:Fixture[]};
const node = (tag:string,attrs:Record<string,string>={},...children:Fixture[]):Fixture => ({tag,attrs,children});
const xml = (n:Fixture):string => "<"+n.tag+Object.entries(n.attrs).map(([k,v])=>" "+k+'="'+v+'"').join("")+">"+n.children.map(xml).join("")+"</"+n.tag+">";

// Use the platform XML reader in Node, as the standalone export tests do.
// Only plain element names and attributes cross the process boundary.
function platformDocument(source: string): Document {
  const windows = process.platform === "win32";
  const script = windows ? `
    $ErrorActionPreference = 'Stop'
    [Console]::InputEncoding = [Text.Encoding]::UTF8
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    $settings = New-Object System.Xml.XmlReaderSettings
    $settings.DtdProcessing = 'Prohibit'
    $reader = [Xml.XmlReader]::Create([IO.StringReader]::new([Console]::In.ReadToEnd()), $settings)
    $xml = New-Object System.Xml.XmlDocument
    $xml.XmlResolver = $null
    $xml.Load($reader)
    function Read-Element($n) {
      $attrs = @{}
      foreach ($a in $n.Attributes) { $attrs[$a.Name] = $a.Value }
      $children = @(foreach ($child in $n.ChildNodes) { if ($child.NodeType -eq 'Element') { Read-Element $child } })
      @{ tag = $n.LocalName; ns = $n.NamespaceURI; attrs = $attrs; children = $children }
    }
    Read-Element $xml.DocumentElement | ConvertTo-Json -Depth 100 -Compress
  ` : `
import sys,json,xml.etree.ElementTree as ET
def element(n):
    ns,_,tag = n.tag.rpartition('}')
    return dict(tag=tag,ns=ns.lstrip('{'),attrs={k.split('}')[-1]:v for k,v in n.attrib.items()},children=[element(c) for c in n])
print(json.dumps(element(ET.fromstring(sys.stdin.buffer.read()))))
  `;
  const parsed = spawnSync(windows ? "powershell.exe" : "python3",windows ? ["-NoProfile","-NonInteractive","-Command",script] : ["-c",script],
    {input:source,encoding:"utf8",timeout:5000,windowsHide:true});
  if (parsed.error) throw parsed.error;
  if (parsed.status !== 0) return {documentElement:{localName:"parsererror"}} as Document;
  type Parsed = Omit<Fixture,"children"> & {ns:string;children:Parsed[]};
  let count = 0;
  function element(n:Parsed):Partial<Element> {
    count++;
    return { localName:n.tag,namespaceURI:n.ns,
      getAttribute:(k:string)=>n.attrs[k] ?? null,getAttributeNames:()=>Object.keys(n.attrs),
      children:n.children.map(element) as unknown as HTMLCollection };
  }
  const documentElement=element(JSON.parse(parsed.stdout) as Parsed);
  return {documentElement,getElementsByTagName:(name:string)=>({length:name==="*"?count:0})} as Document;
}
function picture(...children:Fixture[]) {
  const source = xml(node("svg",{xmlns:ns},...children));
  if (typeof DOMParser !== "undefined") return importPicture(source,body);
  const parser = { parseFromString:vi.fn(platformDocument) };
  const result=importPicture(source,body,parser);
  expect(parser.parseFromString).toHaveBeenCalledWith(source,"image/svg+xml");
  return result;
}

it("fits all supported primitives together, with groups and transforms applied before scaling",() => {
  const {shapes,notes}=picture(node("line",{x2:"10"}),node("g",{transform:"translate(10,0) scale(2)"},
    node("rect",{width:"10",height:"10",fill:"none"}),node("circle",{cx:"5",cy:"5",r:"3"}),
    node("polyline",{points:"0,0 5,10 10,0","stroke-dasharray":"2 2"}),node("polygon",{points:"1 1, 2 2, 3 1"})));
  expect(notes).toEqual([]);
  expect(shapes.map(s=>s.kind)).toEqual(["polyline","polygon","circle","polyline","polygon"]);
  expect(shapes[0]).toMatchObject({points:[[-30,-20],[-10,-20]]});
  expect(shapes[1]).toMatchObject({fill:"none",points:[[-10,-20],[30,-20],[30,20],[-10,20]]});
  expect(shapes[2]).toMatchObject({centre:[10,0],radius:12}); expect(shapes[3]).toHaveProperty("dash",true);
  expect(readShapes(shapes,body,new Set(),"picture")).toBe(shapes);
});
it("keeps ellipses and transformed circles as closed arc paths",() => {
  for (const el of [node("ellipse",{rx:"8",ry:"4"}),node("circle",{r:"4",transform:"scale(2,1)"})]) {
    const s=picture(el).shapes[0]!;
    expect(s).toMatchObject({kind:"path",closed:true});
    if (s.kind!=="path") throw Error("Expected a path.");
    expect(s.steps.every(p=>"radius" in p)).toBe(true);
    const b=rectOf(outline(s)); expect(b.x0).toBeCloseTo(-30); expect(b.y1).toBeCloseTo(15,1);
  }
});
it("reads local fill and dash settings, skips hidden geometry, and drops unsupported styling",() => {
  const {shapes,notes}=picture(node("g",{style:"fill:white;stroke-dasharray:3 3"},
    node("rect",{width:"8",height:"4"}), node("circle",{style:"display:none",r:"90"})),
    node("circle",{r:"2",style:"fill:none;filter:url(#shadow)"}));
  expect(shapes).toHaveLength(2);
  expect(shapes[0]).toMatchObject({kind:"polygon",fill:"panel",dash:true});
  expect(shapes[1]).toMatchObject({kind:"circle",fill:"none"});
  expect(notes.join(" ")).toContain("hidden elements");
  expect(notes.join(" ")).toContain("unsupported style settings");
});
it("reads relative and repeated commands, compact arc flags, curves, subpaths and closure",() => {
  const d="m0 0 5 0h3v2a4 3 20 011 5l-2 -1z M1,1 C2,4 4,5 8,9 s2,2 3,0 q1,-3 4,0 t4,0";
  const shapes=readPath(d,identity,"none"); expect(shapes).toHaveLength(2);
  const s=shapes[0]!, curves=shapes[1]!;
  if (s.kind!=="path" || curves.kind!=="path") throw Error("Expected paths.");
  expect(s).toMatchObject({start:[0,0],closed:true});
  expect(s.steps.slice(0,3)).toEqual([[5,0],[8,0],[8,2]]);
  expect(s.steps.some(p=>"to" in p)).toBe(true);
  expect(curves.steps.length).toBeGreaterThan(16); expect(curves.steps.every(Array.isArray)).toBe(true);
  expect(curves.steps.at(-1)).toEqual([19,9]);
  expect(picture(node("path",{d})).shapes).toHaveLength(2);
});
it("applies rotate about a center, skew, translation, reflection and matrix in list order",() => {
  expect(apply(transforms("translate(10) scale(-2,3)",identity),[1,2])).toEqual([8,6]);
  const turned=apply(transforms("rotate(90,2,1)",identity),[3,1]);
  expect(turned[0]).toBeCloseTo(2); expect(turned[1]).toBeCloseTo(2);
  expect(apply(transforms("matrix(1 0 0 1 2 4) skewX(45)",identity),[1,1])[0]).toBeCloseTo(4);
  expect(apply(transforms("skewY(45)",identity),[1,1])[1]).toBeCloseTo(2);
});
it("ignores scripts, embedded documents, links, style sheets, event handlers and referenced paint",() => {
  const result=picture(node("script"),node("foreignObject",{},node("rect",{width:"50",height:"50"})),
    node("use",{href:"https://example.invalid/symbol.svg"}),node("a",{href:"#other"},node("circle",{r:"3"})),node("style"),
    node("rect",{width:"1",height:"1",onclick:"void 0",style:"opacity:0.9",fill:"url(https://example.invalid/paint)"}));
  expect(result.shapes).toHaveLength(1); expect(result.shapes[0]).toMatchObject({fill:"none"});
  const notes=result.notes.join(" ");
  for (const what of ["script","foreignObject","use","a (1)","style","onclick","references"]) expect(notes).toContain(what);
  expect(JSON.stringify(result.shapes)).not.toMatch(/url|style|href|onclick/);
});
it("rejects declarations, oversized files and XML errors before converting geometry",() => {
  const parseFromString=vi.fn(()=>{throw Error("Unexpected parse");});
  for (const source of ["<!DOCTYPE svg><svg/>","<!ENTITY sample 'value'>","<?xml-stylesheet href='outside.css'?>"])
    expect(()=>importPicture(source,body,{parseFromString})).toThrow(/declarations/);
  expect(()=>importPicture("x".repeat(PICTURE_BYTES+1),body,{parseFromString})).toThrow(/kilobytes/);
  expect(parseFromString).not.toHaveBeenCalled();
  expect(()=>importPicture("<svg>",body,{parseFromString:platformDocument})).toThrow(/valid/);
});
it("bounds element count, outline count, path expansion and nesting",() => {
  const line=node("line",{x2:"2"});
  expect(()=>picture(...Array<Fixture>(1024).fill(line))).toThrow(/elements/);
  expect(()=>picture(...Array<Fixture>(257).fill(line))).toThrow(/256 shapes/);
  expect(()=>picture(node("path",{d:"M0 0"+" l1 1".repeat(257)}))).toThrow(/too many/);
  expect(()=>picture(node("polygon",{points:"2 3 ".repeat(257)}))).toThrow(/256 points/);
  let nested=line;
  for (let i=0; i<34; i++) nested=node("g",{},nested);
  expect(()=>picture(nested)).toThrow(/levels/);
});
it("reports broken numbers and unsupported transforms without losing the valid part of a picture",() => {
  const result=picture(node("path",{d:"M0 0L1e999 3"}),node("circle",{r:"Infinity"}),
    node("rect",{width:"5x",height:"4"}),node("g",{transform:"scale(no)"},node("circle",{r:"5"})),
    node("path",{d:"M0 0A1 2 0 3 0 2 1"}),node("line",{x1:"0",y1:"0",x2:"0",y2:"40"}));
  expect(result.shapes).toEqual([{kind:"polyline",points:[[0,-20],[0,20]]}]);
  expect(result.notes.join(" ")).toMatch(/invalid geometry/); expect(result.notes.join(" ")).toMatch(/invalid transform/);
  expect(()=>picture(node("script"))).toThrow(/no usable shapes/);
});
