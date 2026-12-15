// What a change of the lines did to their typed values, as sentences for a
// person or for a program.

import type { LineJoin } from "./edit";
import type { Document } from "./model";
import { isJunctionEnd, isPortEnd } from "./model";
import type { ValueEntry } from "./values";
import { fieldLabel, LINE_FIELDS } from "./values";

export const sameValue = (a: ValueEntry, b: ValueEntry): boolean =>
  a.value === b.value && a.marks.length === b.marks.length && a.marks.every((mark) => b.marks.includes(mark));

export function joinMessage(joins: readonly LineJoin[]): string {
  const lost = new Set<string>();
  for (const { first, second, result } of joins) {
    for (const line of [first, second]) for (const key of LINE_FIELDS) {
      const kept = result?.[key];
      if (kept === line[key]) continue;
      for (const entry of line[key] ?? []) {
        if (kept?.some((other) => sameValue(entry, other))) continue;
        const marks = entry.marks.length ? ` (${entry.marks.join(", ")})` : "";
        lost.add(`${fieldLabel(key).toLowerCase()} ${entry.value}${marks}`);
      }
    }
  }
  return lost.size ? `Joining lines removed ${[...lost].join(", ")}.` : "";
}

/** Both split paths insert the new half directly after the surviving half. This also covers a reconnect that joins and then splits. */
export function splitMessage(before: Document, after: Document): string {
  if (before.lines === after.lines) return "";
  const old = new Map(before.lines.map((line) => [line.id, line]));
  if (!after.lines.some((l) => !old.has(l.id))) return "";
  const notes: string[] = [];
  for (const [index, first] of after.lines.entries()) {
    const was = old.get(first.id), second = after.lines[index + 1];
    if (!was || was.to === first.to || !second || old.has(second.id)) continue;
    const join = first.to;
    if (!(isJunctionEnd(join) && isJunctionEnd(second.from) && join.junction === second.from.junction
      || isPortEnd(join) && isPortEnd(second.from) && join.part === second.from.part)) continue;
    if (was.length) notes.push(`The line is now two lines, so FluidDraw removed its length (${was.length.map((e) => e.value).join(", ")}).`);
    const measured = LINE_FIELDS.filter((key) => key !== "length").flatMap((key) =>
      (first[key] ?? []).filter((e) => e.marks.includes("measured")).map((e) => `${fieldLabel(key).toLowerCase()} ${e.value}`));
    if (measured.length) notes.push(`Only the first half kept the measured ${measured.join(", ")}.`);
  }
  return notes.join(" ");
}
