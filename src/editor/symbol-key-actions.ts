import type { Vec } from "../core/model";
import { chord, commandFor } from "./commands";
import type { Command as Entry, Tool } from "./commands";
import { options } from "./options";

export type { Tool } from "./commands";
export { toolKeys } from "./commands";
type Key = Pick<KeyboardEvent,"key"|"ctrlKey"|"metaKey"|"altKey"|"shiftKey">;
type Command = Tool | "save" | "ignore" | "undo" | "redo" | "duplicate" | "copy" | "paste" |
  "snapOff" | "pan" | "finish" | "delete" | "fit" | {move:Vec};


type SymbolId = Extract<Entry,{scope:"symbol"}>["id"];
const actions = {
  "symbol-save":"save", "symbol-undo":"undo", "symbol-redo":"redo", "symbol-duplicate":"duplicate",
  "symbol-copy":"copy", "symbol-paste":"paste", "symbol-delete":"delete", "symbol-fit":"fit", "symbol-finish":"finish",
} as const satisfies Record<Extract<SymbolId,`symbol-${string}`>,Command>;
const arrows: Record<string,Vec> = {Left:[-1,0],Right:[1,0],Up:[0,-1],Down:[0,1]};

export function symbolShortcut(e: Key, target: "field" | "button" | "canvas"): Command | null {
  const key = chord(e);
  const c = commandFor("symbol",key,options.get().bindings);
  if (c?.id === "symbol-save" && (target !== "field" || e.ctrlKey || e.metaKey)) return "save";
  if (!c && ["Ctrl+O","Cmd+O"].includes(key)) return "ignore";
  if (target === "field") return null;
  if (e.key === "Alt") return "snapOff";
  if (target === "canvas" && key === "Space") return "pan";
  if (!c || c.scope !== "symbol") return null;
  if (target !== "canvas" && ["Enter","Space"].includes(key)) return null;
  if (Object.hasOwn(actions,c.id)) {
    if (c.id === "symbol-finish" && target !== "canvas") return null;
    return actions[c.id as keyof typeof actions];
  }
  const [prefix,name] = c.id.split("-");
  if (prefix === "tool") return name as Tool;
  if (prefix === "move" || prefix === "step") {
    if (target !== "canvas") return null;
    const delta = arrows[name!]!, step = prefix === "step" ? 10 : 1;
    return {move:[delta[0]*step,delta[1]*step]};
  }
  return null;
}
