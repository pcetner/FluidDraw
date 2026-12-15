import type { Document, DrawingNote, NoteKind, Vec } from "./model";
import { add, rectOf, distance, inRect, grow, nearestOnSegment } from "./geometry";
import { COLOR } from "./names";
import { estimateWidth } from "./labels";

export const noteNames: Record<NoteKind,string> = {text:"Text box", rectangle:"Rectangle", ellipse:"Ellipse", line:"Line"};
function noteId(): string {
  // The page can also run over local HTTP, where randomUUID is unavailable.
  const unique = globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
  return "n-" + unique;
}
export function newNote(kind: NoteKind, at: Vec, id = noteId()): DrawingNote {
  return {id, kind, at, width:100, height:kind === "line" ? 0 : 50, fill:"none", stroke:"ink", weight:1.8,
    dashed:false, textSize:14, text:kind === "text" ? "Text" : "", layer:kind === "text" ? "front" : "back"};
}
export function validateNote(n: DrawingNote): void {
  if (!Object.hasOwn(noteNames,n.kind) || !["front","back"].includes(n.layer)) throw new Error("Choose a note shape and layer.");
  if (![n.width,n.height].every(v => Number.isFinite(v) && Math.abs(v) <= 1e7)
    || (n.kind === "line" ? !n.width && !n.height : n.width <= 0 || n.height <= 0)) throw new Error("Give the note a valid size.");
  if (![n.weight,n.textSize].every(v => Number.isFinite(v) && v > 0 && v <= 1000)) throw new Error("Use a positive line weight and text size up to 1000.");
  if (!(n.fill === "none" || typeof n.fill === "string" && COLOR.test(n.fill))
    || !(n.stroke === "ink" || typeof n.stroke === "string" && COLOR.test(n.stroke))) throw new Error("Choose a valid note color.");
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
  reach += n.weight / 2;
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
    return Math.hypot(x-a*Math.cos(lo),y-b*Math.sin(lo)) <= reach;
  }
  if (n.fill !== "none" && inRect(p,noteBounds(n))) return true;
  const corners = noteHandles(n);
  if (corners.some((at,i) => distance(p,nearestOnSegment(p,at,corners[(i+1)%4]!)) <= reach)) return true;
  if (n.kind !== "text") return false;
  return textRows(n).some(({text,x,y}) => text.trim() && inRect(p,grow({
    x0:x, x1:x+measure(text.trim().replace(/\s+/g," "),n.textSize), y0:y-n.textSize, y1:y+n.textSize*0.2,
  },reach)));
}

function textRows(n: DrawingNote) {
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
export function drawNote(n: DrawingNote, ink: string): NoteElement[] {
  const [x,y] = n.at, width = n.width, height = n.height, stroke = n.stroke === "ink" ? ink : n.stroke;
  const style = {fill:n.fill, stroke, "stroke-width":n.weight, ...(n.dashed && {"stroke-dasharray":"5 4"})};
  if (n.kind === "line") return [{tag:"line",attrs:{...style,x1:x,y1:y,x2:x+width,y2:y+height}}];
  if (n.kind === "ellipse") return [{tag:"ellipse",attrs:{...style,cx:x+width/2,cy:y+height/2,rx:width/2,ry:height/2}}];
  const nodes: NoteElement[] = [{tag:"rect",attrs:{...style,x,y,width,height}}];
  if (n.kind === "text") {
    for (const {text,x,y} of textRows(n)) {
      nodes.push({tag:"text", attrs:{x,y, "font-size":n.textSize, fill:stroke, stroke:"none"}, text});
    }
  }
  return nodes;
}
