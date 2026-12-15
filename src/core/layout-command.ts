import type { Document } from "./model";
import type { Names } from "./names";
import { arrange } from "./layout-arrange";
import { LayoutMeasurement, layoutMessage } from "./layout-score";
import { tidy } from "./layout-tidy";

export type LayoutMode = "tidy" | "arrange";

export function runLayout(doc: Document,mode: LayoutMode = "tidy",selected?: ReadonlySet<string>,names?: Names) {
  const unchanged = mode==="tidy" ? "The layout is already tidy." : "Kept the current arrangement.";
  if (!doc.parts.length || selected?.size===0) return {doc,message:unchanged};
  const measured = new LayoutMeasurement(doc,names), before = {...measured.score};
  const result = mode==="arrange" ? arrange(doc,measured,selected,names) : tidy(doc,measured,selected,names);
  const message = result.doc===doc ? unchanged : mode==="arrange" ? "Arranged the layout." : layoutMessage(before,result.score);
  return {doc:result.doc,message};
}
