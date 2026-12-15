import { runLayout, type LayoutMode } from "../core/layout-command";
import { fit } from "./actions";
import type { App } from "./app";
import type { Chrome } from "./chrome";

export function tidyLayout(app: App, chrome: Chrome, parts?: readonly string[], mode: LayoutMode = "tidy") {
  if (app.revisionCompare) { app.readOnlyMessage(); return; }
  app.cancelPending();
  try {
    const base = app.editDoc;
    const next = runLayout(base,mode,parts && new Set(parts),app.names);
    if (next.doc === base) { app.message(next.message); return; }
    app.commit(next.doc);
    const drawing = app.drawing;
    if (!parts) fit(app,chrome.page);
    chrome.notice(parts ? next.message.replace("the layout.","the selected parts.") : next.message, {action:{
      label:"Undo", run() {
        if (app.drawing === drawing) app.undo();
        else app.message("The drawing has changed. Use Undo in the top bar to step back.");
      },
    }});
  } catch (error) { app.message((error as Error).message); }
}
