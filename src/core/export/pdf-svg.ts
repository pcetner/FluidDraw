import { hexColor } from "../drawing-colors";
import { channels } from "./graphics";
import { num, PdfDocument } from "./pdf-document";
import { Bounds, geometry, identity, multiply, numbers, transform, type Matrix } from "./pdf-path";

interface Node { tag:string; a:Record<string,string>; children:Node[]; text:string }
const styleKeys = ["fill","stroke","stroke-width","stroke-dasharray","stroke-linecap","stroke-linejoin","font-size",
  "font-weight","font-family","text-anchor","paint-order"];
const common = [...styleKeys,"transform","clip-path","opacity","id"];
const tags: Record<string,string[]> = {
  svg:["xmlns","viewBox","width","height"], g:["data-child","data-part-path"], title:[], defs:[], clipPath:["clipPathUnits"],
  path:["d"], polygon:["points"], polyline:["points"], circle:["cx","cy","r"], ellipse:["cx","cy","rx","ry"],
  rect:["x","y","width","height"], line:["x1","y1","x2","y2"], text:["x","y","dy","textLength","lengthAdjust"],
};
const entities: Record<string,string> = {amp:"&",lt:"<",gt:">",apos:"'",quot:'"'};
const unescape = (s:string) => s.replace(/&([^;]*);/g,(_,key:string) => {
  if (!Object.hasOwn(entities,key)) throw new Error("Unknown SVG entity: "+key);
  return entities[key]!;
});

// This grammar accepts only the XML vocabulary written by renderSvg.
function parse(xml:string) {
  const stack:Node[] = [], roots:Node[] = [];
  const tokens = /<\/([\w-]+)>|<([\w-]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
  let end = 0;
  while (end<xml.length) {
    const m=tokens.exec(xml);
    if (!m) throw new Error("Invalid SVG markup at character "+end+".");
    end=tokens.lastIndex;
    const parent=stack.at(-1);
    if (m[1]) {
      if (stack.pop()?.tag!==m[1]) throw new Error("Mismatched SVG end tag: "+m[1]);
    } else if (m[2]) {
      const tag=m[2], allowed=Object.hasOwn(tags,tag) && tags[tag];
      if (!allowed) throw new Error("Unsupported SVG element: "+tag);
      const node:Node={tag,a:Object.create(null),children:[],text:""};
      for (const attr of m[3]!.matchAll(/([\w:-]+)="([^"]*)"/g)) {
        const key=attr[1]!;
        if (!common.includes(key) && !allowed.includes(key)) throw new Error("Unsupported SVG attribute: "+tag+"."+key);
        if (Object.hasOwn(node.a,key)) throw new Error("Duplicate SVG attribute: "+key);
        node.a[key]=unescape(attr[2]!);
      }
      if (parent && !["g","svg","defs","clipPath"].includes(parent.tag)) throw new Error("Unexpected child of SVG "+parent.tag+".");
      (parent?.children ?? roots).push(node);
      if (!m[4]) stack.push(node);
    } else if (parent && ["text","title"].includes(parent.tag)) parent.text+=unescape(m[5]!);
    else if (m[5]?.trim()) throw new Error("Unexpected SVG text.");
  }
  if (stack.length || roots.length!==1) throw new Error("Incomplete SVG document.");
  return roots[0]!;
}

export const rgb = (hex:string) => {
  if (!hexColor.test(hex)) throw new Error("Unsupported SVG color: "+hex);
  return channels(hex).map(c=>num(c/255)).join(" ");
};
const cm = (m:Matrix) => m.map(num).join(" ")+" cm";
const index = (s:string, choices:string[]) => {
  const i=choices.indexOf(s);
  if (i<0) throw new Error("Unsupported SVG value: "+s);
  return i;
};

export function svgGraphic(xml:string, pdf:PdfDocument) {
  const root=parse(xml), clips=new Map<string,Node>();
  let bounds=new Bounds(), ops:string[]=[];
  let minText=Infinity, maxText=0;
  function collect(n:Node) {
    if (n.tag==="clipPath") {
      if (n.a.clipPathUnits && n.a.clipPathUnits!=="userSpaceOnUse") throw new Error("Unsupported SVG clip coordinates.");
      clips.set(n.a.id!,n);
    }
    n.children.forEach(collect);
  }
  collect(root);
  function clip(n:Node) {
    ops.push("q");
    if (n.a.transform) ops.push(cm(transform(n.a.transform)));
    if (n.tag==="clipPath" || n.tag==="g") n.children.forEach(clip);
    else ops.push(...geometry(n.tag,n.a).ops);
    ops.push("Q");
  }
  function visit(n:Node,parent:Record<string,string>,matrix:Matrix,world:Matrix) {
    if (["defs","clipPath","title"].includes(n.tag)) return;
    const a=n.a, s={...parent};
    for (const k of styleKeys) if (a[k]!==undefined) s[k]=a[k];
    ops.push("q");
    if (a.transform) {
      const local=transform(a.transform);
      matrix=multiply(matrix,local);
      world=multiply(world,local);
      ops.push(cm(local));
    }
    if (a["clip-path"]) {
      const id=/^url\(#([^()]+)\)$/.exec(a["clip-path"])?.[1], target=id && clips.get(id);
      if (!target) throw new Error("Unknown SVG clip path: "+a["clip-path"]);
      clip(target);
      ops.push("W n");
    }
    const container=n.tag==="svg" || n.tag==="g";
    if (a.opacity!==undefined) ops.push(pdf.alpha(Number(a.opacity)));
    if (container && a.opacity!==undefined) {
      // Composite overlapping children once at the group's opacity.
      const outerOps=ops, outerBounds=bounds;
      ops=[]; bounds=new Bounds();
      for (const child of n.children) visit(child,s,identity,world);
      if (bounds.x1>=bounds.x0) {
        outerOps.push(pdf.group(ops.join("\n"),[bounds.x0,bounds.y0,bounds.x1,bounds.y1]));
        outerBounds.extend(bounds,matrix);
      }
      ops=outerOps; bounds=outerBounds;
    } else if (container) {
      for (const child of n.children) visit(child,s,matrix,world);
    } else {
      const fill=s.fill!=="none", stroke=s.stroke!=="none", weight=Number(s["stroke-width"]);
      if (fill) ops.push(rgb(s.fill!)+" rg");
      const join=index(s["stroke-linejoin"]!,["miter","round","bevel"]);
      if (stroke) {
        ops.push(rgb(s.stroke!)+" RG",num(weight)+" w",join+" j","4 M",index(s["stroke-linecap"]!,["butt","round","square"])+" J");
        if (s["stroke-dasharray"] && s["stroke-dasharray"]!=="none") ops.push("["+numbers(s["stroke-dasharray"]).map(num).join(" ")+"] 0 d");
      }
      let box:Bounds;
      if (n.tag==="text") {
        if (s["font-family"] && s["font-family"]!=="Arial, Helvetica, sans-serif") throw new Error("Unsupported SVG font family.");
        const size=Number(s["font-size"]), bold=index(s["font-weight"]!,["400","normal","600","700","bold"])>=2;
        const content=n.text.replace(/[ \t\r\n]+/g," ").replace(/^ | $/g,""), run=pdf.text(content,bold);
        const natural=run.width*size;
        if (a.lengthAdjust && a.lengthAdjust!=="spacingAndGlyphs") throw new Error("Unsupported SVG text spacing.");
        const width=a.textLength===undefined ? natural : Number(a.textLength);
        const anchor=index(s["text-anchor"]!,["start","middle","end"])/2;
        const x=Number(a.x)-anchor*width, dy=a.dy ?? "0";
        const y=Number(a.y)+(dy.endsWith("em") ? Number(dy.slice(0,-2))*size : Number(dy));
        box=new Bounds();
        if (content && (fill || stroke)) {
          const actual=size*Math.hypot(world[2],world[3]);
          minText=Math.min(minText,actual); maxText=Math.max(maxText,actual);
          const stretch=natural ? width/natural : 1;
          box.include(x-size*.2*stretch,y-size*1.2); box.include(x+width+size*.2*stretch,y+size*.4);
          const halo=fill && stroke && s["paint-order"]==="stroke";
          if (s["paint-order"] && !["normal","stroke"].includes(s["paint-order"])) throw new Error("Unsupported SVG paint order.");
          if (halo) ops.push(run.actualText());
          ops.push(run.draw(x,y,size,stretch,halo ? 5 : fill && stroke ? 2 : stroke ? 1 : 0));
          // Mode 5 strokes the halo and clips the next fill to the glyphs. The text occurs only once.
          if (halo) ops.push("EMC",[box.x0,box.y0,box.x1-box.x0,box.y1-box.y0].map(num).join(" ")+" re f");
        }
      } else {
        const path=geometry(n.tag,a);
        box=path.bounds;
        ops.push(...path.ops,fill && stroke ? "B" : fill ? "f" : stroke ? "S" : "n");
      }
      if (fill || stroke) bounds.extend(box,matrix,stroke ? weight*(join===0 ? 5 : 1) : 0);
    }
    ops.push("Q");
  }
  visit(root,{fill:"#000",stroke:"none","stroke-width":"1","stroke-linecap":"butt","stroke-linejoin":"miter",
    "font-size":"16","font-weight":"400","text-anchor":"start"},identity,identity);
  return {bounds,ops:ops.join("\n"),minText,maxText};
}

export type Graphic = ReturnType<typeof svgGraphic>;
export function fitGraphic(g:Graphic,x:number,y:number,width:number,height:number,limit:number) {
  const {x0,y0,x1,y1}=g.bounds;
  if (x1<x0) return {scale:1,ops:""};
  const scale=Math.min(limit,width/(x1-x0 || 1),height/(y1-y0 || 1));
  const matrix:Matrix=[scale,0,0,scale,x+(width-scale*(x1-x0))/2-scale*x0,y+(height-scale*(y1-y0))/2-scale*y0];
  return {scale,ops:"q "+cm(matrix)+"\n"+g.ops+"\nQ"};
}
