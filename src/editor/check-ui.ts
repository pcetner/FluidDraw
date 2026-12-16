import { problems, problemText } from "../core/problems";
import type { Problem } from "../core/problems";
import type { Page } from "./actions";
import type { App } from "./app";
import { focusPath } from "./child-actions";
import { button, element } from "./dom";
import { closeWindow, openWindow } from "./overlay-ui";
import { revealItem } from "./section-actions";
import { middleOf } from "./selection-actions";

export function errorsFirst(issues: readonly Problem[]): Problem[] {
  return [...issues.filter(p => p.severity === "error"), ...issues.filter(p => p.severity === "warning")];
}

async function showProblem(app: App, page: Page, issue: Problem) {
  const id = issue.items[0]?.id, root = id?.split("/")[0];
  // The check covers the whole drawing, even in a sub-schematic tab.
  if (root && app.focus && !middleOf(app.canvasDoc, root)) await app.goToExit?.(root);
  app.revisionPanel = false;
  app.compare = null;
  if (issue.state) app.showState(issue.state);
  if (!id || !root) return;
  // Leave the read-only selection before opening a collapsed sub-schematic.
  if (app.childFocus) app.select([]);
  if (root !== id) revealItem(app, root);
  focusPath(app, page, id);
}

// The floating button already has the results for drawings with children.
export function openCheck(app: App, page: Page, issues: readonly Problem[] = problems(app.file())) {
  const list = element("ul", "rows child-results");
  for (const issue of errorsFirst(issues)) {
    const row = element("li"), item = button("", problemText([issue]));
    item.addEventListener("click", () => {
      closeWindow();
      showProblem(app, page, issue).catch(error => app.message((error as Error).message));
    });
    row.append(item);
    list.append(row);
  }
  openWindow({ title: "Drawing check", width: 520, body: [issues.length ? list : element("p", "", problemText(issues))] });
}
