import { layout } from "../core/layout";
import { fit } from "./actions";
import type { App } from "./app";
import type { Chrome } from "./chrome";

export function tidyLayout(app: App, chrome: Chrome, parts?: readonly string[]) {
  if (app.revisionCompare) { app.readOnlyMessage(); return; }
  app.cancelPending();
  try {
    const next = layout(app.doc, parts && new Set(parts), app.names);
    if (next === app.doc) { app.message("The layout is already tidy."); return; }
    app.commit(next);
    const drawing = app.drawing;
    if (!parts) fit(app,chrome.page);
    chrome.notice(parts ? "Tidied the selected parts." : "Tidied the layout.", {action:{
      label:"Undo", run() {
        if (app.drawing === drawing) app.undo();
        else app.message("The drawing has changed. Use Undo in the top bar to step back.");
      },
    }});
  } catch (error) { app.message((error as Error).message); }
}
