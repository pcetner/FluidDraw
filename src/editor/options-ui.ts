import { chord, commands, fixedGroups, isMac, keysFor, refusedKey } from "./commands";
import type { Bindings, Command, CommandId } from "./commands";
import { button, element } from "./dom";
import { keyText, options } from "./options";
import type { Options } from "./options";
import { openWindow } from "./overlay-ui";

function action(label: string, run: () => void, css = "btn") {
  const node = button(css,label);
  node.addEventListener("click",run);
  return node;
}

function shortcutList(edit: boolean) {
  const node = element("div","shortcut-list"), search = element("input","field shortcut-search");
  search.type = "search";
  search.placeholder = "Search shortcuts";
  search.setAttribute("aria-label",search.placeholder);
  const rows = element("div","shortcut-results"), message = element("div","shortcut-feedback");
  message.setAttribute("role","status");
  if (!edit) {
    rows.tabIndex = 0;
    rows.setAttribute("role","region"); rows.setAttribute("aria-label","Shortcut list");
  }
  node.append(search, message, rows);
  let recording: Command | undefined, pending: Command | undefined;
  const focusKey = (id: CommandId) => (rows.querySelector<HTMLButtonElement>('[data-bind="'+id+'"]') ?? search).focus();
  function cancel() {
    const id = recording?.id ?? pending?.id;
    recording = pending = undefined;
    message.replaceChildren();
    draw();
    if (id) focusKey(id);
  }
  function assign(c: Command, keys: readonly string[], reset = false) {
    const old = options.get().bindings;
    const conflicts = commands.filter(other => other.id !== c.id && other.scope === c.scope &&
      keysFor(other.id,old).some(k => keys.includes(k)));
    const apply = () => {
      const next = {...old};
      for (const other of conflicts) next[other.id] = [];
      if (reset) delete next[c.id]; else next[c.id] = keys;
      recording = pending = undefined;
      options.set({bindings:next});
      message.textContent = c.name+" uses "+(keyText(c.id) || "no shortcut")+".";
      draw();
      focusKey(c.id);
    };
    recording = undefined;
    if (!conflicts.length) { apply(); return; }
    pending = c;
    const accept = action("Use it here",apply), back = action("Cancel",cancel);
    message.replaceChildren(element("p","",conflicts.length === 1 ? conflicts[0]!.name+" already uses this shortcut." : conflicts.map(other => other.name).join(" and ")+" already use these shortcuts."),accept,back);
    draw();
    back.focus();
  }
  function start(c: Command) {
    pending = undefined;
    recording = c;
    const mod = isMac ? "Cmd" : "Ctrl";
    message.textContent = "Press the new keys. Escape cancels. The browser reserves "+mod+"+W, "+mod+"+T, and "+mod+"+N.";
    draw(); focusKey(c.id);
  }
  function draw() {
    const query = search.value.trim().toLowerCase(), groups = new Map<string,HTMLElement>();
    rows.replaceChildren();
    function row(group: string, name: string, keys: string, c?: Command) {
      if (!(group+" "+name+" "+keys).toLowerCase().includes(query)) return;
      let section = groups.get(group);
      if (!section) {
        section = element("section"); section.append(element("h4","",group));
        groups.set(group,section); rows.append(section);
      }
      const line = element("div","shortcut-row");
      const caption = element(edit && c ? "label" : "span","",name);
      line.append(caption);
      if (c) line.dataset.command = c.id;
      if (edit && c) {
        const change = action(recording === c ? "Press keys…" : keys,() => start(c),"btn binding");
        change.dataset.bind = c.id;
        change.id = "binding-"+c.id;
        caption.setAttribute("for",change.id);
        change.setAttribute("aria-description","Current shortcut is "+keys+".");
        change.setAttribute("aria-label","Change shortcut for "+name);
        const reset = action("Reset",() => assign(c,keysFor(c.id,{}),true),"text");
        reset.disabled = options.get().bindings[c.id] === undefined;
        reset.setAttribute("aria-label","Reset shortcut for "+name);
        line.append(change,reset);
      } else line.append(element("kbd","",keys));
      section.append(line);
    }
    for (const c of commands) row(c.group,c.name,keyText(c.id) || "None",c);
    if (!edit) for (const [group,items] of Object.entries(fixedGroups))
      for (const [name,keys] of items) row(group === "Mouse" ? group : group+" (fixed)",name,keys);
    if (!groups.size) rows.append(element("p","note","No matching shortcuts."));
  }
  if (edit) {
    const resetAll = action("Reset all shortcuts",() => {
      const before: Bindings = options.get().bindings;
      recording = pending = undefined;
      options.set({bindings:{}});
      draw();
      const undo = action("Undo",() => {
        options.set({bindings:before}); message.textContent = "Your shortcuts were restored."; draw(); resetAll.focus();
      });
      message.replaceChildren(element("p","","All shortcuts use their default keys."),undo);
      undo.focus();
    });
    const tools = element("div","shortcut-tools"); tools.append(search,resetAll); node.prepend(tools);
  }
  node.addEventListener("keydown",e => {
    if (!recording && !(pending && e.key === "Escape")) return;
    if (recording && e.target !== rows.querySelector('[data-bind="'+recording.id+'"]')) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === "Escape") { cancel(); return; }
    if (!recording || ["Control","Shift","Meta","Alt"].includes(e.key)) return;
    const key = chord(e), why = refusedKey(key,recording);
    if (why) { message.textContent = why+" Press other keys or Escape."; return; }
    assign(recording,[key]);
  },true);
  search.addEventListener("input",() => { recording = pending = undefined; message.replaceChildren(); draw(); });
  draw();
  return {node,search};
}

function closeOnEscape(win: ReturnType<typeof openWindow>) {
  win.node.addEventListener("keydown",e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); win.close(); }
  });
}
export function openShortcuts() {
  const list = shortcutList(false);
  const win = openWindow({title:"Shortcuts",width:570,body:[list.node]});
  win.node.classList.add("shortcut-window"); closeOnEscape(win);
  list.search.focus();
}

export function openOptions() {
  const general = element("div","options-general"), content = element("div","options-content");
  function section(name: string) {
    const s = element("section"); s.append(element("h4","",name)); general.append(s); return s;
  }
  function field(section: HTMLElement, name: string, control: HTMLElement) {
    control.setAttribute("aria-label",name);
    const label = element("label","option-row"); label.append(element("span","",name),control); section.append(label); return label;
  }
  function select<K extends "theme"|"animation"|"labels"|"units">(section: HTMLElement, name: string, key: K,
    choices: readonly (readonly [Options[K],string])[]) {
    const box = element("select","field");
    for (const [value,label] of choices) { const item = element("option","",label); item.value=value; box.append(item); }
    box.value = options.get()[key];
    box.onchange = () => options.set({[key]:box.value});
    field(section,name,box); return box;
  }
  const appearance = section("Appearance");
  const theme = select(appearance,"Theme","theme",[["dark","Dark"],["light","Light"],["system","Follow the system"],["time","Follow the time"]]);
  const times = element("div","option-times");
  appearance.append(times);
  for (const [key,label] of [["lightAt","Light starts at"],["darkAt","Dark starts at"]] as const) {
    const input = element("input","field"); input.type="time"; input.value=options.get()[key];
    input.onchange = () => { options.set({[key]:input.value}); input.value = options.get()[key]; };
    field(times,label,input);
  }
  const showTimes = () => { times.hidden = theme.value !== "time"; };
  showTimes(); theme.addEventListener("change",showTimes);
  select(appearance,"Label size","labels",[["small","Small"],["normal","Normal"],["large","Large"]]);
  select(appearance,"Animation speed","animation",[["normal","Normal"],["fast","Fast"],["off","Off"]]);
  appearance.append(element("p","note","Animations stop when your system requests reduced motion."));
  const drawing = section("Drawing");
  for (const [key,label] of [["grid","Show the grid"],["snap","Snap to the grid"],["names","Show part names"],["flowView","Show flow"]] as const) {
    const check = element("input"); check.type="checkbox"; check.checked=options.get()[key];
    check.onchange = () => options.set({[key]:check.checked}); field(drawing,label,check);
  }
  select(drawing,"Units for new values","units",[["last","Last used"],["US","US customary"],["metric","Metric"]]);
  const nav = element("nav","option-nav"); nav.setAttribute("aria-label","Options sections");
  const win = openWindow({title:"Options",width:570,body:[nav,content]});
  win.node.classList.add("options-window"); closeOnEscape(win);
  const page = action("General",() => show(false),"text"), keys = action("Shortcuts",() => show(true),"text");
  nav.append(page,keys);
  function show(edit: boolean) {
    page.setAttribute("aria-pressed",String(!edit)); keys.setAttribute("aria-pressed",String(edit));
    const list = edit ? shortcutList(true) : undefined;
    content.replaceChildren(list?.node ?? general);
    if (list) list.search.focus();
  }
  show(false); page.focus();
}
