import assert from "node:assert/strict";

export async function drawings(server) {
  const load = name => server.ssrLoadModule("/src/core/"+name+".ts");
  const [{partTypes,styles},{hues},{FLUID_PALETTE,BUILT_IN_FLUIDS},{newNote},{read,write},{saveRevision}] =
    await Promise.all(["parts","drawing-colors","names","notes","file","revision"].map(load));
  const file = (title,data) => ({format:"fluiddraw",version:1,title,...data});
  const entries = partTypes.flatMap(type => (type.positions?.length ? type.positions : [null]).map(pos=>({type,pos})));
  const parts = entries.map(({type,pos},i)=>({
    id:"p"+i,type:type.type,name:type.name+(pos ? " "+pos.name : ""),at:[i%6*220,Math.floor(i/6)*145],
  }));
  const set = Object.fromEntries(entries.flatMap(({pos},i)=>pos ? [["p"+i,pos.id]] : []));
  const gallery = style => file("Parts "+style,{style,parts,states:[{id:"s1",name:"Positions",set}]});
  const fills = ["none",...hues.map(h=>"tint-"+h)], outlines = ["ink",...hues.map(h=>"line-"+h)];
  const drawingNotes = fills.flatMap((fill,y)=>outlines.map((stroke,x)=>({
    ...newNote("text",[120*x,62*y],"n"+x+"-"+y),text:stroke.replace("line-",""),fill,stroke,
  })));
  for (const [i,hue] of hues.entries()) {
    for (const [row,kind] of ["rectangle","ellipse","line"].entries()) {
      drawingNotes.push({...newNote(kind,[120*i,690+row*65],"shape-"+kind+"-"+hue),
        fill:kind==="line" ? "none" : "tint-"+hue,stroke:"line-"+hue,noOutline:kind!=="line"});
    }
  }
  const fluids = [...BUILT_IN_FLUIDS,...[{name:"Drawing ink",color:"ink"},...FLUID_PALETTE,...hues.map(h=>({name:h+" line",color:"line-"+h}))].map((f,i)=>({
    id:"fluid"+i,name:f.name,letter:"F",color:f.color,
  }))];
  const palette = file("Palette",{drawingNotes,fluids,lines:fluids.flatMap((f,i)=>[
    {id:"l"+i,from:{point:[i*65,505],use:"supply"},to:{point:[i*65,575],use:"drain"},fluid:f.id},
    {id:"still"+i,from:{point:[i*65,595]},to:{point:[i*65,655]},fluid:f.id},
  ])});
  const plant = file("Contrast plant",{
    parts:[{id:"t",type:"tank",at:[-180,0],name:"Feed tank"},{id:"v",type:"ball-valve",at:[40,0],name:"Outlet valve"},
      {id:"p",type:"pump",at:[40,140],name:"Spare pump"}],
    junctions:[{id:"j",at:[-70,0]}],
    lines:[{id:"feed",from:{part:"t",port:"right"},to:{junction:"j"},fluid:"water"},
      {id:"valve",size:"1 in",from:{junction:"j"},to:{part:"v",port:"a"},fluid:"water"},
      {id:"drain",from:{part:"v",port:"b"},to:{point:[200,0],use:"drain"},fluid:"water"},
      {id:"loose",from:{junction:"j"},to:{point:[-70,100]},fluid:"water"},
      {id:"air",from:{point:[-180,140],use:"supply"},to:{point:[20,140]},fluid:"air"}],
    states:[{id:"s1",name:"Normal",set:{v:"open",p:"running"},levels:{t:60}},{id:"s2",name:"Stopped",set:{v:"closed",p:"stopped"}}],
  });
  function parsed(data) {
    const result = read(JSON.stringify(data));
    assert.ok(result.ok,JSON.stringify(result.problems)); return result.file;
  }
  const before = parsed({...plant,parts:[...plant.parts.slice(0,2),{id:"old",type:"filter",at:[80,140]}] ,
    states:[{id:"s1",name:"Normal",set:{v:"closed"}}]});
  const revision = saveRevision(before);
  const reviewed = JSON.parse(write({...parsed(plant),revisions:revision.revisions}));
  for (const data of [reviewed,palette,...styles.map(s=>gallery(s.id))]) parsed(data);
  const {makeUse} = await load("child");
  const parent = parsed(file("Module assembly",{}));
  const module = makeUse(parent,revision,"1","module",[0,0],"Test module");
  const assembly = JSON.parse(write({...parent,doc:{...parent.doc,parts:[module]}}));
  return {gallery,styles,entries,palette,plant:reviewed,assembly,parsed};
}

