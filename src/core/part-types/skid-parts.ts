import type { PartSymbol, PartType, Shape } from "../model";
import { box, circle, line, only, polygon } from "../shapes";
import { pump } from "./pump";

function symbols(shapes: Shape[]): PartType["symbols"] {
  const custom: PartSymbol = {shapes, status:"own design", sources:[]};
  const standard: PartSymbol = {...custom, uses:"custom", status:"not checked against the standard",
    note:"FluidDraw uses its own design for this symbol."};
  return {custom, isa:standard, iso1219:standard};
}

export const aoddPump: PartType = {
  ...pump, type:"aodd-pump", name:"AODD pump", letters:"DP",
  bounds:{...pump.bounds, y0:-30},
  ports:[...pump.ports, {name:"air", displayName:"Air inlet", at:[0,-30], direction:[0,-1]}],
  paths:[["in","out"],["air"]],
  symbols:symbols([
    circle([0,0],20,"body"),
    {kind:"path", start:[0,-20], steps:[{to:[0,20], radius:25, clockwise:false}], fill:"none"},
    {kind:"polygon", points:[[2,-11],[20,0],[2,11]], fill:"none", fillIn:{running:"ink"}},
    polygon("panel",[-6,-30],[6,-30],[0,-20]),
  ]),
};

export const threeWayBallValve: PartType = {
  type:"three-way-ball-valve", name:"Automated three-way ball valve", letters:"TV", group:"valves",
  bounds:{x0:-20,y0:-30,x1:20,y1:20},
  ports:[{name:"a",at:[-20,0],direction:[-1,0]}, {name:"b",at:[20,0],direction:[1,0]},
    {name:"common",at:[0,20],direction:[0,1]}],
  positions:[{id:"a",name:"A open",normal:"A open",role:"none",paths:[["a","common"]]},
    {id:"b",name:"B open",normal:"B open",role:"none",paths:[["b","common"]]}],
  symbols:symbols([
    line([0,0],[0,-14]), box(-8,-30,8,-14,"panel"),
    {kind:"polygon",points:[[-20,-10],[0,0],[-20,10]],fill:"go",fillIn:{b:"stop"}},
    {kind:"polygon",points:[[20,-10],[0,0],[20,10]],fill:"stop",fillIn:{b:"go"}},
    polygon("go",[-10,20],[0,0],[10,20]), circle([0,0],5,"panel"),
    ...only(["a"],line([-14,0],[0,0],[0,14])), ...only(["b"],line([14,0],[0,0],[0,14])),
  ]),
};

export const orifice: PartType = {
  type:"orifice", name:"Orifice", letters:"OR", group:"fittings",
  bounds:{x0:-10,y0:-8,x1:10,y1:8},
  ports:[{name:"in",at:[-10,0],direction:[-1,0]}, {name:"out",at:[10,0],direction:[1,0]}],
  symbols:symbols([line([-10,0],[10,0]),
    {kind:"path",start:[-6,-8],steps:[{to:[6,-8],radius:6,clockwise:false}],fill:"none"},
    {kind:"path",start:[-6,8],steps:[{to:[6,8],radius:6,clockwise:true}],fill:"none"}]),
};

export const muffler: PartType = {
  type:"muffler", name:"Muffler", letters:"MUF", group:"fittings", endsPath:true,
  bounds:{x0:-10,y0:-7,x1:20,y1:7}, ports:[{name:"in",at:[-10,0],direction:[-1,0]}],
  symbols:symbols([line([-10,0],[-5,0]), box(-5,-7,9,7,"panel"),
    line([0,-7],[0,1]), line([4,-1],[4,7]), line([9,0],[20,0]), line([16,-4],[20,0],[16,4])]),
};
