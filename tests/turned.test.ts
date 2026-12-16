import { expect, it } from "vitest";
import { newNote } from "../src/core/notes";
import { turnedDocument } from "../src/core/turned";
import { doc } from "./helpers";

it("keeps the two ends of a diagonal line note when a drawing turns",() => {
  const note = {...newNote("line",[0,0],"n"),width:100,height:60};
  const ends = (angle: 90 | 180 | 270) => {
    const n = turnedDocument({...doc({}),notes:[note]},angle).notes![0]!;
    return [n.at,[n.at[0]+n.width,n.at[1]+n.height]].map(p => p.map(v => v+0));
  };
  expect(ends(90)).toEqual([[0,0],[-60,100]]);
  expect(ends(180)).toEqual([[0,0],[-100,-60]]);
  expect(ends(270)).toEqual([[0,0],[60,-100]]);
});
