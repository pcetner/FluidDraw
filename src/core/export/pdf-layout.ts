import { PdfDocument, num } from "./pdf-document";
import { fitGraphic, rgb, type Graphic } from "./pdf-svg";

const ink="#182627", muted="#486365", rule="#82918f";
const clean = (s:string) => s.replace(/[\r\n\t]+/g," ");

export class SheetLayout {
  constructor(readonly pdf:PdfDocument,readonly width:number,readonly height:number) {}
  get colWidth() { return (this.width-108)/2; }
  label(s:string,x:number,y:number,maxWidth:number,size=10,bold=false,color=ink) {
    const run=this.pdf.text(clean(s),bold);
    return rgb(color)+" rg "+run.draw(x,y,Math.min(size,maxWidth/(run.width || 1)));
  }
  line(x:number,y:number,x1:number,y1:number,color=rule,weight=.6) {
    return rgb(color)+" RG "+num(weight)+" w "+[x,y].map(num).join(" ")+" m "+[x1,y1].map(num).join(" ")+" l S";
  }
  wrap(s:string,width:number,size:number): string[] {
    const lines:string[]=[];
    let line="", used=0;
    const space=this.pdf.text(" ").width*size;
    for (const word of clean(s).split(/\s+/).filter(Boolean)) {
      const w=this.pdf.text(word).width*size;
      if (line && used+space+w>width) { lines.push(line); line=""; used=0; }
      if (line) { line+=" "; used+=space; }
      if (w<=width) { line+=word; used+=w; continue; }
      for (const ch of word) {
        const advance=this.pdf.text(ch).width*size;
        if (line && used+advance>width) { lines.push(line); line=""; used=0; }
        line+=ch; used+=advance;
      }
    }
    lines.push(line);
    return lines;
  }
  frame(title:string,state:string,revision:string,date:string,style:string,sheet:number,count:number) {
    const w=this.width,h=this.height, left=24,right=w-24,top=h-80,base=h-24;
    const split=left+(right-left)*.52, last=right-115;
    return [
      rgb(muted)+" RG 0.9 w 24 24 "+(w-48)+" "+(h-48)+" re S",
      this.line(left,top,right,top,muted), this.line(split,top,split,base),this.line(last,top,last,base),
      this.label(title,left+11,top+22,split-left-22,17,true),
      this.label(state,left+11,top+42,split-left-22,11),
      this.label(revision,split+9,top+16,last-split-18,10,true),
      this.label("Date: "+date,split+9,top+32,last-split-18,9),
      this.label(style,split+9,top+46,last-split-18,8,false,muted),
      this.label("Sheet "+sheet+" of "+count,last+10,top+22,94,11,true),
      this.label("Not to scale",last+10,top+41,94,9,false,muted),
    ].join("\n");
  }
}

export interface Row {
  height:number;
  draw:(x:number,y:number,covers:number)=>string;
}
export interface Section { name:string; rows:Row[] }

export function tableRow(layout:SheetLayout,text:string,options:{symbol?:Graphic; color?:string; count?:number; sheet?:number}={}): Row {
  const sample=options.symbol || options.color || options.sheet!==undefined;
  const inset=sample ? 46 : 4, w=layout.colWidth, h=options.symbol ? 22 : 18;
  return {height:h,draw:(x,y,covers)=>{
    const mid=y+h/2, ops=[layout.line(x,y+h,x+w,y+h),
      layout.label(text,x+inset,mid+3,w-inset-(options.count===undefined ? 4 : 44),10)];
    if (options.symbol) ops.push(fitGraphic(options.symbol,x+3,y+2,34,h-4,1).ops);
    if (options.color) ops.push(layout.line(x+6,mid,x+33,mid,options.color,2.5));
    if (options.count!==undefined) ops.push(layout.label(String(options.count),x+w-35,mid+3,32,10,true));
    if (options.sheet!==undefined) ops.push(layout.label(String(covers+options.sheet),x+5,mid+3,38,10,true));
    return ops.join("\n");
  }};
}

export function column(layout:SheetLayout,sections:Section[],x:number): ((covers:number)=>string)[][] {
  const pages:((covers:number)=>string)[][]=[[]];
  const start=128, bottom=layout.height-96, w=layout.colWidth;
  let y=start;
  function next() { pages.push([]); y=start; }
  function heading(name:string) {
    const top=y;
    pages.at(-1)!.push(()=>layout.label(name,x+4,top+15,w-8,12,true)+ "\n"+layout.line(x,top+22,x+w,top+22,muted,1));
    y+=23;
  }
  for (const {name,rows} of sections) {
    if (!rows.length) continue;
    if (y+23+rows[0]!.height>bottom) next();
    heading(name);
    for (const row of rows) {
      if (y+row.height>bottom) { next(); heading(name+" (continued)"); }
      const top=y;
      pages.at(-1)!.push(covers=>row.draw(x,top,covers));
      y+=row.height;
    }
    y+=12;
  }
  return pages;
}
