// The example file opens, and FluidDraw writes the same text again.

import { expect, it } from "vitest";
import example from "../examples/cooling-loop.fluid.json?raw";
import { read, write } from "../src/core/file";

it("opens and writes the example file without a change", () => {
  const text = example.replace(/\r\n/g, "\n");
  const result = read(text);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  expect(write(result.file)).toBe(text);
});
