// Starts the page.

import { write } from "../core/file";
import type { Document, Vec } from "../core/model";
import { App } from "./app";
import { installCanvas } from "./canvas";
import { installChrome } from "./chrome";
import { installFiles } from "./files";
import { GestureRunner } from "./gesture";
import { installKeys } from "./keys";
import { installPalette } from "./palette";
import { comparison, shownPosition } from "./state-actions";
import { installStates } from "./states-ui";
import { installStyleControl } from "./style-ui";
import type { Layers } from "./render";
import { render } from "./render";
import { browserStore } from "./store";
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

app.draw(() => render(layers, {
  doc: app.shown, style: app.style, selection: app.selection, overlay: app.overlay, view: app.view,
  position: (part) => shownPosition(app.states, app.stateId, part),
  differences: comparison(app, app.shown.parts)?.differences ?? null,
}));
const chrome = installChrome(app, stage);
const states = installStates(app, runner, stage, chrome);
installCanvas(app, runner, stage, canvas, { partDoubleClick: (id) => states.switchPart(id) });
installPalette(app, runner, need<HTMLElement>("#cards"));
installStyleControl(app, need<HTMLSelectElement>("#style"));
installKeys(app, runner, stage, states);
installFiles(app, runner, stage, chrome, browserStore());
app.invalidate();

if (import.meta.env.DEV) {
  // For browser tests. `toScreen` gives the position in the browser window.
  const hook = {
    document: (): Document => app.doc,
    states: () => app.states,
    stateId: (): string => app.stateId,
    style: (): string => app.style,
    /** The text of the open drawing as a file. */
    text: (): string => write(app.file()),
    toScreen: (p: Vec): Vec => {
      const r = stage.getBoundingClientRect();
      const s = toScreen(app.view, p);
      return [s[0] + r.left, s[1] + r.top];
    },
  };
  (window as unknown as { fluiddraw: typeof hook }).fluiddraw = hook;
}
