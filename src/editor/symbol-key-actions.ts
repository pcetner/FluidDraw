import type { Vec } from "../core/model";

export const toolKeys = {select:"V",line:"L",rectangle:"R",circle:"C",arc:"A",polygon:"G",text:"T",port:"P"} as const;
export type Tool = keyof typeof toolKeys;
type Key = Pick<KeyboardEvent,"key"|"ctrlKey"|"metaKey"|"altKey"|"shiftKey">;
type Command = Tool | "save" | "ignore" | "undo" | "redo" | "duplicate" | "copy" | "paste" |
  "snapOff" | "pan" | "finish" | "delete" | "fit" | {move:Vec};

const arrows: Record<string,Vec> = {arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]};

/** Unhandled keys retain their native behavior inside the modal, including editing text and activating buttons. */
export function symbolShortcut(e: Key, target: "field" | "button" | "canvas"): Command | null {
  const key = e.key.toLowerCase(), command = e.ctrlKey || e.metaKey;
  if (command && key === "s") return "save";
  if (command && key === "o") return "ignore";
  if (target === "field") return null;
  if (key === "alt") return "snapOff";
  if (e.altKey) return null;
  if (command) {
    switch (key) {
      case "z": return e.shiftKey ? "redo" : "undo";
      case "y": return "redo";
      case "c": return "copy";
      case "v": return "paste";
      case "d": return "duplicate";
      default: return null;
    }
  }
  if (key === "delete" || key === "backspace") return "delete";
  if (key === "f") return "fit";
  if (target === "canvas") {
    if (key === " ") return "pan";
    if (key === "enter") return "finish";
    const arrow = arrows[key];
    if (arrow) {
      const step = e.shiftKey ? 10 : 1;
      return {move:[arrow[0]*step,arrow[1]*step]};
    }
  }
  return (Object.keys(toolKeys) as Tool[]).find(tool => toolKeys[tool].toLowerCase() === key) ?? null;
}
