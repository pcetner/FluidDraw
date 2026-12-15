import { symbols, widths } from "./pdf-metrics";

export function num(value: number): string {
  if (!Number.isFinite(value)) throw new Error("The drawing contains an invalid coordinate.");
  const fixed = value.toFixed(10).replace(/\.?0+$/, "");
  return fixed === "-0" ? "0" : fixed;
}
const byte = (n: number) => n.toString(16).padStart(2,"0");
const unicode = (s: string) => s.split("").map(c => c.charCodeAt(0).toString(16).padStart(4,"0")).join("");
const stream = (body: string, fields = "") => "<< "+fields+"/Length "+body.length+" >>\nstream\n"+body+"\nendstream";
const win = new Map<string,number>();
// HTML's legacy decoder differs between Node and browsers. Use the encoding table directly.
const extended = "€\u0000‚ƒ„…†‡ˆ‰Š‹Œ\u0000Ž\u0000\u0000‘’“”•–—˜™š›œ\u0000žŸ";
for (let i=0; i<32; i++) if (extended[i] !== "\0") win.set(extended[i]!,128+i);
const greek = new Map<number, readonly [number,number]>(symbols.map(([ch,b,w]) => [ch,[b,w]]));
const fonts = ["Helvetica","Helvetica-Bold","Symbol"];

export class PdfDocument {
  readonly notes = new Set<string>();
  private readonly used = fonts.map(() => new Map<number,string>());
  private readonly opacity = new Map<number,string>();
  private readonly groups: {content:string; box:number[]}[] = [];

  group(content:string,box:number[]) {
    return "/X"+this.groups.push({content,box})+" Do";
  }

  alpha(value: number) {
    if (!(value>=0 && value<=1)) throw new Error("Invalid SVG opacity.");
    let id = this.opacity.get(value);
    if (!id) { id = "GS"+this.opacity.size; this.opacity.set(value,id); }
    return "/"+id+" gs";
  }

  text(value: string, bold = false) {
    let advance = 0, previous = -1, shown = "";
    const runs: {font:number; bytes:string}[] = [];
    for (let ch of value) {
      const n = ch.codePointAt(0)!;
      let font = bold ? 1 : 0;
      let code = n>=32 && n<=126 || n>=160 && n<=255 ? n : win.get(ch);
      let width: number;
      const symbol = greek.get(n);
      if (code === undefined && symbol) {
        [code,width] = symbol;
        font = 2;
      } else {
        if (code === undefined) {
          this.notes.add('The character “'+ch+'” (U+'+n.toString(16).toUpperCase().padStart(4,"0")+') was replaced with a question mark.');
          code = 63;
          ch = "?";
        }
        width = widths[font]![code-32]!;
      }
      advance += width;
      shown += ch;
      this.used[font]!.set(code,ch);
      if (font !== previous) runs.push({font,bytes:""});
      runs[runs.length-1]!.bytes += byte(code);
      previous = font;
    }
    return {width:advance/1000, actualText:() => "/Span << /ActualText <feff"+unicode(shown)+"> >> BDC",
      draw:(x:number,y:number,size:number,stretch=1,mode=0) =>
      "BT "+mode+" Tr "+num(stretch)+" 0 0 -1 "+num(x)+" "+num(y)+" Tm "+
      runs.map(r=>"/F"+r.font+" "+num(size)+" Tf <"+r.bytes+"> Tj").join(" ")+" ET"};
  }

  finish(pages: string[], width: number, height: number, title: string, date: Date): Uint8Array<ArrayBuffer> {
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>",""];
    const add = (s:string) => objects.push(s)+" 0 R";
    const refs = fonts.map((name,index) => {
      const entries = [...this.used[index]!].map(([b,ch]) => "<"+byte(b)+"> <"+unicode(ch)+">");
      const blocks: string[] = [];
      for (let i=0; i<entries.length; i+=100) {
        const group = entries.slice(i,i+100);
        blocks.push(group.length+" beginbfchar\n"+group.join("\n")+"\nendbfchar");
      }
      const cmap = add(stream("/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n"+
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /FD"+index+" def\n"+
        "/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n"+blocks.join("\n")+
        "\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend"));
      return "/F"+index+" "+add("<< /Type /Font /Subtype /Type1 /BaseFont /"+name+
        (index===2 ? "" : " /Encoding /WinAnsiEncoding")+" /ToUnicode "+cmap+" >>");
    });
    const alpha = [...this.opacity].map(([v,id])=>"/"+id+" << /CA "+num(v)+" /ca "+num(v)+" >>");
    const shared = "/Font << "+refs.join(" ")+" >> /ExtGState << "+alpha.join(" ")+" >>";
    const forms: string[] = [];
    for (const {content,box} of this.groups) {
      const nested = new Set([...content.matchAll(/\/X(\d+) Do/g)].map(m=>forms[Number(m[1])-1]!));
      const ref = add(stream(content,"/Type /XObject /Subtype /Form /BBox ["+box.map(num).join(" ")+
        "] /Group << /S /Transparency /CS /DeviceRGB /I true >> /Resources << "+shared+
        " /XObject << "+[...nested].join(" ")+" >> >> "));
      forms.push("/X"+(forms.length+1)+" "+ref);
    }
    const resources = add("<< "+shared+" /XObject << "+forms.join(" ")+" >> >>");
    const kids = pages.map(content => {
      const ref = add(stream("q 1 0 0 -1 0 "+height+" cm\n"+content+"\nQ"));
      return add("<< /Type /Page /Parent 2 0 R /Contents "+ref+" >>");
    });
    objects[1] = "<< /Type /Pages /Count "+kids.length+" /Kids ["+kids.join(" ")+"] /Resources "+resources+
      " /MediaBox [0 0 "+width+" "+height+"] >>";
    const stamp = date.toISOString().slice(0,19).replace(/\D/g,"");
    const info = add("<< /Title <feff"+unicode(title)+"> /Creator (FluidDraw) /CreationDate (D:"+stamp+"Z) >>");
    const chunks = ["%PDF-1.4\n"], offsets = [0];
    let length = chunks[0]!.length;
    for (const [i,obj] of objects.entries()) {
      const chunk = (i+1)+" 0 obj\n"+obj+"\nendobj\n";
      offsets.push(length);
      chunks.push(chunk);
      length += chunk.length;
    }
    chunks.push("xref\n0 "+offsets.length+"\n0000000000 65535 f \n",
      ...offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n"),
      "trailer\n<< /Size "+offsets.length+" /Root 1 0 R /Info "+info+" >>\nstartxref\n"+length+"\n%%EOF\n");
    return new TextEncoder().encode(chunks.join(""));
  }
}
