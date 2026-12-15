import type { Document, DrawingNote, NoteKind, Vec } from "./model";
import { add, rectOf, distance, inRect, grow, nearestOnSegment } from "./geometry";
import { drawingColor, resolveColor } from "./drawing-colors";
import { estimateWidth } from "./labels";

export const noteNames: Record<NoteKind,string> = {text:"Text box", rectangle:"Rectangle", ellipse:"Ellipse", line:"Line"};
function noteId(): string {
  // The page can also run over local HTTP, where randomUUID is unavailable.
  const unique = globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
  return "n-" + unique;
}
export const textPositions = ["top-left","top-middle","top-right","middle-left","middle-middle","middle-right",
  "bottom-left","bottom-middle","bottom-right"] as const;
export function newNote(kind: NoteKind, at: Vec, id = noteId(), positioned = true): DrawingNote {
  return {id, kind, at, width:100, height:kind === "line" ? 0 : 50, fill:"none", stroke:"ink", weight:1.8,
    dashed:false, textSize:14, ...(kind === "text" && positioned && {textPosition:"top-left"}),
    text:kind === "text" ? "Text" : "", layer:kind === "text" ? "front" : "back"};
}
export function validateNote(n: DrawingNote): void {
  if (!Object.hasOwn(noteNames,n.kind) || !["front","back"].includes(n.layer)) throw new Error("Choose a note shape and layer.");
  if (![n.width,n.height].every(v => Number.isFinite(v) && Math.abs(v) <= 1e7)
    || (n.kind === "line" ? !n.width && !n.height : n.width <= 0 || n.height <= 0)) throw new Error("Give the note a valid size.");
  if (![n.weight,n.textSize].every(v => Number.isFinite(v) && v > 0 && v <= 1000)) throw new Error("Use a positive line weight and text size up to 1000.");
  if (!(n.fill === "none" || typeof n.fill === "string" && drawingColor.test(n.fill))
    || !(n.stroke === "ink" || typeof n.stroke === "string" && drawingColor.test(n.stroke))) throw new Error("Choose a valid note color.");
  if (n.noOutline !== undefined && (typeof n.noOutline !== "boolean" || (n.kind === "line" && n.noOutline)))
    throw new Error("Choose a solid or dashed stroke for a line.");
  if (n.textPosition !== undefined && !textPositions.includes(n.textPosition)) throw new Error("Choose one of the nine text positions.");
  if (typeof n.dashed !== "boolean" || typeof n.text !== "string" || n.text.length > 4096) throw new Error("Use plain note text of up to 4096 characters and a solid or dashed line.");
}
export const noteBounds = (n: DrawingNote) => rectOf([n.at,add(n.at,[n.width,n.height])]);
export function noteHandles(n: DrawingNote): Vec[] {
  const end = add(n.at,[n.width,n.height]);
  return n.kind === "line" ? [n.at,end] : [n.at,[end[0],n.at[1]],end,[n.at[0],end[1]]];
}
export function resizeNote(n: DrawingNote, handle: number, to: Vec): DrawingNote {
  const handles = noteHandles(n), fixed = handles[(handle+handles.length/2)%handles.length]!;
  if (n.kind === "line") {
    const [a,b] = handle === 0 ? [to,fixed] : [fixed,to];
    if (!distance(a,b)) return n;
    return {...n, at:a, width:b[0]-a[0], height:b[1]-a[1]};
  }
  const b = rectOf([fixed,to]);
  return {...n, at:[b.x0,b.y0], width:Math.max(1,b.x1-b.x0), height:Math.max(1,b.y1-b.y0)};
}
export function duplicateNote(note: DrawingNote): DrawingNote {
  return {...note,id:noteId(),at:add(note.at,[10,10])};
}
export function replaceNote(doc: Document, note: DrawingNote): Document {
  validateNote(note);
  return {...doc, notes:doc.notes?.map(n => n.id === note.id ? note : n) ?? []};
}
export function orderNote(doc: Document, n: DrawingNote, layer: DrawingNote["layer"]): Document {
  const others = (doc.notes ?? []).filter(other => other.id !== n.id);
  const note = {...n, layer};
  return {...doc, notes:layer === "front" ? [...others,note] : [note,...others]};
}
export function hitsNote(n: DrawingNote, p: Vec, reach: number, measure = estimateWidth): boolean {
  if (!n.noOutline) reach += n.weight / 2;
  if (!inRect(p,grow(noteBounds(n),reach))) return false;
  if (n.kind === "line") {
    return distance(p,nearestOnSegment(p,n.at,add(n.at,[n.width,n.height]))) <= reach;
  }
  if (n.kind === "ellipse") {
    const a = n.width/2, b = n.height/2;
    const x = Math.abs(p[0]-n.at[0]-a), y = Math.abs(p[1]-n.at[1]-b);
    if (n.fill !== "none" && (x/a)**2 + (y/b)**2 <= 1) return true;
    // Find the nearest point on the ellipse in the pointer's quadrant. At
    // that angle the tangent is perpendicular to the vector to the pointer.
    let lo = 0, hi = Math.PI/2;
    for (let i = 0; i < 36; i++) {
      const angle = (lo+hi)/2, c = Math.cos(angle), s = Math.sin(angle);
      if ((x-a*c)*a*s > (y-b*s)*b*c) hi = angle; else lo = angle;
    }
    return !n.noOutline && Math.hypot(x-a*Math.cos(lo),y-b*Math.sin(lo)) <= reach;
  }
  if (n.fill !== "none" && inRect(p,noteBounds(n))) return true;
  const corners = noteHandles(n);
  if (!n.noOutline && corners.some((at,i) => distance(p,nearestOnSegment(p,at,corners[(i+1)%4]!)) <= reach)) return true;
  if (n.kind !== "text") return false;
  return textRows(n).some(({text,x,y,width}) => text.trim() && inRect(p,grow({
    x0:x, x1:x+(width ?? measure(text.trim().replace(/\s+/g," "),n.textSize)), y0:y-n.textSize, y1:y+n.textSize*0.2,
  },reach)));
}

interface TextRow { text:string; x:number; y:number; width?:number }

// Helvetica advances for printable ASCII in thousandths of an em. SVG textLength
// also keeps layout and hit testing consistent when a viewer substitutes a font.
const advances = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,
  556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,
  667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,
  278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,
  556,500,722,500,500,500,334,260,334,584];
const glyphWidth = (ch: string,size: number) => (advances[ch.codePointAt(0)!-32] ?? (ch === "³" ? 333 : 1000))*size/1000;
export const drawingTextWidth = (text: string,size: number) => [...text].reduce((sum,ch) => sum+glyphWidth(ch,size),0);

function positionedRows(n: DrawingNote): TextRow[] {
  const available = n.width-8, step = n.textSize*1.2, limit = Math.floor((n.height-8)/step);
  if (available <= 0 || limit < 1) return [];
  const [vertical,horizontal] = n.textPosition!.split("-");
  const widthOf = (ch: string) => glyphWidth(ch,n.textSize);
  const rows: {text:string; width:number}[] = [];
  for (const paragraph of n.text.split("\n")) {
    let text = "", width = 0;
    for (const word of paragraph.trim().split(/\s+/)) {
      const letters = [...word], wordWidth = letters.reduce((sum,ch) => sum+widthOf(ch),0);
      if (text && width+widthOf(" ")+wordWidth > available) { rows.push({text,width}); text = ""; width = 0; }
      if (text) { text += " "; width += widthOf(" "); }
      for (const ch of letters) {
        const advance = Math.min(available,widthOf(ch));
        if (text && width+advance > available) { rows.push({text,width}); text = ""; width = 0; }
        text += ch;
        width += advance;
      }
    }
    rows.push({text,width});
  }
  const visible = rows.slice(0,limit), spare = n.height-8-visible.length*step;
  const top = n.at[1]+4+(vertical === "bottom" ? spare : vertical === "middle" ? spare/2 : 0);
  return visible.map(({text,width},i) => ({text,width,y:top+i*step+n.textSize,
    x:n.at[0]+4+(horizontal === "right" ? available-width : horizontal === "middle" ? (available-width)/2 : 0)}));
}

export function textRows(n: DrawingNote): TextRow[] {
  if (n.textPosition) return positionedRows(n);
  const capacity = Math.max(1,Math.floor((n.width-8)/(n.textSize*0.62)));
  const rows: string[] = [];
  for (const paragraph of n.text.split("\n")) {
    let row = "";
    for (const ch of paragraph) {
      if (row.length === capacity) { rows.push(row); row = ""; }
      row += ch;
    }
    rows.push(row);
  }
  return rows.flatMap((text,i) => {
    const baseline = (i+1)*1.2*n.textSize;
    return baseline > n.height ? [] : [{text,x:n.at[0]+4,y:n.at[1]+baseline}];
  });
}

interface NoteElement { tag:"line"|"ellipse"|"rect"|"text"; attrs:Record<string,string|number>; text?:string }
// A shape without text or an outline must carry its silhouette in the fill.
export function noteFill(note: DrawingNote, value = note.fill): string {
  return note.noOutline && (note.kind !== "text" || !note.text.trim()) ? value.replace(/^tint-/,"line-") : value;
}
export function drawNote(n: DrawingNote, ink: string, token?: (key:string) => string): NoteElement[] {
  const [x,y] = n.at, width = n.width, height = n.height, stroke = n.stroke === "ink" ? ink : resolveColor(n.stroke,token);
  const style = {fill:resolveColor(noteFill(n),token), stroke:n.noOutline ? "none" : stroke,
    "stroke-width":n.weight, ...(n.dashed && {"stroke-dasharray":"5 4"})};
  if (n.kind === "line") return [{tag:"line",attrs:{...style,x1:x,y1:y,x2:x+width,y2:y+height}}];
  if (n.kind === "ellipse") return [{tag:"ellipse",attrs:{...style,cx:x+width/2,cy:y+height/2,rx:width/2,ry:height/2}}];
  const nodes: NoteElement[] = [{tag:"rect",attrs:{...style,x,y,width,height}}];
  if (n.kind === "text") {
    for (const {text,x,y,width} of textRows(n)) {
      nodes.push({tag:"text", attrs:{x,y, "font-size":n.textSize, fill:stroke, stroke:"none",
        ...(width !== undefined && {"font-family":"Arial, Helvetica, sans-serif",textLength:width,lengthAdjust:"spacingAndGlyphs"})}, text});
    }
  }
  return nodes;
}
