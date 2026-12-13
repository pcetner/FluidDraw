// Starts the page.

import type { Document, Vec } from "../core/model";
import { App } from "./app";
import { installCanvas } from "./canvas";
import { installChrome } from "./chrome";
import { GestureRunner } from "./gesture";
import { installKeys } from "./keys";
import { installPalette } from "./palette";
import type { Layers } from "./render";
import { render } from "./render";
import { fitView, toScreen } from "./view";

function need<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`The page has no element "${selector}".`);
  return node;
}

const stage = need<HTMLElement>("#stage");
const canvas = need<SVGSVGElement>("#canvas");
const layers: Layers = {
  grid: need<SVGPatternElement>("#grid"),
  gridPath: need<SVGPathElement>("#grid path"),
  world: need<SVGGElement>("#world"),
  lines: need<SVGGElement>("#lines"),
  parts: need<SVGGElement>("#parts"),
  marks: need<SVGGElement>("#marks"),
};

const app = new App();
const runner = new GestureRunner(app, stage);
const size = stage.getBoundingClientRect();
app.view = fitView(undefined, size.width, size.height);

app.draw(() => render(layers, { doc: app.shown, selection: app.selection, overlay: app.overlay, view: app.view }));
installCanvas(app, runner, stage, canvas);
installPalette(app, runner, need<HTMLElement>("#cards"));
installKeys(app, runner, stage);
installChrome(app, stage);
app.invalidate();

if (import.meta.env.DEV) {
  // For browser tests. `toScreen` gives the position in the browser window.
  const hook = {
    document: (): Document => app.doc,
    toScreen: (p: Vec): Vec => {
      const r = stage.getBoundingClientRect();
      const s = toScreen(app.view, p);
      return [s[0] + r.left, s[1] + r.top];
    },
  };
  (window as unknown as { fluiddraw: typeof hook }).fluiddraw = hook;
}
