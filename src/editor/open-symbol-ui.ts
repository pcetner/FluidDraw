import type { App } from "./app";

let opening = false;

/** Load the full editor on the first request. Return focus after the drawing panels refresh. */
export async function openSymbol(app: App, type?: string, restore?: (message?: string, changes?: readonly string[]) => void) {
  if (opening || app.busy || document.querySelector(".symbol-editor")) return;
  const before = document.activeElement, page = app.loads;
  opening = true;
  try {
    const { editSymbol } = await import("./symbol-editor-ui");
    if (app.loads !== page) return;
    editSymbol(app,type,(message,changes) => requestAnimationFrame(() => {
      if (restore) restore(message,changes);
      else if (before instanceof HTMLElement && before.isConnected) before.focus();
    }));
  } catch (error) { app.message((error as Error).message); }
  finally { opening = false; }
}
