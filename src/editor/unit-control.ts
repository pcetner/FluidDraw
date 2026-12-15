import { defaultUnit, options } from "./options";
import { commonUnits, convertValue, isFeetAndInches, readValue, unitsFor, writeValue } from "../core/units";
import type { UnitId, UnitValue, ValueKind } from "../core/units";
import { button, element } from "./dom";

let nextId = 0;

/** The field keeps its draft until the drawing accepts the number and unit together. */
export function unitControl(kind: ValueKind, label: string, initial: UnitValue | undefined, atmosphere: number,
  save: (value: UnitValue | undefined) => string | undefined) {
  const node = element("div", "unit-control"), pair = element("div", "value-pair unit-pair");
  node.dataset.unitSystem = options.get().units;
  const field = element("input", "field"), select = element("select", "field");
  const message = element("p", "note unit-message");
  message.id = `unit-message-${++nextId}`;
  message.setAttribute("role", "status");
  field.id = `unit-number-${nextId}`;
  field.setAttribute("aria-label", label);
  select.setAttribute("aria-label", "Unit for " + label.toLowerCase());
  for (const control of [field, select]) control.setAttribute("aria-describedby", message.id);
  pair.append(field, select);
  node.append(pair, message);
  const units = unitsFor(kind), common = commonUnits[kind];
  const memory = kind === "pressureRating" ? "pressure" : kind;
  let saved = initial, savedUnit = initial?.unit ?? defaultUnit(kind);
  let dirty = false;

  function showUnit(id: UnitId): void {
    const choices = common.includes(id) ? common : [...common, id];
    select.replaceChildren(...choices.map(u => {
      const option = element("option", "", units.find(item => item.id === u)!.label);
      option.value = u;
      return option;
    }));
    select.value = id;
    select.disabled = kind === "length" && isFeetAndInches(field.value);
  }
  function feedback(reason = ""): void {
    message.textContent = reason;
    pair.classList.toggle("invalid", !!reason);
    field.setAttribute("aria-invalid", String(!!reason));
    select.setAttribute("aria-invalid", String(!!reason));
  }
  function restore(): void {
    dirty = false;
    field.value = saved?.value ?? "";
    showUnit(savedUnit);
    feedback();
    node.dataset.saved = saved ? writeValue(saved) : "";
  }
  function accept(value: UnitValue | undefined, id: UnitId): boolean {
    const why = (saved || value) && save(value);
    if (why) { feedback(why); return false; }
    saved = value;
    savedUnit = id;
    if (options.get().lastUnits[memory] !== id) options.set({lastUnits:{...options.get().lastUnits,[memory]:id}});
    restore();
    return true;
  }
  function finish(): boolean {
    if (!dirty) return true;
    const id = select.value as UnitId;
    if (!field.value.trim()) return accept(undefined, id);
    const parsed = readValue(field.value, kind, id, atmosphere);
    if (!parsed.ok) { feedback(parsed.reason); return false; }
    if (field.value.includes("[")) { feedback("Enter only the number and its unit here."); return false; }
    return accept(parsed.value, parsed.value.unit);
  }
  restore();
  field.addEventListener("input", () => {
    dirty = true;
    select.disabled = kind === "length" && isFeetAndInches(field.value);
    feedback();
  });
  field.addEventListener("blur", event => {
    if (!(event.relatedTarget instanceof Node && message.contains(event.relatedTarget))) finish();
  });
  select.addEventListener("change", () => {
    const id = select.value as UnitId;
    const from = saved && saved.value === field.value ? saved : undefined;
    const converted = from && convertValue(kind, from, id, atmosphere);
    dirty = true;
    const valid = finish();
    if (!from) return;
    const offer = element("span", "unit-offer", valid ? `The number is still ${from.value}.` : "");
    if (converted) {
      const convert = button("link", `Convert ${writeValue(from)} to ${writeValue(converted)}`);
      convert.addEventListener("click", () => { if (accept(converted, id)) field.focus(); });
      offer.append(" ", convert);
    }
    message.append(offer);
  });
  node.addEventListener("keydown", e => {
    if (e.key === "Escape" && (dirty || message.textContent)) {
      e.preventDefault(); e.stopPropagation(); restore(); field.focus();
    } else if (e.key === "Enter" && e.target === field) {
      e.preventDefault(); e.stopPropagation(); finish();
    } else if (e.target === select && e.key === "Enter") e.stopPropagation();
  });
  return {node, field, finish};
}
