import { writeValue } from "../core/units";
import { fields, marksOf } from "../core/values";
import type { App } from "./app";
import { button, element } from "./dom";
import type { Draft, ValueRow } from "./value-actions";
import { draftFor, pressureOf, saveDrafts, valueRows } from "./value-actions";
import { unitControl } from "./unit-control";

/** Keep the open entry and its keyboard focus across its own edits. */
export function valueSection(app: App) {
  const node = element("section"), list = element("ul", "rows");
  node.append(element("h4", "", "Values"), list);
  let cancel = (): void => {};
  let draftDrawing: App["drawing"] | undefined;
  let draftSelection: App["selection"] | undefined;
  let last = "";
  let drawn: App["doc"] | undefined;
  let selection: App["selection"] | undefined;

  function edit(row: ValueRow, opener: HTMLButtonElement): void {
    cancel();
    const selected = app.selected(), key = row.key, label = row.label, kind = fields[key].kind;
    const box = element("div", "edit-box value-edit");
    const drafts = row.entries?.length ? row.entries.map((e, i) => draftFor(app.doc, key, e, i)) : [draftFor(app.doc, key)];
    const loads = app.loads;
    draftDrawing = app.drawing;
    draftSelection = app.selection;
    const controls: ReturnType<typeof unitControl>[] = [];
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
    function persist(): boolean {
      if (dirty && draftDrawing === app.drawing && loads === app.loads) {
        const error = saveDrafts(app, selected, key, drafts);
        if (error) {
          const group = box.querySelectorAll(".value-entry")[error.index]!;
          group.querySelector(".problem")!.textContent = error.reason;
          const field = group.querySelector("input")!;
          field.setAttribute("aria-invalid", "true");
          field.focus();
          return false;
        }
        draftDrawing = app.drawing;
        draftSelection = app.selection;
        const entries = valueRows(app, selected).find(r => r.key === key)?.entries;
        let index = 0;
        for (const draft of drafts) {
          const saved = draft.text.trim() ? entries?.[index] : undefined;
          Object.assign(draft, draftFor(app.doc, key, saved, index), {marks:draft.marks});
          if (saved) index++;
        }
        dirty = false;
      }
      return true;
    }
    function validControls(): boolean {
      for (const control of controls) if (!control.finish()) { control.field.focus(); return false; }
      return true;
    }
    function finish(focus: boolean): boolean {
      if (!validControls() || !persist()) return false;
      close();
      if (focus) opener.focus();
      return true;
    }
    function entry(draft: Draft, index: number): HTMLElement {
      const group = element("div", "value-entry");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", `${label}, value ${index + 1}`);
      const name = `${label}, value ${index + 1}`, reason = element("p", "note problem");
      if (kind) {
        const initial = draft.text && draft.unit ? {value:draft.text, unit:draft.unit, marks:[]} : undefined;
        const control = unitControl(kind, name, initial, pressureOf(app.doc), value => {
          draft.text = value ? writeValue(value) : "";
          draft.unit = value?.unit;
          dirty = true;
          if (!persist()) return reason.textContent ?? undefined;
        });
        controls.push(control);
        group.append(control.node);
      } else {
        const field = element("input", "field"), pair = element("div", "value-pair");
        field.setAttribute("aria-label", name);
        field.value = draft.text;
        reason.id = `value-problem-${index}`;
        field.setAttribute("aria-describedby", reason.id);
        field.addEventListener("input", () => {
          draft.text = field.value; dirty = true; reason.textContent = ""; field.removeAttribute("aria-invalid");
        });
        pair.append(field);
        group.append(pair);
      }
      reason.setAttribute("role", "alert");
      group.append(reason);
      const checks = element("div", "value-marks");
      for (const mark of marksOf(app.doc)) {
        const check = element("label"), input = element("input");
        input.type = "checkbox";
        input.checked = draft.marks.includes(mark);
        input.addEventListener("change", () => {
          if (!validControls()) { input.checked = draft.marks.includes(mark); return; }
          draft.marks = input.checked ? [...draft.marks, mark] : draft.marks.filter((m) => m !== mark);
          dirty = true;
          if (kind) persist();
        });
        check.append(input, app.doc.extraMarks?.includes(mark) ? mark : mark[0]!.toUpperCase() + mark.slice(1));
        checks.append(check);
      }
      group.append(checks);
      if (row.entries === null && index === 0) return group;
      const remove = button("link", "Remove value");
      remove.setAttribute("aria-label", `Remove ${label.toLowerCase()} value ${index + 1}`);
      remove.addEventListener("click", () => {
        if (!validControls()) return;
        drafts.splice(index, 1);
        dirty = true;
        if (kind) persist();
        if (drafts.length) fill(Math.min(index, drafts.length - 1)); else { controls.length = 0; finish(true); }
      });
      group.append(remove);
      return group;
    }
    function fill(index: number): void {
      rebuilding = true;
      controls.length = 0;
      const add = button("link", drafts.length === 1 ? "Add second value" : "Add another value");
      add.addEventListener("click", () => {
        if (!validControls()) return;
        drafts.push(draftFor(app.doc, key));
        fill(drafts.length - 1);
      });
      box.replaceChildren(...drafts.map(entry), add);
      const field = box.querySelectorAll<HTMLElement>(".value-entry")[index]!.querySelector<HTMLInputElement>(".value-pair input")!;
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
    if (draftDrawing && (draftDrawing !== app.drawing || draftSelection !== app.selection)) cancel();
    if (drawn === app.doc && selection === app.selection) return;
    drawn = app.doc;
    selection = app.selection;
    const rows = valueRows(app);
    const signature = JSON.stringify([app.loads, [...app.selection], rows, app.doc.extraMarks, app.doc.atmosphericPressure]);
    if (signature === last) return;
    last = signature;
    node.hidden = !rows.length;
    // Keep the row buttons in place. Saving one row on pointerdown must let the next row receive its click.
    for (const [index, row] of rows.entries()) {
      let item = list.children[index];
      if (!item) { item = element("li"); list.append(item); }
      let opener = item.querySelector("button");
      if (!opener) { opener = button(""); item.append(opener); }
      const b = opener;
      b.dataset.key = `value ${row.key}`;
      b.setAttribute("aria-expanded", String(!!item.querySelector(".value-edit")));
      const summary = element("span", "value-summary");
      if (!row.shown.length) summary.append(element("small", "muted", row.entries ? "Not set" : "Different values"));
      for (const value of row.shown) {
        const line = element("span", "value-display", value.text);
        line.title = value.text;
        if (value.marks) line.append(element("small", "muted", value.marks));
        summary.append(line);
        if (value.note) summary.append(element("small", "muted", value.note));
      }
      b.replaceChildren(element("span", "value-label", row.label), summary);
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
