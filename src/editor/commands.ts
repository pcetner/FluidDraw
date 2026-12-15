// A command can have alternate keys. Rebinding it replaces all of its keys.
export type Scope = "drawing" | "symbol";
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

type Availability = { child?: boolean; copying?: boolean; review?: boolean };
const page = {child:true,copying:true,review:true};
const browsing = {child:true};
const filesOpen = {child:true,copying:true};
const duringCopy = {copying:true};

function command<I extends string, S extends Scope = "drawing">(id: I, name: string, group: string, keys: string, scope: S = "drawing" as S, when: Availability = {}) {
  const list = keys.split("|");
  return {id, name, group, scope, when, windows:list.map(k => k.replace("Mod+", "Ctrl+")),
    mac:list.map(k => k.replace("Mod+", "Cmd+"))};
}

const edit = "Edit", view = "View", files = "Drawing", states = "System states", symbol = "Symbol editor";
const directions = ["Left", "Right", "Up", "Down"] as const;
export const toolKeys = {select:"V",line:"L",rectangle:"R",circle:"C",arc:"A",polygon:"G",text:"T",port:"P"} as const;
export type Tool = keyof typeof toolKeys;
export const symbolTools = Object.keys(toolKeys) as Tool[];
const numbers = [1,2,3,4,5,6,7,8,9] as const;
export const commands = [
  command("options","Options",view,"Mod+,","drawing",page),
  command("shortcuts","Shortcuts",view,"?","drawing",page),
  command("find","Find in the schematic",view,"Mod+F|Mod+K","drawing",filesOpen),
  command("fit","Fit the drawing",view,"F","drawing",{child:true,review:true}),
  command("library","Show or hide the parts library",view,"P"),
  command("flow","Show or hide the flow",view,"W"),
  command("bars","Show or hide all bars",view,"Mod+\\"),
  command("open","Open a file",files,"Mod+O","drawing",filesOpen),
  command("download","Download the drawing",files,"Mod+S","drawing",filesOpen),
  command("revision","Save a revision",files,"Mod+Alt+S","drawing",page),
  command("child","Open the selected child schematic",files,"Enter","drawing",browsing),
  command("cancel","Cancel the current drawing action",edit,"Escape","drawing",page),
  command("undo","Undo",edit,"Mod+Z","drawing",duringCopy),
  command("redo","Redo",edit,"Mod+Shift+Z|Mod+Y","drawing",duringCopy),
  command("select-all","Select all",edit,"Mod+A"),
  command("copy-parts","Copy the selected parts or sub-schematic",edit,"Mod+C"),
  command("make-section","Make a sub-schematic from the selection",edit,"Mod+G"),
  command("duplicate-section","Duplicate the selected sub-schematic",edit,"Mod+D"),
  command("paste-parts","Paste the parts or sub-schematic",edit,"Mod+V"),
  command("delete","Delete the selection",edit,"Delete|Backspace"),
  command("turn-left","Turn left",edit,"["),
  command("turn-right","Turn right",edit,"]"),
  command("flip-horizontal","Flip left to right",edit,"Shift+H"),
  command("flip-vertical","Flip top to bottom",edit,"Shift+V"),
  command("context","Open the selection menu",edit,"ContextMenu|Shift+F10"),
  command("copy-line-data","Copy line data",edit,"Mod+Shift+C","drawing",duringCopy),
  command("switch","Change the selected part's position",states,"O"),
  command("rename","Rename the open state",states,"F2"),
  command("next-state","Show the next state",states,"Alt+ArrowRight|Alt+ArrowDown","drawing",browsing),
  command("previous-state","Show the previous state",states,"Alt+ArrowLeft|Alt+ArrowUp","drawing",browsing),
  ...numbers.map(n => command(`state-${n}`, "Show state " + n, states, String(n))),
  ...directions.map(d => command(`follow-${d}`, "Go " + d.toLowerCase(), "Follow a connection","Ctrl+Arrow"+d,"drawing",browsing)),
  ...symbolTools.map((t) => command(`tool-${t}`, t[0]!.toUpperCase()+t.slice(1)+" tool",symbol,toolKeys[t], "symbol")),
  command("symbol-save","Save the symbol",symbol,"Mod+S","symbol"),
  command("symbol-undo","Undo a symbol edit",symbol,"Mod+Z","symbol"),
  command("symbol-redo","Redo a symbol edit",symbol,"Mod+Shift+Z|Mod+Y","symbol"),
  command("symbol-duplicate","Duplicate the selection",symbol,"Mod+D","symbol"),
  command("symbol-copy","Copy the selection",symbol,"Mod+C","symbol"),
  command("symbol-paste","Paste the selection",symbol,"Mod+V","symbol"),
  command("symbol-delete","Delete the selection",symbol,"Delete|Backspace","symbol"),
  command("symbol-fit","Fit the symbol",symbol,"F","symbol"),
  command("symbol-finish","Finish the outline",symbol,"Enter","symbol"),
  ...directions.flatMap(d => (["move","step"] as const).map(mode => command(
    `${mode}-${d}`, "Move "+d.toLowerCase()+" by "+(mode==="move"?"1 unit":"10 units"),symbol,
    (mode==="move"?"":"Shift+")+"Arrow"+d,"symbol"))),
] as const;
export type CommandId = typeof commands[number]["id"];
export type Command = typeof commands[number];
export type Bindings = Partial<Record<CommandId, readonly string[]>>;
export const byCommand = new Map<CommandId, Command>(commands.map(c => [c.id,c]));
export function keysFor(id: CommandId, bindings: Bindings, mac = isMac): readonly string[] {
  return bindings[id] ?? byCommand.get(id)![mac ? "mac" : "windows"];
}

export const fixedGroups = {
  "Fields and menus": [
    ["Accept a field or choose a menu item","Enter"], ["Close a window or cancel a field","Escape"],
    ["Move between controls","Tab / Shift+Tab"], ["Move through a menu","ArrowUp / ArrowDown / Home / End"],
    ["Move between state tabs","ArrowLeft / ArrowRight"], ["Move through Find results","ArrowUp / ArrowDown"],
    ["Open the marked result","Enter"], ["Choose a button or a parent connection","Enter / Space"],
    ["Choose a tank shape","Arrow keys / Home / End"], ["Move through menu choices","Left arrow / Right arrow"],
  ],
  Mouse: [
    ["Move a part","Drag"], ["Draw a line","Drag from a port"], ["Connect two dots","Click each dot"],
    ["Connect a loose end","Drag the amber dot"], ["Move a bend","Drag a line segment"],
    ["Edit note text","Double-click a note"], ["Go to the matching connector","Double-click a connector"],
    ["Restore the automatic route","Double-click a line"], ["Change position or open a child schematic","Double-click a part"],
    ["Open the state menu","Click the open state or right-click a state"],
    ["Add to the selection","Shift+click"], ["Select with a box","Shift+drag"], ["Open the selection menu","Right-click"],
    ["Pan the drawing","Drag the page or middle-drag"], ["Pan sideways","Shift+wheel"], ["Zoom","Wheel"],
    ["Reverse snapping during a drag","Hold Alt"], ["Pan the symbol grid","Space+drag or middle-drag"],
    ["Keep a symbol tool active","Shift+click or double-click its button"], ["Suspend symbol snapping","Hold Alt"], ["Finish a symbol outline","Double-click"],
  ],
} as const;

type Key = Pick<KeyboardEvent,"key"|"ctrlKey"|"metaKey"|"altKey"|"shiftKey"> & Partial<Pick<KeyboardEvent,"code"|"getModifierState">>;
export function chord(e: Key): string {
  if (e.getModifierState?.("AltGraph")) return "";
  let k = e.key;
  if (e.altKey && !/^[a-z]$/i.test(k) && e.code?.startsWith("Key")) k = e.code.slice(3);
  if (k.length === 1) k = k.toUpperCase();
  if (k === " ") k = "Space";
  // A printed punctuation mark already includes the Shift needed to type it.
  return [e.ctrlKey && "Ctrl",e.metaKey && "Cmd",e.altKey && "Alt",
    e.shiftKey && !/^[^A-Z0-9]$/.test(k) && "Shift",k].filter(Boolean).join("+");
}

export function refusedKey(key: string, command?: Command): string | undefined {
  if (key === "Escape" && command?.id === "cancel") return;
  if (key === "Space" && command?.scope === "symbol") return "Space pans the symbol grid.";
  if (/^(Ctrl|Cmd)\+(Shift\+)?[WTN]$|^Cmd\+Q$|^Alt\+F4$/.test(key)) return "The browser uses this shortcut for tabs or windows.";
  if (/^(?:Shift\+)?Tab$|(?:^|\+)Escape$/.test(key)) return "This key is used to navigate or cancel.";
  if (!/^(Ctrl\+)?(Cmd\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|[^\w\s]|F([1-9]|1\d|2[0-4])|Arrow(Up|Down|Left|Right)|Backspace|Delete|Enter|Home|End|PageUp|PageDown|Insert|Space|ContextMenu)$/.test(key))
    return "Choose a letter, number, function key, or navigation key.";
}

export function commandFor(scope: Scope, key: string, bindings: Bindings, mac = isMac): Command | undefined {
  return commands.find(c => c.scope === scope && keysFor(c.id,bindings,mac).includes(key));
}
