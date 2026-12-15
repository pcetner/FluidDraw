// The last copy on the page: a section, or parts. The keys and the menus use this one clipboard.

import { copyParts, pasteParts } from "./part-clipboard";
import type { PartCopy } from "./part-clipboard";
import { canPasteSection, copySection, pasteSection } from "./section-copy";
import type { App } from "./app";

const copied = new WeakMap<App,{parts: PartCopy; offset: number}>();
const STEP = 30;

export function copySelection(app: App) {
  if (copySection(app)) { copied.delete(app); return true; }
  const parts = copyParts(app);
  if (!parts) return false;
  copied.set(app,{parts,offset:STEP});
  app.message(parts.parts.length === 1 ? "Copied one part." : "Copied "+parts.parts.length+" parts.");
  return true;
}

export const canPaste = (app: App) => copied.has(app) || canPasteSection(app);

export function paste(app: App) {
  const last = copied.get(app);
  if (!last) return pasteSection(app);
  if (pasteParts(app,last.parts,last.offset)) last.offset += STEP;
  return true;
}

export function duplicateSection(app: App) {
  if (app.focus) {
    const parts = copyParts(app);
    if (parts) return pasteParts(app,parts,STEP);
  }
  if (!copySection(app)) return false;
  copied.delete(app);
  return pasteSection(app);
}
