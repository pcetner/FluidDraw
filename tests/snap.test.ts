import { expect, test } from "vitest";
import { alignedSnap, type AlignState } from "../src/editor/snap";

test.each([0.25, 0.5, 1, 2, 4])("a slow drag past another part reaches every grid line at zoom %s", (scale) => {
  const state: AlignState = { x: null, y: null };
  const reached = new Set<number>();
  for (let x = -60; x <= 60; x += 0.5) {
    reached.add(alignedSnap([x, 500], [[0, 0]], [[0, 0]], scale, state, false).at[0]);
  }
  expect([...reached].sort((a, b) => a - b)).toEqual([-60, -50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60]);
});
