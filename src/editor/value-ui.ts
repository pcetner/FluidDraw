import { isFeetAndInches, unitsFor } from "../core/units";
import type { UnitId } from "../core/units";
import { LABELS, marksOf, unitField } from "../core/values";
import type { App } from "./app";
import { button, element } from "./dom";
import type { Draft, ValueRow } from "./value-actions";
import { draftFor, pickDraftUnit, saveDrafts, typeDraft, valueRows } from "./value-actions";

/** One editor under its row. Drafts stay local until all entries pass validation. */
export function valueSection(app: App) {
  const node = element("section"), list = element("ul", "rows");
  node.append(element("h4", "", "Values"), list);
  let cancel = (): void => {};
  let draftDrawing: App["drawing"] | undefined;
  let last = "";
  let drawn: App["doc"] | undefined;
  let selection: App["selection"] | undefined;
  let units: App["displayUnits"] | undefined;

  function edit(row: ValueRow, opener: HTMLButtonElement): void {
    cancel();
    const selected = app.selected(), key = row.key, label = LABELS[key];
    const box = element("div", "edit-box value-edit");
    const drafts = row.entries?.length ? row.entries.map((e, i) => draftFor(app.doc, key, e, i)) : [draftFor(app.doc, key)];
    const original = app.drawing, loads = app.loads;
    draftDrawing = original;
    const events = new AbortController();
    let dirty = false, rebuilding = false;
    const close = (): void => {
      events.abort();
      draftDrawing = undefined;
      cancel = () => {};
      opener.setAttribute("aria-expanded", "false");
      box.remove();
    };
    cancel = close;
    function finish(focus: boolean): boolean {
      if (dirty && original === app.drawing && loads === app.loads) {
        const error = saveDrafts(app, selected, key, drafts);
        if (error) {
          const group = box.querySelectorAll(".value-entry")[error.index]!;
          group.querySelector(".problem")!.textContent = error.reason;
          const field = group.querySelector("input")!;
          field.setAttribute("aria-invalid", "true");
          field.focus();
          return false;
        }
      }
      close();
      if (focus) opener.focus();
      return true;
    }
    function entry(draft: Draft, index: number): HTMLElement {
      const group = element("div", "value-entry"), pair = element("div", "value-pair");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", `${label}, value ${index + 1}`);
      const field = element("input", "field"), reason = element("p", "note problem");
      field.setAttribute("aria-label", `${label}, value ${index + 1}`);
      field.value = draft.text;
      reason.id = `value-problem-${index}`;
      field.setAttribute("aria-describedby", reason.id);
      reason.setAttribute("role", "alert");
      pair.append(field);
      group.append(pair, reason);
      const changed = (): void => { dirty = true; reason.textContent = ""; field.removeAttribute("aria-invalid"); };
      field.addEventListener("input", () => { typeDraft(app.doc, key, draft, field.value); changed(); });
      if (unitField(key)) {
        const unit = element("select", "field");
        unit.setAttribute("aria-label", `Unit for ${label.toLowerCase()}, value ${index + 1}`);
        for (const u of unitsFor(key)) {
          const option = element("option", "", u.label);
          option.value = u.id;
          unit.append(option);
        }
        const syncUnit = (): void => {
          unit.value = draft.unit!;
          unit.disabled = key === "length" && isFeetAndInches(draft.text);
        };
        syncUnit();
        field.addEventListener("input", syncUnit);
        unit.addEventListener("change", () => {
          pickDraftUnit(app.doc, key, draft, unit.value as UnitId);
          field.value = draft.text;
          changed();
        });
        pair.append(unit);
      }
      const checks = element("div", "value-marks");
      for (const mark of marksOf(app.doc)) {
        const check = element("label"), input = element("input");
        input.type = "checkbox";
        input.checked = draft.marks.includes(mark);
        input.addEventListener("change", () => {
          draft.marks = input.checked ? [...draft.marks, mark] : draft.marks.filter((m) => m !== mark);
          changed();
        });
        check.append(input, app.doc.extraMarks?.includes(mark) ? mark : mark[0]!.toUpperCase() + mark.slice(1));
        checks.append(check);
      }
      group.append(checks);
      if (row.entries === null && index === 0) return group;
      const remove = button("link", "Remove value");
      remove.setAttribute("aria-label", `Remove ${label.toLowerCase()} value ${index + 1}`);
      remove.addEventListener("click", () => {
        drafts.splice(index, 1);
        dirty = true;
        if (drafts.length) fill(Math.min(index, drafts.length - 1)); else finish(true);
      });
      group.append(remove);
      return group;
    }
    function fill(index: number): void {
      rebuilding = true;
      const add = button("link", drafts.length === 1 ? "Add second value" : "Add another value");
      add.addEventListener("click", () => {
        drafts.push(draftFor(app.doc, key));
        dirty = true;
        fill(drafts.length - 1);
      });
      box.replaceChildren(...drafts.map(entry), add);
      const field = box.querySelectorAll<HTMLInputElement>(".value-pair input")[index]!;
      field.focus();
      field.select();
      rebuilding = false;
    }
    opener.setAttribute("aria-expanded", "true");
    opener.after(box);
    fill(0);
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); opener.focus(); }
      if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault(); e.stopPropagation(); finish(true);
      }
    });
    // Canvas gestures start on pointerdown. Refuse the outside action before it can change the selection.
    let clickedControl = false;
    const outside = (event: Event): void => {
      if (!(event.target instanceof Node) || box.contains(event.target)) return;
      // Collapsing a row on pointerdown can move the next button out from under the pointer.
      // Let focus move, then save on click before the control acts.
      if (event.type === "pointerdown" && event.target instanceof Element &&
          event.target.closest("#side :is(button,input,textarea,select,label,summary)")) {
        clickedControl = true;
        return;
      }
      const toggle = opener.contains(event.target);
      if (!finish(toggle) || toggle) { event.preventDefault(); event.stopImmediatePropagation(); }
    };
    for (const type of ["pointerdown", "click"]) document.addEventListener(type, outside, { capture: true, signal: events.signal });
    const released = () => { clickedControl = false; };
    for (const type of ["pointerup", "pointercancel"])
      window.addEventListener(type, released, {capture:true, signal:events.signal});
    box.addEventListener("focusout", (e) => {
      if (!clickedControl && !rebuilding && !events.signal.aborted && e.relatedTarget instanceof Node && !box.contains(e.relatedTarget)) finish(false);
    });
  }

  function update(): void {
    if (draftDrawing && draftDrawing !== app.drawing) cancel();
    if (drawn === app.doc && selection === app.selection && units === app.displayUnits) return;
    drawn = app.doc;
    selection = app.selection;
    units = app.displayUnits;
    const rows = valueRows(app);
    const signature = JSON.stringify([app.loads, [...app.selection], rows, app.displayUnits, app.doc.extraMarks, app.doc.atmosphericPressure]);
    if (signature === last) return;
    last = signature;
    cancel();
    node.hidden = !rows.length;
    // Keep the row buttons in place. Saving one row on pointerdown must let the next row receive its click.
    for (const [index, row] of rows.entries()) {
      let item = list.children[index];
      if (!item) { item = element("li"); list.append(item); }
      let opener = item.querySelector("button");
      if (!opener) { opener = button(""); item.append(opener); }
      const b = opener;
      b.dataset.key = `value ${row.key}`;
      b.setAttribute("aria-expanded", "false");
      const summary = element("span", "value-summary");
      if (!row.shown.length) summary.append(element("small", "muted", row.entries ? "Not set" : "Different values"));
      for (const value of row.shown) {
        const line = element("span", "value-display", value.text);
        line.title = value.typed;
        if (value.marks) line.append(element("small", "muted", value.marks));
        summary.append(line);
        if (value.note) summary.append(element("small", "muted", value.note));
      }
      b.replaceChildren(element("span", "value-label", LABELS[row.key]), summary);
      b.onclick = () => {
        update();
        const current = valueRows(app).find((r) => r.key === row.key);
        if (current) edit(current, b);
      };
    }
    while (list.children.length > rows.length) list.lastElementChild!.remove();
  }
  return { node, update, close: () => cancel() };
}
