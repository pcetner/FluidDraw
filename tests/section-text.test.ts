import { describe, expect, it } from "vitest";
import { rectsOverlap } from "../src/core/geometry";
import type { Port } from "../src/core/model";
import { drawingTextWidth } from "../src/core/notes";
import { boxTexts } from "../src/core/section-text";

describe("the names in the box of a collapsed section",() => {
  const side = (text: string,x: number,y: number): Port & {text: string} => ({name:text+x+y,at:[x,y],direction:[Math.sign(x),0],text} as Port & {text: string});
  const above = (text: string,x: number,y: number): Port & {text: string} => ({name:text,at:[x,y],direction:[0,-1],text} as Port & {text: string});
  const shown = (texts: ReturnType<typeof boxTexts>) => Object.fromEntries(texts.map(t => [t.rows.map(r => r.text).join("\n"),t.font]));

  it("gives a longer port name the free space of the box and keeps the shape of its letters",() => {
    const ports = [side("Transfer Tube",-90,-20),side("LOx",-90,20),above("Discharge",-40,-50),above("Compressed air",40,-50)];
    expect(shown(boxTexts("Return Pump Skid",14,180,100,ports))).toEqual({"Return Pump Skid":14,"Transfer Tube":10,LOx:10,Discharge:10,"Compressed air":10});
  });
  it("uses two rows beside the title, one size for all side names, and \"…\" only as the last step",() => {
    expect(shown(boxTexts("Pumps",14,200,60,[side("Suction from the tank",-100,0),side("Out",100,0)]))).toEqual({Pumps:14,"Suction from\nthe tank":10,Out:10});
    const two = boxTexts("Return Pump Skid",14,180,60,[side("Transfer Tube 1",-90,-10),side("Transfer Tube 2",-90,10),side("Outlet",90,0)]).filter(t => !t.strong);
    expect(new Set(two.map(t => t.font)).size).toBe(1);
    expect(Object.keys(shown(boxTexts("Skid",14,60,40,[side("Supercalifragilistic",-30,0)]))).some(t => t.endsWith("…"))).toBe(true);
  });
  it("leaves out a port name that has no space in a very small box, and always shows the title",() => {
    for (const [width,height] of [[40,40],[20,20],[60,20]] as const) {
      const w = width/2, texts = boxTexts("Skid",14,width,height,[side("In",-w,0),side("Out",w,0)]);
      expect(texts.filter(t => t.strong)).toHaveLength(1);
      if (width >= 40) expect(texts[0]!.rows[0]!.text).toBe("Skid");
      const boxes = texts.map(t => {
        const wide = drawingTextWidth(t.rows[0]!.text,t.font), [x] = t.rows[0]!.at;
        const x0 = t.anchor === "start" ? x : t.anchor === "end" ? x-wide : x-wide/2;
        return {x0,x1:x0+wide,y0:-t.font/2,y1:t.font/2};
      });
      for (const [i,a] of boxes.entries()) for (const b of boxes.slice(i+1)) expect(rectsOverlap(a,b)).toBe(false);
    }
  });
  it("shortens a very long title and keeps the port names in a box of normal size",() => {
    const texts = boxTexts("A very long name of a sub-schematic with many words",14,180,80,[side("Pneumatically",-90,-10),side("LOx",-90,10),side("Out",90,0)]);
    expect(texts.map(t => t.rows[0]!.text)).toEqual([expect.stringMatching(/^A very long name.*…$/),"Pneumatically","LOx","Out"]);
  });
  it("keeps the texts apart and inside the box at each text size",() => {
    for (const size of [11,14,21]) for (const [width,height] of [[180,100],[180,60],[240,60],[100,60]] as const) {
      const w = width/2, boxes = boxTexts("Return Pump Skid",size,width,height,[side("Transfer Tube",-w,-10),side("Potable water",-w,10),side("Feed water inlet",w,0)]).map(t => {
        const wide = Math.max(...t.rows.map(r => drawingTextWidth(r.text,t.font))), x = t.rows[0]!.at[0], ys = t.rows.map(r => r.at[1]);
        const x0 = t.anchor === "start" ? x : t.anchor === "end" ? x-wide : x-wide/2;
        return {x0,x1:x0+wide,y0:Math.min(...ys)-t.font/2,y1:Math.max(...ys)+t.font/2};
      });
      for (const [i,a] of boxes.entries()) {
        expect(a.x0).toBeGreaterThanOrEqual(-w); expect(a.x1).toBeLessThanOrEqual(w);
        for (const b of boxes.slice(i+1)) expect(rectsOverlap(a,b)).toBe(false);
      }
    }
  });
});
