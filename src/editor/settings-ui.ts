// The window with the settings of the drawing. Its sections are Names,
// Numbers, Fluids and Symbols. Each change applies at once, is one undo step,
// and says under the section what it did, with a button that takes it back.
// The logic is in name-actions.ts and style-actions.ts. This file only makes
// the markup. Names and letters are the text of the user: they go on the
// page as text, never as markup.

import type { PartType } from "../core/model";
import { FLUID_PALETTE, MAX_FLUID_LETTER, MAX_FLUID_NAME, MAX_LETTERS } from "../core/names";
import { markInUse, marksOf } from "../core/values";
import { deleteType, restoreSymbol } from "../core/library";
import { allTypes, partType, findStyle } from "../core/parts";
import type { App } from "./app";
import { openSymbol } from "./open-symbol-ui";
import { button, element } from "./dom";
import { frameOf, viewBox } from "./library";
import type { Outcome } from "./name-actions";
import {
  FLUID_NAME_MESSAGES, LETTERS_MESSAGES, chooseArea, chooseNameStyle, fluidRows, nameSettings, namesChanged, numberPartsAgain,
  numberSettings, setFluidLetter, setFluidName, setTypeLetters, useDefaultLetters, createFluid, deleteFluid, chooseFluidColor,
} from "./name-actions";
import { closeWindow, openWindow, seg } from "./overlay-ui";
import { fluidColour } from "./render";
import { chooseStyle, styleChoices } from "./style-actions";
import { svg, symbol } from "./symbol";
import { changeAtmosphere, chooseDisplay, createMark, deleteMark, DISPLAY_CHOICES } from "./value-actions";

const TABS = [["names", "Names"], ["numbers", "Numbers"], ["fluids", "Fluids"], ["units", "Units and values"], ["symbols", "Symbols"]] as const;
export type SettingsTab = typeof TABS[number][0];

/** The section that the window showed last. The window opens there again. */
let lastTab: SettingsTab = "names";

/** One section: its content, and a function that makes the content agree with the drawing again. */
interface Section { readonly nodes: readonly Node[]; update(): void }

function table(headings: readonly string[]): { readonly node: HTMLTableElement; row(...cells: (Node | string)[]): HTMLTableRowElement } {
  const node = element("table"), head = element("tr"), body = element("tbody");
  for (const heading of headings) head.append(element("th", "", heading));
  const top = element("thead");
  top.append(head);
  node.append(top, body);
  return {
    node,
    row(...cells) {
      const tr = element("tr");
      for (const cell of cells) { const td = element("td"); td.append(cell); tr.append(td); }
      body.append(tr);
      return tr;
    },
  };
}

function picture(app: App, type: PartType): SVGElement {
  const node = svg("svg", { viewBox: viewBox(frameOf(type)), "aria-hidden": "true" });
  node.append(symbol(type, app.style));
  return node;
}

export function openSettings(app: App, tab: SettingsTab = lastTab): void {
  const pane = element("div", "pane");
  const said = element("p", "said");
  said.setAttribute("role", "status");
  said.hidden = true;
  let section: Section = { nodes: [], update() { /* nothing yet */ } };

  /** Say what a change did. With an outcome, the line has a button that takes the change back. */
  function say(text: string, outcome: Pick<Outcome, "current" | "undo"> | null = null, problem = false): void {
    said.replaceChildren();
    said.classList.toggle("problem", problem);
    said.hidden = text === "";
    if (problem) said.append(element("i", "warn-dot"));
    said.append(element("span", "", text));
    if (!outcome) return;
    const undo = button("link", "Undo", "Take this change back");
    undo.dataset.key = "undo";
    undo.addEventListener("click", () => {
      if (outcome.current()) { outcome.undo(); say("The change is undone."); } else say("The drawing changed after that, so use Undo in the top bar.");
      section.update();
    });
    said.append(undo);
  }
  /** What a change of the names did, as the line under the section says it. */
  const done = (what: string, outcome: Outcome | null): void => {
    if (outcome) say(`${what} ${namesChanged(outcome.names)}`, outcome);
    section.update();
  };

  /**
   * A text field in a table. A change saves at Enter or when the field loses
   * the focus. `save` returns the reason if the text is not allowed: the
   * field then shows the old text again. Esc restores the old text.
   */
  function field(label: string, key: string, max: number | undefined, save: (text: string) => string | null): HTMLInputElement {
    const node = element("input");
    node.type = "text";
    node.spellcheck = false;
    node.autocomplete = "off";
    if (max !== undefined) node.maxLength = max;
    node.dataset.key = key;
    node.setAttribute("aria-label", label);
    node.title = `${label}. Enter saves the change, Esc restores the old text.`;
    node.addEventListener("focus", () => { node.dataset.old = node.value; });
    node.addEventListener("change", () => {
      const problem = save(node.value);
      if (problem !== null) { node.value = node.dataset.old ?? ""; say(problem, null, true); }
      node.dataset.old = node.value;
    });
    node.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); node.blur(); node.focus(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); node.value = node.dataset.old ?? node.value; node.blur(); }
    });
    return node;
  }
  /** Put the text of the drawing into a field, unless the user types in it. */
  const sync = (node: HTMLInputElement, text: string): void => { if ((app.pendingNames || document.activeElement !== node) && node.value !== text) node.value = text; };

  // ------------------------------------------------------------------ names

  function names(): Section {
    const style = element("div"), about = element("p", "note");
    const list = table(["", "Part", "Letters", "Example"]);
    const rows = allTypes(app.doc).map((type) => {
      const letters = field(`Letters for ${type.name}`, `letters ${type.type}`, MAX_LETTERS, (text) => {
        const result = setTypeLetters(app, type.type, text);
        if (typeof result === "string") return LETTERS_MESSAGES[result](MAX_LETTERS);
        done(`${type.name} has the letters ${text.trim()} now.`, result);
        return null;
      });
      const name = element("div"), note = element("small", "muted"), example = element("span", "example");
      name.append(element("span", "", type.name), note);
      const symbolCell = element("div");
      list.row(symbolCell, name, letters, example).dataset.type = type.type;
      return { type, letters, note, example, symbolCell };
    });
    const reset = button("btn", "Use the default letters");
    reset.dataset.key = "default-letters";
    reset.addEventListener("click", () => done("The table has the default letters again.", useDefaultLetters(app)));
    let shown = "";
    return {
      nodes: [style, about, list.node, reset],
      update() {
        const model = nameSettings(app);
        const current = model.styles.find((choice) => choice.current)!;
        if (shown !== current.id) {
          const focus = shown !== "" && style.contains(document.activeElement);
          shown = current.id;
          style.replaceChildren(element("p", "lab", "Name style"), seg("Name style", model.styles.map((choice) => ({
            id: choice.id, label: choice.name, current: choice.current, help: `Use the ${choice.name} letters for the names of the parts`,
          })), (id) => {
            const name = model.styles.find((choice) => choice.id === id)?.name ?? id;
            done(`The names have the ${name} style now.`, chooseNameStyle(app, id));
          }));
          if (focus) style.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
        }
        about.textContent = model.about;
        for (const row of rows) {
          const now = model.rows.find((r) => r.type.type === row.type.type)!;
          sync(row.letters, now.letters);
          row.note.textContent = now.note;
          row.note.hidden = now.note === "";
          row.example.textContent = now.example;
          if (row.symbolCell.dataset.style !== app.style) {
            row.symbolCell.dataset.style = app.style;
            row.symbolCell.replaceChildren(picture(app, row.type));
          }
        }
        reset.disabled = !model.edited;
        reset.title = model.edited ? `Put the letters of the ${current.name} style back in every row` : `Every row has the letters of the ${current.name} style.`;
      },
    };
  }

  // ---------------------------------------------------------------- numbers

  function numbers(): Section {
    let chosen = app.naming.area;
    const label = element("label", "lab", "Number range");
    const range = element("select", "field");
    range.id = "number-range";
    label.htmlFor = range.id;
    range.dataset.key = "range";
    range.title = "The first digit of every number. A drawing with the range 1XX has names such as WBV-101.";
    const example = element("p", "note");
    const preview = element("div", "edit-box"), previewText = element("p");
    const apply = button("btn main", "");
    apply.dataset.key = "apply-range";
    preview.append(previewText, apply);
    range.addEventListener("change", () => { chosen = Number(range.value); say(""); section.update(); });
    apply.addEventListener("click", () => {
      const outcome = chooseArea(app, chosen);
      if (outcome) say(`The number range is ${range.selectedOptions[0]?.textContent ?? chosen} now. ${namesChanged(outcome.names)}`, outcome);
      section.update();
      range.focus();
    });
    const again = button("btn", "Number all parts again", "Give every part a new number, as one step that Undo takes back");
    again.dataset.key = "number-again";
    again.addEventListener("click", () => {
      const outcome = numberPartsAgain(app);
      if (outcome) say(`All parts have new numbers. ${namesChanged(outcome.names)}`, outcome);
      else say(app.doc.parts.length === 0 ? "The drawing has no parts yet." : "The parts already have these numbers. No name changed.");
      section.update();
    });
    const box = element("div");
    box.append(label, range, example);
    const second = element("div");
    second.append(
      element("h4", "", "Number again"),
      element("p", "note above", "The numbers start from 1 again for each set of letters. They go up from left to right, and from top to bottom where parts are one above the other. A name that you typed does not change."),
      again,
    );
    return {
      nodes: [box, preview, second],
      update() {
        const model = numberSettings(app, chosen);
        range.replaceChildren(...model.ranges.map((entry) => {
          const option = element("option", "", entry.label);
          option.value = String(entry.area);
          option.selected = entry.area === chosen;
          return option;
        }));
        example.textContent = `A name in this range: ${model.example}. Numbers count separately for each set of letters, and a new part takes the lowest free number.`;
        preview.hidden = model.preview === null;
        if (model.preview) {
          const { count, first } = model.preview;
          previewText.textContent = count === 0 ? `No name on the drawing changes. New parts get names such as ${model.example}.`
            : `${count} ${count === 1 ? "name changes" : "names change"}. ${first ? `${first.from} becomes ${first.to}.` : ""}`;
          apply.textContent = count === 0 ? "Use this range" : `Change ${count} ${count === 1 ? "name" : "names"}`;
        }
      },
    };
  }

  // ----------------------------------------------------------------- fluids

  function fluids(): Section {
    const list = table(["Color", "Fluid", "Letter", "Lines", ""]);
    function makeRow(id: string) {
      const dot = element("i", "sw");
      const colors = element("select", "field"), palette = element("div", "fluid-color");
      const current = element("option", "", "Current");
      current.value = "";
      current.disabled = true;
      colors.append(current);
      for (const entry of FLUID_PALETTE) {
        const option = element("option", "", entry.name);
        option.value = entry.color;
        colors.append(option);
      }
      colors.addEventListener("change", () => {
        const outcome = chooseFluidColor(app, id, colors.value);
        say("The line color changed.", outcome);
        section.update();
      });
      palette.append(dot, colors);
      const name = field("Name of the fluid", `fluid-name ${id}`, MAX_FLUID_NAME, (text) => {
        const result = setFluidName(app, id, text);
        if (typeof result === "string") return FLUID_NAME_MESSAGES[result](text.trim());
        if (result) say(`The fluid has the name ${text.trim()} now.`, result);
        section.update();
        return null;
      });
      const letter = field("Letter of the fluid in the names of parts", `fluid-letter ${id}`, MAX_FLUID_LETTER, (text) => {
        const result = setFluidLetter(app, id, text);
        if (typeof result === "string") return LETTERS_MESSAGES[result](MAX_FLUID_LETTER);
        done(`The letter is ${text.trim()} now.`, result);
        return null;
      });
      const count = element("span", "muted");
      const remove = button("link", "Delete");
      const reason = element("span", "muted", "In use"), action = element("div", "fluid-action");
      action.append(remove, reason);
      const row = list.row(palette, name, letter, count, action);
      row.dataset.fluid = id;
      remove.addEventListener("click", () => {
        const outcome = deleteFluid(app, id);
        if (outcome) say(`${name.value} was deleted.`, outcome);
        section.update();
        add.focus();
      });
      return { name, letter, count, colors, current, dot, remove, reason, row };
    }
    const rows = new Map<string, ReturnType<typeof makeRow>>();
    const add = button("btn", "Add a fluid");
    add.addEventListener("click", () => {
      const outcome = createFluid(app);
      say("A fluid was added. You can change its name and letter.", outcome);
      section.update();
      const name = rows.get(app.fluids.at(-1)!.id)!.name;
      name.focus(); name.select();
    });
    return {
      nodes: [
        list.node, add,
        element("p", "note", "To give a line its fluid, select the line and choose the fluid in the panel on the right. A line has the color of its fluid. In the FluidDraw name style, the letter of the fluid starts the names of the parts on the line."),
      ],
      update() {
        const model = fluidRows(app);
        for (const [id, row] of rows) {
          if (!model.some((entry) => entry.fluid.id === id)) { row.row.remove(); rows.delete(id); }
        }
        for (const now of model) {
          const { id } = now.fluid;
          const row = rows.get(id) ?? makeRow(id);
          rows.set(id, row);
          sync(row.name, now.fluid.name);
          sync(row.letter, now.fluid.letter);
          row.count.textContent = String(now.lines);
          row.colors.setAttribute("aria-label", `Line color for ${now.fluid.name}`);
          row.dot.style.background = fluidColour(now.fluid) ?? "var(--wire)";
          row.current.textContent = now.fluid.color ?? "Automatic";
          row.colors.value = FLUID_PALETTE.some((c) => c.color === now.fluid.color) ? now.fluid.color! : "";
          const last = model.length === 1;
          row.remove.hidden = now.lines > 0 || last;
          row.reason.hidden = !row.remove.hidden;
          row.reason.textContent = now.lines ? "In use" : "Last fluid";
          row.remove.setAttribute("aria-label", `Delete ${now.fluid.name}`);
          row.remove.title = `Delete ${now.fluid.name}.`;
          row.reason.title = now.lines ? "Change the fluid of every line that uses it before deleting it." : "A drawing keeps at least one fluid. Add another fluid to delete this one.";
          row.count.title = row.remove.hidden ? row.reason.title : row.remove.title;
        }
      },
    };
  }

  function units(): Section {
    const display = element("div"), label = element("label", "lab", "Atmospheric pressure");
    const pressure = field("Atmospheric pressure", "atmosphere", undefined, (text) => {
      const why = changeAtmosphere(app, text);
      if (!why) say("The atmospheric pressure was saved.");
      return why;
    });
    pressure.className = "field";
    pressure.id = "atmospheric-pressure";
    label.htmlFor = pressure.id;
    const air = element("div");
    air.append(label, pressure, element("p", "note", "Gauge pressure is measured from this pressure. Absolute pressure is measured from a perfect vacuum."));
    const list = element("div"), form = element("form", "mark-form");
    const input = element("input", "field"), add = button("btn", "Add mark");
    input.setAttribute("aria-label", "Name of the new mark");
    input.placeholder = "New mark";
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation();
      if (input.value) input.value = ""; else closeWindow();
    });
    add.type = "submit";
    form.append(input, add);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const why = createMark(app, input.value);
      if (why) say(why, null, true);
      else { say(`The mark “${input.value.trim()}” was added.`); input.value = ""; section.update(); }
      input.focus();
    });
    return {
      nodes: [display, air, list, form],
      update() {
        display.replaceChildren(element("p", "lab", "Show values in"), seg("Display units", DISPLAY_CHOICES.map((c) => ({
          ...c, current: c.id === app.displayUnits,
        })), (id) => {
          chooseDisplay(app, id);
          section.update();
          display.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
        }));
        sync(pressure, app.doc.atmosphericPressure ?? "14.696 psia");
        const marks = table(["Mark", ""]);
        for (const mark of marksOf(app.doc)) {
          if (!app.doc.extraMarks?.includes(mark)) { marks.row(mark, "Built in"); continue; }
          const remove = button("link", "Remove");
          remove.setAttribute("aria-label", `Remove the mark ${mark}`);
          remove.disabled = markInUse(app.doc, mark);
          const cell = element("div");
          cell.append(remove);
          if (remove.disabled) cell.append(element("small", "muted", "A value uses this mark."));
          remove.addEventListener("click", () => { deleteMark(app, mark); say(`The mark “${mark}” was removed.`); section.update(); input.focus(); });
          marks.row(mark, cell);
        }
        list.replaceChildren(element("p", "lab", "Checkboxes for values"), marks.node);
      },
    };
  }

  // ---------------------------------------------------------------- symbols

  function symbols(): Section {
    const box = element("div");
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
      for (const type of allTypes(app.doc)) {
        const figure = button("figure", "", "Edit symbol for " + type.name);
        figure.setAttribute("aria-label","Edit symbol for " + type.name);
        figure.dataset.type = type.type;
        figure.addEventListener("click",() => void openSymbol(app,type.type,(message,changes) => {
          fill(false);
          if (message) {
            say(message);
            if (changes?.length) {
              const details = element("details"), list = element("ul","symbol-changes");
              list.append(...changes.map(change=>element("li","",change)));
              details.append(element("summary","","Show changes"),list);
              said.append(details);
            }
          }
          [...box.querySelectorAll<HTMLElement>("[data-type]")].find(n=>n.dataset.type===type.type)?.focus();
        }));
        figure.append(picture(app, type), element("span", "", type.name));
        preview.append(figure);
      }
      box.replaceChildren(
        element("p", "lab", "Style"),
        row,
        preview,
        element("p", "note", `${current?.about ?? ""}. A change of the style keeps every connection and every position, and Undo takes it back.`),
        sheet,
      );
      const action = (label: string, text: string, edit: () => ReturnType<typeof deleteType>) => {
        const item = element("div"), control = button("btn", text);
        control.addEventListener("click", () => {
          try {
            const result = edit();
            app.commitDrawing(result.drawing);
            fill(false);
            const after = app.drawing;
            say(result.changes.join(" "), { current: () => app.drawing === after, undo: () => app.undo() });
          } catch (error) { say((error as Error).message, null, true); }
        });
        item.append(element("span", "", label + " "), control);
        box.append(item);
      };
      for (const type of app.doc.library?.types ?? [])
        action(type.name, "Delete", () => deleteType(app.drawing, type.id));
      for (const s of app.doc.library?.symbols ?? [])
        action(partType(s.type, app.doc).name + " (" + findStyle(s.style)!.name + ")", "Restore the built-in symbol",
          () => restoreSymbol(app.drawing, s.type, s.style));
      if (focus) row.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    };
    return { nodes: [box], update: () => fill(false) };
  }

  const sections: Readonly<Record<SettingsTab, () => Section>> = { names, numbers, fluids, units, symbols };

  const nav = element("nav");
  nav.setAttribute("aria-label", "Sections of the settings");
  nav.append(element("p", "", "Drawing settings"));
  const stop = app.watch(() => {
    if (!app.pendingNames) return;
    const saved = app.drawing;
    section.update();
    say("Saved the changes to the drawing.", {current: () => app.drawing === saved, undo: () => app.undo()});
  });
  const win = openWindow({ title: "Drawing settings", width: 700, body: [pane], closed: stop });
  win.node.classList.add("settings");
  // The line that says what a change did is under the section, so it never covers a control.
  win.node.append(said);
  const heading = win.node.querySelector("h3")!;

  function show(next: SettingsTab, focus: boolean): void {
    lastTab = next;
    say("");
    heading.textContent = TABS.find(([id]) => id === next)![1];
    for (const item of nav.querySelectorAll("button")) {
      if (item.dataset.key === `tab ${next}`) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
    }
    section = sections[next]();
    pane.replaceChildren(...section.nodes);
    pane.dataset.tab = next;
    section.update();
    if (focus) nav.querySelector<HTMLElement>("[aria-current]")?.focus();
  }
  for (const [id, name] of TABS) {
    const item = button("", name);
    item.dataset.key = `tab ${id}`;
    item.addEventListener("click", () => show(id, true));
    nav.append(item);
  }
  win.node.prepend(nav);
  show(tab, true);
}
