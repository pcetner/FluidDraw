// The window with the settings of the drawing. It has one section for now:
// the symbol style. The logic is in style-actions.ts.

import { partTypes } from "../core/parts";
import type { App } from "./app";
import { element } from "./dom";
import { openWindow, seg } from "./overlay-ui";
import { frameOf, viewBox } from "./library";
import { chooseStyle, styleChoices } from "./style-actions";
import { svg, symbol } from "./symbol";

export function openSettings(app: App): void {
  const section = element("section");
  const fill = (focus: boolean): void => {
    const choices = styleChoices(app);
    const current = choices.find((choice) => choice.current);
    const row = seg("Symbol style", choices.map((choice) => ({ id: choice.id, label: choice.name, current: choice.current, help: choice.about })), (id) => {
      chooseStyle(app, id);
      fill(true);
    });
    const sheet = element("a", "link", "Open the symbol sheet");
    sheet.href = "symbols.html";
    sheet.target = "_blank";
    sheet.rel = "noopener";
    sheet.title = "Open the sheet of all the symbols in the three styles, in a new tab";
    // Every symbol in the chosen style.
    const preview = element("div", "style-preview");
    for (const type of partTypes) {
      const figure = element("div", "figure");
      const picture = svg("svg", { viewBox: viewBox(frameOf(type)), "aria-hidden": "true" });
      picture.append(symbol(type, app.style));
      figure.append(picture, element("span", "", type.name));
      preview.append(figure);
    }
    section.replaceChildren(
      element("h4", "", "Symbols"),
      element("p", "lab", "Style"),
      row,
      preview,
      element("p", "note", `${current?.about ?? ""}. A change of the style keeps every connection and every position, and Undo takes it back.`),
      sheet,
    );
    if (focus) row.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  };
  fill(false);
  const win = openWindow({ title: "Drawing settings", width: 470, body: [section] });
  win.node.classList.add("settings");
  section.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
}
