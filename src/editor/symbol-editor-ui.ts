import { symbolTools } from "./commands";
import { keyHint } from "./options";
import "./symbol-editor.css";
import { partType } from "../core/parts";
import type { App } from "./app";
import { button, element, inTextField } from "./dom";
import { iconButton } from "./icons";
import { openWindow } from "./overlay-ui";
import type { Win } from "./overlay-ui";
import { symbolBoard } from "./symbol-board-ui";
import { symbolPanel } from "./symbol-panel-ui";
import { keepSymbol, mySymbolsStore } from "./my-symbols-actions";
import { importPicture, PICTURE_BYTES } from "./svg-import-actions";
import { SymbolTools } from "./symbol-tool-actions";
import type { SymbolClipboard } from "./symbol-tool-actions";
import { symbolShortcut } from "./symbol-key-actions";
import type { Tool } from "./symbol-key-actions";
import { changeReport, saveDraft, startDraft, symbolChecks } from "./symbol-type-actions";
import type { EditMode } from "./symbol-type-actions";

const clipboard: SymbolClipboard = {content:null};

export function editSymbol(app: App, source: string | undefined, returned: (message?: string, changes?: readonly string[]) => void) {
  const root = element("dialog","symbol-editor");
  root.setAttribute("aria-label","Symbol editor");
  const sourceName = source && partType(source,app.doc).name;
  document.body.append(root);
  try { root.showModal(); } catch (error) { root.remove(); throw error; }
  let modal: Win | null = null, dispose = () => {}, saving = false;
  const opened = app.loads;
  const dismiss = (message?: string, changes?: readonly string[]) => { dispose(); root.close(); root.remove(); returned(message,changes); };
  root.addEventListener("keyup",e => e.stopPropagation());
  root.addEventListener("wheel",e=>{
    if (e.ctrlKey) e.preventDefault();
    e.stopPropagation();
  },{passive:false});
  for (const event of ["pointerdown","pointermove","pointerup","pointercancel","pointerover","pointerout",
    "pointerenter","pointerleave","pointerrawupdate","gotpointercapture","lostpointercapture",
    "touchstart","touchmove","touchend","touchcancel","click","dblclick","contextmenu"])
    root.addEventListener(event,e=>e.stopPropagation());
  for (const event of ["dragenter","dragleave","dragover","drop","gesturestart","gesturechange","gestureend"])
    root.addEventListener(event,e => { e.preventDefault(); e.stopPropagation(); },{passive:false});
  const closeModal = () => { modal?.close(); };
  root.addEventListener("cancel",e => { e.preventDefault(); if (modal) closeModal(); else escape(); });
  let escape = dismiss;
  root.addEventListener("keydown",e => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (!saving) { if (modal) closeModal(); else escape(); }
    } else if (modal && (e.ctrlKey || e.metaKey) && ["s","o"].includes(e.key.toLowerCase())) e.preventDefault();
  });

  function begin(mode: EditMode) {
    const id = mode === "new" || mode === "copy" ? "symbol-" + crypto.getRandomValues(new Uint32Array(2)).join("-") : undefined;
    const draft = startDraft(app.drawing,mode,source,id), edit = new SymbolTools(draft,clipboard);
    const title = element("h2"), scope = element("span","muted scope");
    const count = app.doc.parts.filter(p=>p.type===source).length;
    scope.textContent = mode === "own" ? `${count} ${count===1?"part uses":"parts use"} this type in this drawing.` :
      edit.locked ? "Only this drawing’s current symbol style changes." : "New part type for this drawing.";
    const undo = iconButton("undo",keyHint("symbol-undo","Undo")), redo = iconButton("redo",keyHint("symbol-redo","Redo"));
    const cancel = button("btn","Cancel"), save = button("btn main","Save symbol");
    save.setAttribute("aria-describedby","symbol-checks");
    const header = element("header");
    header.append(title,scope,element("span","grow"),undo,redo,cancel,save);
    const rail = element("nav","symbol-tools");
    rail.setAttribute("aria-label","Drawing tools");
    const buttons = new Map<Tool,HTMLButtonElement>();
    const board = symbolBoard(edit,textPlaced => {
      refresh();
      if (textPlaced) {
        const field = panel.node.querySelector<HTMLInputElement>('[data-key="Text"]');
        field?.focus(); field?.select();
      }
    });
    function choose(tool: Tool, repeat = false) { edit.finish(); edit.choose(tool,repeat); refresh(); board.canvas.focus(); }
    for (const tool of symbolTools) {
      const name = tool[0]!.toUpperCase()+tool.slice(1), help = keyHint(`tool-${tool}`,name);
      const item = iconButton(tool,help);
      item.disabled = tool==="port" && edit.locked;
      item.addEventListener("click",e=>choose(tool,e.shiftKey || e.detail >= 2)); buttons.set(tool,item); rail.append(item);
    }
    const picker = element("input");
    picker.type = "file"; picker.accept = ".svg,image/svg+xml"; picker.hidden = true;
    picker.setAttribute("aria-label","Choose a Scalable Vector Graphics file");
    const panel = symbolPanel(edit,app.drawing,refresh,validate,()=>picker.click());
    const message = panel.message;
    picker.addEventListener("change",async () => {
      const file = picker.files?.[0]; picker.value = "";
      if (!file) return;
      try {
        if (file.size > PICTURE_BYTES) throw new Error("Choose a picture of 256 kilobytes or less.");
        const data = await file.text();
        if (!root.open || saving) return;
        const pic = importPicture(data,edit.type.bounds), before = edit.type;
        edit.choose("select");
        edit.change({ ...before,shapes:[...before.shapes,...pic.shapes] });
        edit.picked = { shapes:pic.shapes.map((_,i)=>before.shapes.length+i),ports:[] };
        message.textContent = [`Added ${pic.shapes.length} ${pic.shapes.length===1?"shape":"shapes"} from the picture.`,...pic.notes].join(" ");
        refresh();
      } catch (error) { message.textContent = (error as Error).message; }
      panel.scroll.scrollTop = 0;
    });
    root.replaceChildren(header,rail,board.node,panel.node,picker);
    function validate(issues = symbolChecks(app.drawing,draft,edit.forSave,edit.renamedPorts)) {
      const error = panel.fieldError ?? issues.find(i=>i.error);
      save.disabled = !!error || saving;
      save.title = error?.text ?? keyHint("symbol-save","Save the symbol to the drawing");
    }
    function refresh(fields = true) {
      title.textContent = edit.type.name || "New symbol";
      undo.disabled = !edit.history.canUndo; redo.disabled = !edit.history.canRedo;
      for (const [tool,node] of buttons) {
        node.setAttribute("aria-pressed",String(tool===edit.tool));
        if (tool === "port") {
          node.disabled = !!edit.portToolProblem;
          node.title = keyHint("tool-port","Port") + (edit.portToolProblem ? ". "+edit.portToolProblem : "");
        }
      }
      if (fields) panel.renderFields();
      else panel.updateLabels();
      const issues = symbolChecks(app.drawing,draft,edit.forSave,edit.renamedPorts);
      validate(issues);
      panel.renderChecks(issues);
      panel.renderPreview(); board.positions(); board.draw();
    }
    async function commit() {
      if (saving || save.disabled) return;
      if (app.loads !== opened) { message.textContent = "The open drawing changed. Cancel and reopen the symbol."; return; }
      try {
        const type = edit.forSave;
        const result = saveDraft(app.drawing,draft,type,edit.renamedPorts);
        const [summary,...changes] = changeReport(app.drawing,draft,type,result.changes);
        saving = true;
        // Freeze the draft until both the drawing and any requested browser copy have been handled.
        for (const child of [header,rail,board.node,panel.node]) child.inert = true;
        root.focus();
        await app.commitDrawing(result.drawing);
        let storage = "";
        if (panel.keep) {
          try {
            storage = " "+await keepSymbol(mySymbolsStore,type);
            document.dispatchEvent(new Event("my-symbols-changed"));
          }
          catch (error) { storage = " "+(error as Error).message; }
        }
        const note = summary + storage;
        dismiss(note,changes);
        if (app.loads === opened && (mode === "new" || mode === "copy"))
          document.dispatchEvent(new CustomEvent("symbol-added",{ detail:edit.type.id }));
        app.message(note,changes);
      } catch (error) {
        for (const child of [header,rail,board.node,panel.node]) child.inert = false;
        saving = false;
        message.textContent = (error as Error).message; refresh();
      }
    }
    const hasChanges = () => edit.dirty || edit.points.length > 0 || !!panel.fieldError || edit.preview !== null || panel.keep;
    app.symbolHasChanges = hasChanges;
    const leave = () => {
      if (saving) return;
      if (!hasChanges()) { dismiss(); return; }
      const discard = button("btn","Discard"), keep = button("btn main","Keep editing");
      discard.addEventListener("click",() => { closeModal(); dismiss(); });
      keep.addEventListener("click",closeModal);
      modal = openWindow({ parent:root,title:"Discard the changes to this symbol?",width:390,body:[],footer:[discard,keep],closed:()=>{modal=null;} });
    };
    escape = () => { if (board.panning || edit.escape()) { board.cancel(); refresh(); } else leave(); };
    save.addEventListener("click",()=>void commit()); cancel.addEventListener("click",leave);
    undo.addEventListener("click",()=>{ edit.undo(); refresh(); }); redo.addEventListener("click",()=>{ edit.undo(true); refresh(); });
    root.addEventListener("keydown",e => {
      if (modal || e.defaultPrevented || saving) return;
      const target = inTextField(e.target) ? "field" : e.target instanceof Element && e.target.closest("button,summary") ? "button" : "canvas";
      const action = symbolShortcut(e,target);
      if (!action) return;
      e.preventDefault();
      if (typeof action === "object") edit.nudge(action.move);
      else switch (action) {
        case "ignore": return;
        case "save": if (!e.repeat) void commit(); return;
        case "undo": case "redo": edit.undo(action==="redo"); break;
        case "duplicate": edit.duplicate(); break;
        case "copy": panel.copySelection(); return;
        case "paste": edit.paste(); break;
        case "delete": edit.remove(); break;
        case "finish": edit.finish(); break;
        case "fit": board.fit(); return;
        case "pan": board.space(true); return;
        case "snapOff": board.alt(true); return;
        default: choose(action); return;
      }
      refresh();
    });
    root.addEventListener("keyup",e => {
      if (e.key===" ") board.space(false);
      if (e.key==="Alt") board.alt(false);
    });
    window.addEventListener("blur",board.cancel);
    dispose = () => { app.symbolHasChanges = undefined; board.close(); window.removeEventListener("blur",board.cancel); };
    refresh(); board.fit();
    if (mode==="new") panel.node.querySelector<HTMLInputElement>('[data-key="Name"]')?.focus();
    else board.canvas.focus();
  }
  if (!source || app.doc.library?.types.some(t=>t.id===source)) {
    try { begin(source ? "own":"new"); } catch (error) { dismiss(); throw error; }
    return;
  }
  let choosing = true;
  root.classList.add("choosing");
  const choose = (mode: EditMode, title: string, detail: string) => {
    const item = button("btn choice",title);
    item.append(element("small","",detail));
    item.addEventListener("click",() => {
      try { choosing = false; closeModal(); root.classList.remove("choosing"); begin(mode); }
      catch (error) { dismiss(); app.message((error as Error).message); }
    });
    return item;
  };
  modal = openWindow({ parent:root,title:"Edit "+sourceName,width:440,body:[
    choose("symbol","Change this symbol in this drawing","Edit the shapes in the current style with the ports and positions locked."),
    choose("copy","Make a new part type from it","Start with a copy and change its shapes, ports, and positions."),
  ],closed:()=>{ modal = null; if (choosing) dismiss(); } });
}
