import { expect, it } from "vitest";
import { drawnLine } from "../src/core/crossings";
import { emptyDocument, type Document, type Line, type Vec } from "../src/core/model";
import { lineRoute } from "../src/core/route";

const line = (id: string, from: Vec, to: Vec): Line => ({id,from:{point:from},to:{point:to},bends:[]});
const sheet = (...lines: Line[]): Document => ({...emptyDocument,lines});
const drawn = (doc: Document, i: number) => drawnLine(doc,doc.lines[i]!);

it("gives the horizontal pipe a bridge over a pipe that it crosses, and keeps the true route", () => {
  const doc = sheet(line("h",[0,0],[100,0]),line("v",[50,-50],[50,50]));
  const {points,straights} = drawn(doc,0);
  expect(straights).toEqual([{segment:0,from:[0,0],to:[44,0]},{segment:0,from:[56,0],to:[100,0]}]);
  expect(Math.min(...points.map(p => p[1]))).toBeCloseTo(-6);
  expect(drawn(doc,1).points).toEqual([[50,-50],[50,50]]);
  expect(lineRoute(doc,doc.lines[0]!)).toEqual([[0,0],[100,0]]);
});

it("makes smaller bridges for pipes that are close together, and uses the other pipe near an end", () => {
  const close = sheet(line("h",[0,0],[100,0]),line("v",[50,-50],[50,50]),line("w",[60,-50],[60,50]));
  expect(drawn(close,0).straights.map(s => [s.from[0],s.to[0]])).toEqual([[0,45.5],[54.5,55.5],[64.5,100]]);
  const end = sheet({...line("h",[100,0],[46,-80]),bends:[[46,0]]},{...line("v",[50,-30],[90,50]),bends:[[50,50]]});
  expect(drawn(end,0).points).toEqual([[100,0],[46,0],[46,-80]]);
  expect(Math.max(...drawn(end,1).points.filter(p => p[1] < 20).map(p => p[0]))).toBeCloseTo(56);
});

it("has no bridge where a pipe only touches the end of another pipe", () => {
  const doc = sheet(line("h",[0,0],[100,0]),line("v",[50,0],[50,50]));
  expect([0,1].map(i => drawn(doc,i).points.length)).toEqual([2,2]);
});
