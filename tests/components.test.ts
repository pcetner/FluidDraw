import {describe, it, expect, vi} from "vitest";
import {DOMParser} from "@xmldom/xmldom";
import table from "../docs/components.md?raw";
import exchanger from "../examples/heat-exchanger.fluid.json?raw";
import {describe as describeDrawing} from "../src/core/describe";
import {newSchematic, write} from "../src/core/file";
import {exportDrawing} from "../src/core/export";
import {plantGraph} from "../src/core/export/plant";
import {controls, fields, fieldLabel, isField, operatingPressure, partFields, partOptions} from "../src/core/part-types/fields";
import {partTypes, partType} from "../src/core/parts";
import {problems} from "../src/core/problems";
import {findTypes} from "../src/editor/library";
import {lettersOf, DEFAULT_NAMING, prefixOf} from "../src/core/names";
import {legacyTank} from "../src/core/part-geometry";
import {App} from "../src/editor/app";
import {copyParts,pasteParts} from "../src/editor/part-clipboard";
import {changeRows} from "../src/core/change-text";
import {setNormal} from "../src/core/edit";
import {setAtmosphere} from "../src/core/values";
import {operations} from "../src/core/operations";
import {edited, load} from "./access-fixtures";

const own = load(exchanger), parser = new DOMParser();
const catalog = [...partTypes,partType("heat-exchanger",own.doc)];
const fileOf = (parts: object[], lines: object[] = []) => load(JSON.stringify({format:"fluiddraw",version:1,parts,lines}));
const placed = (type: string, values = {}) => ({id:"p",type,at:[0,0],...values});
const pipe = (id: string, port: string, values = {}) => ({id,from:{part:"p",port},to:{point:[100,0]},fluid:"water",...values});

describe("component catalog",() => {
  it("matches every option and its use in the component reference",() => {
    const rows = [...catalog.map(t => [t.type,t.name]),["own","Other user-defined and unlisted types"]].map(([id,name]) => {
      const options = partOptions(id!,own.doc);
      const names = options.map(key => isField(key) ? fieldLabel(key,true) : controls[key]);
      const uses: string[] = [];
      if (options.includes("pressureRating")) uses.push("Checks compare operating pressure with the rating.");
      if (options.includes("size")) uses.push("Size supplies the port diameter when the pipe has no size.");
      for (const port of ["in","out"]) {
        const key = operatingPressure(id,port);
        if (key) uses.push(fields[key].name+" checks ratings at the "+(port === "in" ? "inlet." : "outlet."));
      }
      if (options.includes("ratedHead")) uses.push("Rated flow and head set the EPANET pump curve.");
      if (id === "pressure-reducing-valve") uses.push("Set pressure sets the EPANET outlet pressure.");
      if (options.includes("largeEndSize")) uses.push("Each end size sets its own export port diameter.");
      if (options.includes("symbolSize")) uses.push("Symbol size changes the drawing.");
      if (options.includes("normal")) uses.push("The description and plant exports record the position without power.");
      if (options.includes("capacity")) uses.push("Capacity and its switch label the symbol. Holds liquid controls flow. Level, dimensions, shape, walls and ports control the drawing.");
      if (options.includes("connectorName")) uses.push("The name joins matching connectors for flow. The parent port connects a child drawing.");
      if (id === "flexible-hose") uses.push("Visible length changes only the drawing. Hose length sets the EPANET pipe length.");
      return [name,names.join(", "),uses.join(" ") || "Description and plant exports."];
    });
    expect(table.split(/\r?\n/).filter(l => l.startsWith("|")).slice(2).map(l => l.split("|").slice(1,-1).map(s => s.trim()))).toEqual(rows);
  });

  it("opens all old fields on every type and saves their spelling, marks and extensions",() => {
    const legacy = {makerModel:"Legacy pump & valve",size:[{value:"02.0 IN",marks:["design"],serial:"001"},"DN 50"],
      pressureRating:"10 bar g",length:"30 ft"};
    const raw = JSON.parse(write({...own,doc:{...own.doc,lines:[],junctions:[],parts:[]}}));
    raw.parts = catalog.map((t,i) => ({id:"p"+i,type:t.type,at:[100*i,0],number:i+1,...legacy,
      ...(t.type === "ball-valve" && {normal:"closed"})}));
    raw.states = [{id:"s1",name:"Service",set:{}}];
    const file = load(JSON.stringify(raw)), saved = JSON.parse(write(file));
    expect(saved.version).toBe(raw.version);
    expect(saved.parts).toEqual(raw.parts);
    for (const p of file.doc.parts) expect(partFields(p.type,file.doc,p)).toEqual(expect.arrayContaining(Object.keys(legacy)));
    expect(write(load(write(file)))).toBe(write(file));
  });

  it("keeps legacy and rated values in copies, descriptions, plant exports and revision changes",() => {
    const before = fileOf([placed("pump",{size:"DN 50"})]);
    const after = edited([{op:"set_part",part:"p",ratedHead:"35 ft",ratedFlow:[{value:"20 gpm",marks:["design"]},"25 gpm"]}],before);
    expect(changeRows(before,after).map(r=>r.text).join(" ")).toMatch(/rated flow .*20 gpm \(design\), 25 gpm/);
    expect(describeDrawing(after)).toContain("Size is DN 50.");
    for (const format of ["dexpi","proteus"] as const) expect(exportDrawing(after,format).text).toContain("DN 50");
    vi.stubGlobal("requestAnimationFrame",()=>1);
    try {
      const app = new App();
      app.load(after); app.select(["p"]);
      expect(pasteParts(app,copyParts(app)!,60)).toBe(true);
      for (const key of ["ratedFlow","ratedHead","size"] as const) expect(app.doc.parts[1]![key]).toEqual(after.doc.parts[0]![key]);
    } finally {vi.unstubAllGlobals();}
  });

  it("keeps a manual valve's old position editable until cleared",() => {
    const {doc} = fileOf([placed("ball-valve",{normal:"open"})]);
    const changed = setNormal(doc,["p"],"closed");
    expect(changed.parts[0]!.normal).toBe("closed");
    for (const [type,normal] of [["ball-valve","closed"],["automated-ball-valve","open"],["three-way-ball-valve","a"],["solenoid-valve","closed"]] as const) {
      const file = fileOf([placed(type,{normal})]);
      const label = type === "ball-valve" ? "normal position" : "position without power";
      expect(describeDrawing(file)).toContain(`Its ${label} is ${normal}.`);
      expect(plantGraph(file,"s1").items[0]!.fields.normal).toBe(normal);
    }
    const cleared = setNormal(changed,["p"],undefined);
    expect(setNormal(cleared,["p"],"open")).toBe(cleared);
  });

  it("checks all referenced pressure entries when the local atmosphere changes",() => {
    for (const [type,values] of [["aodd-pump",{dischargePressure:"-10 psig"}],["pressure-gauge",{pressureRange:"-10 to 10 psig"}],
      ["relief-valve",{setPressure:["0 psig","-10 psig"]}]] as const) {
      expect(setAtmosphere(fileOf([placed(type,values)]).doc,"5 psia").ok).toBe(false);
    }
  });

  it("validates additions by type and permits editing or clearing a saved field",() => {
    const bare = fileOf([placed("pump")]);
    const set = (file: typeof bare, data: object) => operations(file,[{op:"set_part",part:"p",...data}]);
    expect(set(bare,{size:"3 in",ratedFlow:"5 gpm"}).ok).toBe(false);
    expect(set(bare,{ratedFlow:"3 bar"}).ok).toBe(false);
    const old = fileOf([placed("pump",{size:"1 in"})]);
    expect(set(old,{size:"2 in"}).ok).toBe(true);
    const cleared = edited([{op:"set_part",part:"p",size:null}],old);
    expect(set(cleared,{size:"1 in"}).ok).toBe(false);
    const override = {...own.doc,library:{...own.doc.library!,types:[{...own.doc.library!.types[0]!,id:"pump"}]}};
    expect(partFields("pump",override)).toEqual(["size","pressureRating","makerModel"]);
  });

  it("describes and exports every offered value and keeps ordered entries on their owner",() => {
    for (const type of catalog) {
      const base = type.type === "heat-exchanger" ? own : fileOf([placed(type.type)]);
      const p = base.doc.parts[0]!, keys = partFields(p.type,base.doc);
      const entries = Object.fromEntries(keys.map(key => [key,[{value:fields[key].example,marks:["design"]},{value:fields[key].example,marks:["measured"]}]]));
      const file = keys.length ? edited([{op:"set_part",part:p.id,...entries}],base) : base;
      const description = describeDrawing(file);
      const dexpi = parser.parseFromString(exportDrawing(file,"dexpi").text,"application/xml");
      const proteus = parser.parseFromString(exportDrawing(file,"proteus").text,"application/xml");
      for (const key of keys) {
        expect(description).toContain(fieldLabel(key,true)+" is "+fields[key].example+" (design)");
        const expected = ["design","measured"].map(mark => fields[key].example+" ["+mark+"]");
        const property = Array.from(dexpi.getElementsByTagName("Data")).find(d => d.getAttribute("property") === "/FluidDraw."+key)!;
        expect(Array.from(property.getElementsByTagName("String"),s => s.textContent)).toEqual(expected);
        const attrs = Array.from(proteus.getElementsByTagName("GenericAttribute")).filter(a => a.getAttribute("Name") === key);
        expect(attrs.slice(0,2).map(a=>a.getAttribute("Value"))).toEqual(expected);
      }
    }
  });

  it("exports tank capacity, both kinds of parent port and each reducer end",() => {
    const file = fileOf([placed("reducer",{largeEndSize:"DN 50",smallEndSize:"DN 25"}),
      {id:"tank",type:"tank",at:[300,0],tank:{...legacyTank,capacity:"500"}},
      {id:"end",type:"off-page-connector",at:[600,0],parentPort:{id:"back",name:"Return header"}}],
      [{...pipe("l","in",{size:"DN 80"}),to:{point:[-100,0],parentPort:{id:"feed",name:"Supply header"}}}]);
    expect(plantGraph(file,"s1").items[0]!.ports.map(p=>[p.name,p.size])).toEqual([["in","DN 50"],["out","DN 25"]]);
    for (const format of ["dexpi","proteus"] as const) {
      const xml = exportDrawing(file,format).text;
      for (const text of ["500 gal","Return header","Supply header","DN 50","DN 25"]) expect(xml).toContain(text);
    }
  });

  it("uses only the applicable port pressure and skips connector ratings",() => {
    for (const [type,key,port] of [["relief-valve","setPressure","in"],["pressure-reducing-valve","setPressure","out"],
      ["aodd-pump","dischargePressure","out"]] as const) {
      for (const p of partType(type).ports) {
        const file = fileOf([placed(type,{[key]:"6 bar g"})],[pipe("l",p.name,{pressureRating:"5 bar g"})]);
        expect(problems(file).some(e=>e.kind==="overpressure"),type+" "+p.name).toBe(p.name === port);
      }
    }
    const connector = fileOf([placed("off-page-connector",{pressureRating:"1 psig"})],[pipe("l","port",{pressure:"2 psig"})]);
    expect(problems(connector).some(e=>e.kind==="overpressure")).toBe(false);
  });

  it("uses the pump design point and outlet gauge pressure in either EPANET unit system",() => {
    const pump = fileOf([placed("pump",{ratedFlow:["3 scfm","60 L/min"],ratedHead:["0 ft","30.48 m"]})],[pipe("feed","in"),pipe("discharge","out")]);
    const reducing = fileOf([placed("pressure-reducing-valve",{setPressure:["10 psi","2 bar a"]})],[pipe("feed","in"),pipe("discharge","out")]);
    for (const units of ["metric","US"] as const) {
      const curve = exportDrawing(pump,"epanet",{units}).text;
      const point = /\[CURVES\]\nC\d+ ([\d.]+) ([\d.]+) /.exec(curve)!;
      expect(Number(point[1])).toBeCloseTo(units==="metric" ? 1 : 15.85032314,7);
      expect(Number(point[2])).toBeCloseTo(units==="metric" ? 30.48 : 100,7);
      expect(curve).not.toMatch(/placeholder pump curve|placeholder design point|no pump curve/);
      const {text,notes} = exportDrawing({...reducing,doc:{...reducing.doc,atmosphericPressure:"1 bar a"}},"epanet",{units});
      expect(Number(/ PRV ([\d.]+) 0/.exec(text)![1])).toBeCloseTo(units==="metric" ? 10.19716213 : 14.50377377,7);
      expect([text,...notes].join("\n")).not.toContain("placeholder outlet pressure");
    }
    const partial = fileOf([placed("pump",{ratedFlow:"30 gpm"})],[pipe("s","in")]);
    expect(exportDrawing(partial,"epanet").text).toContain("placeholder pump curve");
  });

  it("finds every supplier term and every default set of letters",() => {
    const synonyms: Record<string,string[]> = {pump:["centrifugal pump","water pump"],"aodd-pump":["pump diaphragm","air-operated"],
      tank:["vessel","storage tank"],"ball-valve":["isolation valve","manual valve"],"automated-ball-valve":["actuated","pneumatic"],
      "three-way-ball-valve":["3-way","diverter"],"solenoid-valve":["2-way solenoid"],"check-valve":["nonreturn valve"],
      "relief-valve":["pressure relief","safety valve"],"pressure-reducing-valve":["regulator"],"pressure-gauge":["gage","dial"],
      "temperature-gauge":["thermometer"],"flow-meter":["flowmeter","flow indicator"],"conductivity-sensor":["conductivity probe"],
      "level-transmitter":["liquid level"],filter:["filter housing","cartridge","bag filter"],"last-chance-filter":["strainer","wye","Y strainer"],
      "water-softener":["duplex softener"],"reverse-osmosis-unit":["RO skid","membrane"],"flexible-hose":["tubing","hose assembly"],
      "pipe-cap":["end cap","plug"],reducer:["concentric reducer"],"off-page-connector":["continuation"],
      "qd-coupling":["cam and groove","camlock"],orifice:["restriction","restrictor"],muffler:["exhaust","silencer"]};
    const found = (q:string) => findTypes(q).flatMap(g=>g.types.map(t=>t.type));
    for (const {type} of partTypes) for (const term of [lettersOf(DEFAULT_NAMING,type),...synonyms[type] ?? []]) {
      expect(found(term.toUpperCase()),term).toContain(type);
    }
    expect(found("antiscalant")).not.toContain("water-softener");
    const file = fileOf([placed("muffler")],[pipe("air","in",{fluid:"air"})]);
    expect(prefixOf(file.doc,file.doc.parts[0]!,newSchematic())).toBe("MUF");
  });
});
