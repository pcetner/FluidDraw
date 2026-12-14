import type { Fill, Rect, Shape, Vec } from "../core/model";
import { distance, rectOf } from "../core/geometry";
import { outline } from "../core/shapes";
import { readShapes } from "../core/read-shapes";
import { transformShape } from "./symbol-geometry-actions";
import { apply, ellipseSteps, identity, numbers, PictureLimit, readPath, transforms } from "./svg-path-actions";
import type { Matrix } from "./svg-path-actions";

const NS = "http://www.w3.org/2000/svg";
const geometryAttributes = new Set("x y x1 x2 y1 y2 cx cy r rx ry width height points d transform viewBox xmlns id".split(" "));
const paintAttributes = new Set(["fill","stroke-dasharray","display","visibility"]);
export const PICTURE_BYTES = 256 * 1024;
export interface Picture { shapes: Shape[]; notes: string[] }

/** Read geometry only. No source element, attribute or string becomes page markup. */
export function importPicture(source: string, body: Rect, parser: Pick<DOMParser,"parseFromString"> = new DOMParser()): Picture {
  if (source.length > PICTURE_BYTES || new TextEncoder().encode(source).length > PICTURE_BYTES) throw new Error("Choose a picture of 256 kilobytes or less.");
  if (/<!\s*(?:doctype|entity)\b|<\?xml-stylesheet\b/i.test(source)) throw new Error("Remove document declarations and linked style sheets from the picture.");
  const xml = parser.parseFromString(source,"image/svg+xml"), root = xml.documentElement;
  if (root.localName !== "svg" || root.namespaceURI !== NS || xml.getElementsByTagName("parsererror").length)
    throw new Error("Choose a valid Scalable Vector Graphics (SVG) file.");
  if (xml.getElementsByTagName("*").length > 1024) throw new PictureLimit("The picture has more than 1,024 elements.");
  const shapes: Shape[] = [], omitted = new Map<string,number>();
  let pointCount = 0;
  const omit = (what: string) => { omitted.set(what,(omitted.get(what) ?? 0)+1); };
  const visit = (el: Element, parent: Matrix, inherited: Fill, depth: number, inheritedDash: boolean) => {
    if (depth > 32) throw new PictureLimit("The picture has more than 32 levels of groups.");
    const tag = el.localName;
    if (el.namespaceURI !== NS || !["svg","g","line","rect","circle","ellipse","polygon","polyline","path"].includes(tag) || tag === "svg" && depth > 0) {
      omit(tag); return;
    }
    const attr = (key: string) => el.getAttribute(key);
    const num = (key: string, fallback?: number): number => {
      const s = attr(key);
      if (s === null && fallback !== undefined) return fallback;
      const values = numbers((s ?? "").replace(/px$/,""));
      if (values.length !== 1) throw new Error("A shape has an invalid measurement.");
      return values[0]!;
    };
    let matrix: Matrix;
    try { matrix = transforms(attr("transform") ?? "",parent); }
    catch { omit(tag + " with an invalid transform"); return; }
    const style = new Map<string,string>();
    for (const declaration of (attr("style") ?? "").split(";")) {
      if (!declaration.trim()) continue;
      const colon = declaration.indexOf(":"), key = declaration.slice(0,colon).trim().toLowerCase();
      if (colon > 0 && paintAttributes.has(key)) style.set(key,declaration.slice(colon+1).trim());
      else omit("unsupported style settings");
    }
    const paintValue = (name: string) => style.get(name) ?? attr(name);
    if (paintValue("display") === "none" || paintValue("visibility") === "hidden") { omit("hidden elements"); return; }
    const paint = paintValue("fill")?.trim().toLowerCase();
    let fill: Fill = inherited;
    if (paint && paint !== "inherit") {
      if (paint === "none" || paint === "transparent" || /url\s*\(/.test(paint)) fill = "none";
      else if (["white","#fff","#ffffff"].includes(paint)) fill = "panel";
      else {
        fill = "ink";
        if (!["black","#000","#000000","currentcolor"].includes(paint)) omit("original fill colors");
      }
    }
    const dashText = paintValue("stroke-dasharray");
    const dash = dashText === null ? inheritedDash : dashText !== "none";
    for (const name of el.getAttributeNames()) {
      const value = attr(name) ?? "";
      if (name === "href" || name.endsWith(":href") || /url\s*\(/i.test(value)) {
        omit("external or linked references");
      } else if (name !== "style" && !geometryAttributes.has(name) && !paintAttributes.has(name) && !name.startsWith("xmlns:")) omit(name);
    }
    if (tag === "g" || tag === "svg") {
      for (const child of el.children) visit(child,matrix,fill,depth+1,dash);
      return;
    }
    const map = (p: Vec): Vec => apply(matrix,p);
    let made: Shape[];
    try {
      if (tag === "line") made = [{ kind: "polyline", points: [map([num("x1",0),num("y1",0)]),map([num("x2",0),num("y2",0)])] }];
      else if (tag === "path") made = readPath(attr("d") ?? "",matrix,fill);
      else if (tag === "circle" || tag === "ellipse") {
        const cx = num("cx",0), cy = num("cy",0);
        const rx = num(tag === "circle" ? "r" : "rx"), ry = tag === "circle" ? rx : num("ry");
        if (rx <= 0 || ry <= 0) throw new Error("A radius must be positive.");
        const curve = (t: number): Vec => map([cx+rx*Math.cos(t),cy+ry*Math.sin(t)]);
        const centre = map([cx,cy]), r = distance(centre,curve(0));
        const [a,b,c,d] = matrix;
        made = tag === "circle" && Math.abs(a*c+b*d) < 1e-9 && Math.abs(a*a+b*b-c*c-d*d) < 1e-9
          ? [{ kind: "circle", centre, radius: r, fill }]
          : [{ kind: "path", start: curve(0), steps: ellipseSteps(curve,0,2*Math.PI,8), closed: true, fill }];
      } else {
        let points: Vec[] = [];
        if (tag === "rect") {
          const x = num("x",0), y = num("y",0), w = num("width"), h = num("height");
          if (w <= 0 || h <= 0) throw new Error("The rectangle has no area.");
          points = [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
          if (attr("rx") || attr("ry")) omit("rounded rectangle corners");
        } else {
          const coords = numbers(attr("points") ?? "");
          if (coords.length > 512) throw new PictureLimit("One outline has more than 256 points.");
          if (coords.length % 2 || coords.length < (tag === "polygon" ? 6 : 4)) throw new Error("The points are incomplete.");
          for (let i=0; i<coords.length; i+=2) points.push([coords[i]!,coords[i+1]!]);
        }
        points = points.map(map);
        made = [tag === "polyline" ? { kind: "polyline", points } : { kind: "polygon", points, fill }];
      }
      if (!made.length || made.some(s => outline(s).some(p => p.some(n => !Number.isFinite(n) || Math.abs(n) > 1e12))))
        throw new Error("The shape has invalid coordinates.");
    } catch (error) {
      if (error instanceof PictureLimit) throw error;
      omit(tag + " with invalid geometry"); return;
    }
    for (const shape of made) {
      pointCount += "points" in shape ? shape.points.length : shape.kind === "path" ? shape.steps.length+1 : 1;
      if (pointCount > 4096 || shapes.length >= 256) throw new PictureLimit("Use a picture with at most 256 shapes and 4,096 points.");
      shapes.push(dash ? { ...shape, dash } : shape);
    }
    for (const child of el.children) omit(child.localName);
  };
  visit(root,identity,"ink",0,false);
  const notes = [...omitted].map(([what,n]) => `Left out ${what} (${n}).`);
  if (!shapes.length) throw new Error(["The picture has no usable shapes.",...notes].join(" "));
  const b = rectOf(shapes.flatMap(outline)), w = b.x1-b.x0, h = b.y1-b.y0;
  const factor = w || h ? Math.min(w ? (body.x1-body.x0)/w : Infinity,h ? (body.y1-body.y0)/h : Infinity) : 1;
  const fit = (p: Vec): Vec => [(p[0]-(b.x0+b.x1)/2)*factor+(body.x0+body.x1)/2,(p[1]-(b.y0+b.y1)/2)*factor+(body.y0+body.y1)/2];
  const fitted = shapes.map(s => transformShape(s,fit,factor));
  readShapes(fitted,body,new Set(),"the imported picture");
  return { shapes: fitted, notes };
}
