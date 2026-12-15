// Starts the page.

import { installChildren } from "./child-ui";
import { enterChild } from "./child-actions";
import { isUse } from "../core/child";
import { connectorPartners } from "../core/part-settings";
import { showItem } from "./actions";
import { write } from "../core/file";
import type { Document, Vec } from "../core/model";
import { pageRates, pageWays, visibleFlow } from "./flow-actions";
import { findState, levelEntry, levelsIn } from "../core/states";
import { isSectionBox, sectionSource } from "../core/section";
import { partNames } from "../core/names";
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
import { installRevisions } from "./revisions-ui";
import { installStates } from "./states-ui";
import { browserStore } from "./store";
import { toScreen } from "./view";
import { portWays } from "../core/section-ports";
import { panLayer } from "./pan-layer";
import { installSectionGlide } from "./glide";
import { options } from "./options";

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

const sheet = need<HTMLElement>("#sheet");
const picture = panLayer(sheet, () => chrome.page.size(), () => app.invalidate());
app.draw(() => {
  // Everything that the picture shows, except the view.
  if (picture.move(app.view,[app.shown,app.states,app.stateId,app.style,app.fluids,app.names,app.loads,app.selection,app.hover,app.hoverSection,app.found,
    app.overlay,app.copy,app.compare,app.revisionCompare,app.revisionCompare?.state,app.childFocus,app.childPath,app.levelReplay,app.showNames,app.showFlow,
    options.get(),document.documentElement.dataset.theme])) return;
  const review = app.canvasReview, shown = app.revisionCompare?.after;
  const state = review ? review.state || shown!.states[0]!.id : app.stateId;
  const states = shown?.states ?? app.states;
  const sectionPosition = (id: string) => {
    const members = state === app.states[0]!.id ? undefined : app.doc.sections?.find(s => s.id === id)?.members;
    return {position:"",role:"none",set:!!members?.some(m => Object.hasOwn(app.state.set,m) || levelEntry(app.state.levels,m) !== undefined)} as const;
  };
  // A collapsed section hides its parts, but Compare counts them.
  const whole = sectionSource(app.shown) ?? app.shown, drawn = new Map(app.shown.parts.map(p => [p.id,p]));
  const parts = whole === app.shown ? whole.parts : whole.parts.map(p => drawn.get(p.id) ?? p);
  app.labels = render(layers, {
    state,childFocus:app.childFocus,replay:app.levelReplay,
    levels:levelsIn(states,state),setLevels:state === states[0]!.id ? undefined : findState(states,state)?.levels,
    revision: review, states: review ? undefined : states,
    doc: review?.after.doc ?? app.shown, style: shown?.style ?? app.style, selection: app.copy ? new Set([...app.selection, ...app.copy.targets]) : app.selection,
    hover: review ? null : app.hover, hoverSection:app.hoverSection, found: app.found, overlay: app.overlay, view: app.view,
    position: (part) => isSectionBox(part) ? sectionPosition(part.id) : shownPosition(states, state, part, shown?.doc ?? app.shown),
    differences: comparison(app, parts, whole)?.differences ?? null,
    // The names are those of the committed drawing, so no name changes in the middle of a drag.
    names: app.showNames ? partNames(shown?.doc ?? app.doc, shown ?? app.names) : null,
    // The flow is that of the committed drawing, so a drag does not calculate it again.
    // Compare and Find make most of the drawing faint, so they show no flow.
    flow: app.showFlow && !review && !app.compare && !app.found ? visibleFlow(app) : null,
    ways: shown ? portWays(shown,undefined,!!app.focus) : pageWays(app,!!app.focus),
    rates: app.childPath.length ? undefined : pageRates(shown ?? app.file(),state),
    fluids: review ? [] : app.fluids, drawing: app.loads,
  });
});
const chrome = installChrome(app, stage);
installSectionGlide(app,layers,sheet,chrome.page);
const library = installLibrary(app, runner, chrome.notice);
app.view = fitView(undefined, chrome.page.size(), chrome.page.room());
const states = installStates(app, chrome);
installSide(app, { page: chrome.page, tell: states.tell, notice: chrome.notice });
const files = installFiles(app, runner, chrome, browserStore());
const children = installChildren(app,chrome,files.drawings);
const revision = installRevisions(app, chrome, files, runner);
const menus = installMenus(app, stage, chrome, files, states);
installCanvas(app, runner, stage, canvas, { partDoubleClick: (id) => {
  const part = app.doc.parts.find(p => p.id === id);
  if (part && isUse(part)) { enterChild(app,chrome.page,part); return; }
  if (app.childPath.length) return;
  const partner = part && connectorPartners(app.doc,part)[0];
  if (partner) showItem(app,chrome.page,partner.id);
  else states.switchPart(id);
}, contextMenu: menus.context });
installKeys(app, runner, { chrome, states, library, menus, files, children, revision });
app.invalidate();

if (import.meta.env.DEV) {
  // For browser tests. `toScreen` gives the position in the browser window.
  const hook = {
    document: (): Document => app.doc,
    states: () => app.states,
    stateId: (): string => app.stateId,
    style: (): string => app.style,
    /** The name of each part, by part ID. */
    names: (): Record<string, string> => Object.fromEntries(partNames(app.doc, app.names)),
    /** The texts beside the parts, with their boxes in page units. */
    labels: () => app.labels,
    fluids: () => app.fluids,
    naming: () => app.naming,
    selection: (): string[] => app.childFocus ? [app.childFocus] : [...app.selection],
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
