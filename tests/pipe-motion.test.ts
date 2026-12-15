import { expect, it } from "vitest";
import { pipeMotion } from "../src/core/pipe-motion";
import type { Vec } from "../src/core/model";

const between = (a: Vec[], b: Vec[], t: number) => a.map((p,i): Vec => [p[0]+(b[i]![0]-p[0])*t,p[1]+(b[i]![1]-p[1])*t]);
const square = (points: Vec[]) => points.slice(1).every((p,i) => Math.abs(p[0]-points[i]![0]) < 1e-9 || Math.abs(p[1]-points[i]![1]) < 1e-9);

it("keeps square corners between routes with different numbers of corners",() => {
  const routes: Vec[][] = [
    [[0,0],[100,0]], [[0,0],[50,0],[50,80],[100,80]], [[0,0],[0,60],[100,60]], [[0,0],[30,0],[30,90],[70,90],[70,20],[100,20]],
  ];
  for (const a of routes) for (const b of routes) {
    const {from,to} = pipeMotion(a,a,b,b);
    expect(from).toHaveLength(to.length);
    expect([from[0],from.at(-1),to[0],to.at(-1)]).toEqual([a[0],a.at(-1),b[0],b.at(-1)]);
    for (const p of a) expect(from).toContainEqual(p);
    for (const p of b) expect(to).toContainEqual(p);
    if (a[0]![1] === a[1]![1] && b[0]![1] === b[1]![1]) for (const t of [0.2,0.5,0.9]) expect(square(between(from,to,t)),JSON.stringify([a,b,t])).toBe(true);
  }
});

it("starts and ends at the bridges that the pipe has",() => {
  const a: Vec[] = [[0,0],[100,0]], bridge: Vec[] = [[0,0],[44,0],[50,-6],[56,0],[100,0]];
  const {from,to} = pipeMotion(a,bridge,[[0,40],[100,40]],[[0,40],[100,40]]);
  from.forEach((p,i) => expect(Math.hypot(p[0]-bridge[i]![0],p[1]-bridge[i]![1])).toBeLessThan(1e-9));
  expect(from).toHaveLength(bridge.length);
  expect(to.every(p => p[1] === 40)).toBe(true);
  const down = pipeMotion([[0,0],[0,100]],[[0,0],[0,44],[6,50],[0,56],[0,100]],[[0,0],[0,100]],[[0,0],[0,44],[6,50],[0,56],[0,100]]);
  expect(down.from).toContainEqual([6,50]);
  expect(down.to).toContainEqual([6,50]);
});

it("keeps the order of the points when the bridges move, appear, and go",() => {
  const pipe = (length: number, ...at: number[]): [Vec[],Vec[]] => [[[0,0],[length,0]],
    [[0,0],...at.flatMap((x): Vec[] => [[x-6,0],[x,-6],[x+6,0]]),[length,0]]];
  const cases = [pipe(100,50),pipe(200,50),pipe(200,50,150),pipe(200,40,60,120),pipe(100),pipe(200,170)];
  for (const [a,drawnA] of cases) for (const [b,drawnB] of cases) {
    const {from,to} = pipeMotion(a,drawnA,b,drawnB);
    expect(from).toHaveLength(to.length);
    for (const [points,drawn] of [[from,drawnA],[to,drawnB]] as const) {
      // No step back along the pipe, and no point beside the pipe that the drawn pipe does not have.
      expect(points.every((p,i) => !i || p[0] >= points[i-1]![0]-1e-9),JSON.stringify([drawnA,drawnB,points])).toBe(true);
      const own = points.filter((p,i) => !i || Math.hypot(p[0]-points[i-1]![0],p[1]-points[i-1]![1]) > 1e-9)
        .filter(p => drawn.some(q => Math.hypot(p[0]-q[0],p[1]-q[1]) < 1e-9) || Math.abs(p[1]) > 1e-9);
      expect(own.length).toBe(drawn.length);
    }
  }
});
