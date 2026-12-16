// The texts in the box of a collapsed section. Letters keep their shape: a long text uses the free space of the box,
// then a second row, then smaller letters. Only a text that still does not fit ends with "…".
import type { Port, Rect, Vec } from "./model";
import { rectsOverlap } from "./geometry";
import { drawingTextWidth } from "./notes";

export interface BoxText { rows: {text: string; at: Vec}[]; font: number; anchor: "start" | "middle" | "end"; strong: boolean }
interface Wanted { text: string; at: Vec; font: number; anchor: BoxText["anchor"]; strong?: boolean }

const ROW = 1.15, SMALLEST = 5, EDGE = 4, GAP = 3;
/** The font of the page is wider than the font of the exports. */
const widthOf = (text: string,font: number,strong = false) => drawingTextWidth(text,font)*(strong ? 1.15 : 1.08);

function areaOf({at:[x,y],anchor,strong}: Wanted,rows: string[],font: number): Rect {
  const width = Math.max(...rows.map(row => widthOf(row,font,strong))), half = rows.length*ROW*font/2;
  const x0 = anchor === "start" ? x : anchor === "end" ? x-width : x-width/2;
  return {x0,x1:x0+width,y0:y-half,y1:y+half};
}

/** The text in two rows of about the same width, or nothing if it is one word. */
function halves(text: string): string[] | undefined {
  const words = text.split(/\s+/);
  let best: string[] | undefined, least = Infinity;
  for (let i = 1; i < words.length; i++) {
    const rows = [words.slice(0,i).join(" "),words.slice(i).join(" ")], width = Math.max(...rows.map(row => drawingTextWidth(row,10)));
    if (width < least) { best = rows; least = width; }
  }
  return best;
}

export function boxTexts(title: string,size: number,width: number,height: number,ports: readonly (Port & {text: string})[]): BoxText[] {
  const taken: Rect[] = [], out: BoxText[] = [];
  const limits = {x0:-width/2+EDGE,x1:width/2-EDGE,y0:-height/2+1,y1:height/2-1};
  /** Place one text. With `least`, return false if it does not fit at that size or larger. */
  function place(wanted: Wanted,reserved: readonly Rect[] = [],least?: number): boolean {
    const fits = (rows: string[],font: number) => {
      const r = areaOf(wanted,rows,font), space = {...r,x0:r.x0-GAP,x1:r.x1+GAP};
      return r.x0 >= limits.x0 && r.x1 <= limits.x1 && r.y0 >= limits.y0 && r.y1 <= limits.y1
        && ![...taken,...reserved].some(other => rectsOverlap(space,other));
    };
    const add = (rows: string[],font: number) => {
      taken.push(areaOf(wanted,rows,font));
      out.push({font,anchor:wanted.anchor,strong:!!wanted.strong,
        rows:rows.map((text,i) => ({text,at:[wanted.at[0],wanted.at[1]+(i-(rows.length-1)/2)*ROW*font]}))});
      return true;
    };
    const two = halves(wanted.text), smallest = least ?? Math.min(SMALLEST,wanted.font);
    for (let font = wanted.font; ; font = Math.max(smallest,font-.5)) {
      if (fits([wanted.text],font)) return add([wanted.text],font);
      if (two && fits(two,font)) return add(two,font);
      if (font === smallest) break;
    }
    if (least !== undefined) return false;
    const letters = [...wanted.text];
    while (letters.length > 1 && !fits([letters.join("").trimEnd()+"…"],smallest)) letters.pop();
    // A very small box has no space for each port name. The panel still shows all of them.
    if (!wanted.strong && !fits([letters.join("").trimEnd()+"…"],smallest)) return false;
    return add([letters.join("").trimEnd()+"…"],smallest);
  }

  const names = ports.filter(p => p.text).map((p): Wanted & {side: number} => {
    const [x,y] = p.at, [dx,dy] = p.direction;
    return {text:p.text,at:[x-8*dx,y-11*dy],font:Math.min(10,size),anchor:dx === 1 ? "end" : dx === -1 ? "start" : "middle",side:dx};
  });
  // The size of the box leaves room for the names at the top and at the bottom.
  const sides = names.filter(n => n.side);
  for (const name of names) if (!name.side) place(name);
  // Keep the first third of each side row free of the title, and keep a row free for each name that has no place yet.
  const shortest = (n: Wanted): Rect => {
    const r = areaOf(n,[n.text],n.font), most = width/3-8;
    return n.anchor === "start" ? {...r,x1:Math.min(r.x1,r.x0+most)} : {...r,x0:Math.max(r.x0,r.x1-most)};
  };
  // In a very small box, the title is more important than the port names.
  const heading: Wanted = {text:title,at:[0,0],font:size,anchor:"middle",strong:true};
  if (!place(heading,sides.map(shortest),Math.min(SMALLEST,size))) place(heading,width < 80 ? [] : sides.map(shortest));
  // The side names have one size if 7 units or more is possible for all of them.
  const before = out.length;
  for (let font = Math.min(10,size); font >= 7; font -= .5) {
    if (sides.every(name => place({...name,font},[],font))) return out;
    out.length = taken.length = before;
  }
  for (const [i,name] of sides.entries()) place(name,sides.slice(i+1).map(shortest));
  return out;
}
