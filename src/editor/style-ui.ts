// The control that chooses the symbol style of the drawing. It is a plain
// list for now. The logic is in style-actions.ts.

import type { App } from "./app";
import { chooseStyle, styleChoices } from "./style-actions";

export function installStyleControl(app: App, list: HTMLSelectElement): void {
  list.replaceChildren(...styleChoices(app).map((choice) => {
    const option = document.createElement("option");
    option.value = choice.id;
    option.textContent = choice.name;
    option.title = choice.about;
    return option;
  }));
  list.addEventListener("change", () => {
    chooseStyle(app, list.value);
    // The keys of the page work again at once, for example Ctrl+Z.
    list.blur();
  });
  // Undo, redo and another drawing change the style too.
  app.draw(() => {
    const current = styleChoices(app).find((choice) => choice.current);
    if (current && list.value !== current.id) list.value = current.id;
    if (current) list.title = `The symbols of this drawing: ${current.about}. A change keeps every connection and every position.`;
  });
}
