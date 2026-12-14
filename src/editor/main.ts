// Starts the page.

import { write } from "../core/file";
import type { Document, Vec } from "../core/model";
import { App } from "./app";
import { installCanvas } from "./canvas";
import { installChrome } from "./chrome";
import { installFiles } from "./drawings-ui";
import { GestureRunner } from "./gesture";
import { installKeys } from "./keys";
import { fitView } from "./layout";
import { installLibrary } from "./library-ui";
import { installMenus } from "./menus-ui";
import type { Layers } from "./render";
import { render } from "./render";
import { installSide } from "./side-ui";
import { comparison, shownPosition } from "./state-actions";
import { installStates } from "./states-ui";
import { browserStore } from "./store";
import { toScreen } from "./view";

function need<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`The page has no element "${selector}".`);
  return node;
}

const stage = need<HTMLElement>("#stage");
const canvas = need<SVGSVGElement>("#canvas");
const layers: Layers = {
  grid: need<SVGPatternElement>("#grid"),
  gridDot: need<SVGCircleElement>("#grid circle"),
  world: need<SVGGElement>("#world"),
  lines: need<SVGGElement>("#lines"),
  parts: need<SVGGElement>("#parts"),
  marks: need<SVGGElement>("#marks"),
};

const app = new App();
const runner = new GestureRunner(app, stage);

app.draw(() => render(layers, {
  doc: app.shown, style: app.style, selection: app.selection, hover: app.hover, overlay: app.overlay, view: app.view,
  position: (part) => shownPosition(app.states, app.stateId, part),
  differences: comparison(app, app.shown.parts)?.differences ?? null,
}));
const chrome = installChrome(app, stage);
const library = installLibrary(app, runner);
app.view = fitView(undefined, chrome.page.size(), chrome.page.room());
const states = installStates(app, chrome);
installSide(app, { page: chrome.page, tell: states.tell });
const files = installFiles(app, runner, chrome, browserStore());
const menus = installMenus(app, stage, chrome, files, states);
installCanvas(app, runner, stage, canvas, { partDoubleClick: (id) => states.switchPart(id), contextMenu: menus.context });
installKeys(app, runner, { chrome, states, library, menus });
app.invalidate();

if (import.meta.env.DEV) {
  // For browser tests. `toScreen` gives the position in the browser window.
  const hook = {
    document: (): Document => app.doc,
    states: () => app.states,
    stateId: (): string => app.stateId,
    style: (): string => app.style,
    selection: (): string[] => [...app.selection],
    view: () => app.view,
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
