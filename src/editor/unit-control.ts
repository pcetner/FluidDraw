import { defaultUnit, options } from "./options";
import { commonUnits, convertValue, isFeetAndInches, isRange, readValue, unitGroup, unitsFor, writeValue } from "../core/units";
import type { UnitId, UnitValue, ValueKind } from "../core/units";
import { button, element } from "./dom";

let nextId = 0;

/** The field keeps its draft until the drawing accepts the number and unit together. */
export function unitControl(kind: ValueKind, label: string, initial: UnitValue | undefined, atmosphere: number,
  save: (value: UnitValue | undefined) => string | undefined,
  parse = (text: string, unit: UnitId) => readValue(text,kind,unit,atmosphere)) {
  const node = element("div", "unit-control"), pair = element("div", "value-pair unit-pair");
  node.dataset.unitSystem = options.get().units;
  const field = element("input", "field"), select = element("select", "field");
  const message = element("p", "note unit-message");
  message.id = `unit-message-${++nextId}`;
  message.setAttribute("role", "status");
  field.id = `unit-number-${nextId}`;
  const upper = isRange(kind) ? element("input","field") : undefined;
  field.setAttribute("aria-label", upper ? label+" from" : label);
  if (upper) {
    upper.setAttribute("aria-label",label+" to");
    field.placeholder = "From";
    upper.placeholder = "To";
  }
  const inputs = upper ? [field,upper] : [field];
  const typed = () => upper && (field.value || upper.value) ? field.value+" to "+upper.value : field.value;
  select.setAttribute("aria-label", "Unit for " + label.toLowerCase());
  for (const control of [...inputs, select]) control.setAttribute("aria-describedby", message.id);
  pair.append(field);
  if (upper) pair.append(element("span","range-to","to"),upper);
  pair.append(select);
  node.append(pair, message);
  const units = unitsFor(kind), common = commonUnits[kind];
  const memory = unitGroup(kind);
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
    select.disabled = isFeetAndInches(field.value) && (kind === "length" || kind === "head" || kind === "bore");
  }
  function feedback(reason = ""): void {
    message.textContent = reason;
    pair.classList.toggle("invalid", !!reason);
    for (const input of inputs) input.setAttribute("aria-invalid", String(!!reason));
    select.setAttribute("aria-invalid", String(!!reason));
  }
  function restore(): void {
    dirty = false;
    const text = saved?.value ?? "";
    field.value = upper ? text.split(" to ")[0]! : text;
    if (upper) upper.value = text.split(" to ")[1] ?? "";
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
    if (!typed().trim()) return accept(undefined, id);
    const parsed = parse(typed(),id);
    if (!parsed.ok) { feedback(parsed.reason); return false; }
    if (typed().includes("[")) { feedback("Enter only the number and its unit here."); return false; }
    return accept(parsed.value, parsed.value.unit);
  }
  restore();
  for (const input of inputs) input.addEventListener("input", () => {
    dirty = true;
    select.disabled = isFeetAndInches(field.value) && (kind === "length" || kind === "head" || kind === "bore");
    feedback();
  });
  for (const input of inputs) input.addEventListener("blur", event => {
    if (upper && inputs.includes(event.relatedTarget as HTMLInputElement)) return;
    if (!(event.relatedTarget instanceof Node && message.contains(event.relatedTarget))) finish();
  });
  select.addEventListener("change", () => {
    const id = select.value as UnitId;
    const from = saved && saved.value === typed() ? saved : undefined;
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
    } else if (e.key === "Enter" && inputs.includes(e.target as HTMLInputElement)) {
      e.preventDefault(); e.stopPropagation(); finish();
    } else if (e.target === select && e.key === "Enter") e.stopPropagation();
  });
  return {node, field, finish};
}
