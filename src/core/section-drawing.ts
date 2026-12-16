import type { Document } from "./model";
import { portName, type SectionLayout } from "./section";
import { wayKey, type PortWays } from "./section-ports";
import { cssToken, resolveColor } from "./drawing-colors";
import { boxTexts } from "./section-text";

interface Mark {
  tag: "rect" | "polygon" | "text";
  attrs: Record<string,string | number>;
  text?: string;
}

export function boxDrawing(doc: Document, info: SectionLayout, size: number, ways: PortWays, pipeColor: (line: string) => string, color = cssToken): Mark[] {
  const {section,box,ports} = info, w = box.width/2, h = box.height/2;
  const outline = doc.notes?.find(n => n.id === section.outline);
  const ink = color("ink"), stroke = outline && outline.stroke !== "ink" ? resolveColor(outline.stroke,color) : ink;
  const out: Mark[] = [{tag:"rect",attrs:{x:-w,y:-h,width:box.width,height:box.height,
    fill:outline ? resolveColor(outline.fill,color) : color("panel"),stroke,"stroke-width":outline?.weight ?? 1.8}}];
  for (const p of ports) {
    const [x,y] = p.at, [dx,dy] = p.direction;
    // The arrow lies on the pipe and touches the box. A port without a known direction has a square.
    const way = ways.get(wayKey(section.id,p.name)), base = way === "in" ? 9 : 0, tip = 9-base;
    const point = (along: number,across: number) => (x+along*dx+across*dy)+","+(y+along*dy+across*dx);
    const points = way ? [point(base,-4.5),point(tip,0),point(base,4.5)] : [point(-3,-3),point(3,-3),point(3,3),point(-3,3)];
    out.push({tag:"polygon",attrs:{points:points.join(" "),fill:pipeColor(p.name),stroke:color("paper"),"stroke-width":0.8}});
  }
  for (const {rows,font,anchor,strong} of boxTexts(section.name,size,box.width,box.height,ports.map(p => ({...p,text:portName(section,p.name) ?? ""}))))
    for (const {text,at:[x,y]} of rows) out.push({tag:"text",attrs:{x,y,dy:"0.34em","font-size":font,"font-weight":strong ? 600 : 400,"text-anchor":anchor,
      fill:strong ? ink : color("ink-2"),stroke:"none"},text});
  return out;
}

export function openOutline(info: SectionLayout,color = cssToken): Mark[] {
  const r = info.footprint;
  return [{tag:"rect",attrs:{x:r.x0,y:r.y0,width:r.x1-r.x0,height:r.y1-r.y0,fill:"none",stroke:color("ink-2"),
    "stroke-width":1,"stroke-dasharray":"5 4"}},{tag:"text",attrs:{x:r.x0+5,y:r.y0-4,"font-size":12,fill:color("ink-2"),stroke:"none"},text:info.section.name}];
}
