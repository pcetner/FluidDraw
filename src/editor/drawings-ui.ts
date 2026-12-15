import { keyHint, keyText } from "./options";
// The title and the save status in the top bar, the Drawings menu under the
// title, the Export menu, open file, and the window with the problems of a
// file that did not open. The logic is in drawings.ts. This file joins it to
// the markup, and it keeps the drawing safe when the page goes away.

import sample from "../../examples/drain-mode.fluid.json?raw";
import { exchangeMenu } from "./export-actions";
import { MAX_SIZE } from "../core/file";
import { Tabs } from "./tabs";
import { installTabs } from "./tabs-ui";
import type { App } from "./app";
import type { Chrome, Notice } from "./chrome";
import { button, byId, element } from "./dom";
import type { Removed, Row } from "./drawings";
import { Drawings, cleanTitle, isEmpty, rowHistory, rowNote } from "./drawings";
import type { GestureRunner } from "./gesture";
import { iconButton } from "./icons";
import type { Menu } from "./overlay-ui";
import { menuLine, openMenu, openWindow } from "./overlay-ui";
import type { Store } from "./store";

const OPEN_KEY = "fluiddraw-open";
/** The browser can stop the page before a save ends. Each tab keeps its last change under its own key until the next visit. */
const NOTE_KEY = "fluiddraw-unsaved:";
/** Each tab remembers the state on the screen of each drawing under its own key. */
const STATE_KEY = "fluiddraw-state:";
const UNDO_DELETE_MS = 15_000;
const MESSAGE_MS = 9000;
const SHOWN_PROBLEMS = 20;
const STATUS_TEXT = { saved: "Saved in this browser", saving: "Saving", unsaved: "Not saved" } as const;
const STATUS_HELP = {
  saved: "Every change is saved in this browser. Download the drawing to keep it as a file.",
  saving: "The last change is on its way into the browser storage.",
  unsaved: "The browser did not save this drawing. Download it to keep it.",
} as const;

const things = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What the menus and the keyboard do with drawings and files. */
export interface FilesUi {
  readonly drawings: Drawings;
  /** Make a new, empty drawing and open it. */
  download(): void;
  newDrawing(): void;
  /** Let the user choose a file, and open it as a new drawing. */
  openFile(): void;
  /** Open the sample drawing as a new drawing. */
  openSample(): void;
}

export function installFiles(app: App, runner: GestureRunner, chrome: Chrome, store: Store): FilesUi {
  const title = byId<HTMLInputElement>("title");
  const status = byId("save-status");
  const fileInput = byId<HTMLInputElement>("file-input");
  const drawingsButton = byId<HTMLButtonElement>("drawings-button"), exportButton = byId<HTMLButtonElement>("export-button");
  let notSaved: Notice | null = null;
  /** The open Drawings menu. */
  let menu: Menu | null = null;
  /** The row of the menu that has a text field for its new title. The menu is not drawn again while it is there. */
  let renaming: string | null = null;

  const drawings = new Drawings(store, {
    show(file, opening) {
      tabs.show(file, opening);
      // The state that this tab showed for this drawing comes back.
      let shown: string | null = null;
      try { if (drawings.openId) shown = sessionStorage.getItem(STATE_KEY + drawings.openId); } catch { /* show the Default State */ }
      if (shown !== null) app.showState(shown, false);
      showTitle();
    },
    retitle(text) {
      app.title = text;
      app.invalidate();
      showTitle();
    },
    say(text) { chrome.notice(text, { ms: MESSAGE_MS }); },
    update() { tabs.refresh(); draw(); },
  });
  const tabs = new Tabs(app, drawings, chrome.page, () => runner.cancel());
  app.changed = () => drawings.changed(app.file());
  app.stateShown = () => {
    if (app.childPath.length) return;
    try { if (tabs.active) sessionStorage.setItem(STATE_KEY + tabs.active.drawingId, app.stateId); } catch { /* the choice lasts until a reload */ }
  };

  // ------------------------------------------------------------ the title

  function showTitle(): void {
    if (document.activeElement !== title) title.value = app.title;
    document.title = `${app.title} - FluidDraw`;
  }

  /** Give the open drawing a new title. It is saved like every other change. An empty title changes nothing. */
  function setTitle(text: string): void {
    if (app.childPath.length) return;
    const clean = cleanTitle(text);
    if (clean !== "" && clean !== app.title) {
      app.title = clean;
      app.invalidate();
      drawings.changed(app.file());
    }
    title.value = app.title;
    document.title = `${app.title} - FluidDraw`;
  }

  title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); title.blur(); }
    if (e.key === "Escape") { e.preventDefault(); title.value = app.title; title.blur(); }
  });
  title.addEventListener("blur", () => setTitle(title.value));
  title.addEventListener("focus", () => title.select());

  // ---------------------------------------------------- the Drawings menu

  function rename(row: Row, open: HTMLElement): void {
    const field = element("input", "field");
    field.type = "text";
    field.maxLength = 200;
    field.spellcheck = false;
    field.value = row.title;
    field.setAttribute("aria-label", `New title for ${row.title}`);
    field.title = "The title of the drawing. Enter saves it, Esc restores it.";
    renaming = row.id;
    let done = false;
    const finish = (save: boolean, focus: boolean): void => {
      if (done) return;
      done = true;
      renaming = null;
      const text = cleanTitle(field.value);
      if (save && text !== "" && text !== row.title) void drawings.rename(row.id, text);
      menu?.refresh();
      if (focus) menu?.node.querySelector<HTMLElement>(`[data-key="${CSS.escape(`${row.id} open`)}"]`)?.focus();
    };
    field.addEventListener("keydown", (e) => {
      // Esc restores the title. The menu stays open: Esc closes one thing at a time.
      if (e.key === "Enter") { e.preventDefault(); finish(true, true); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false, true); }
    });
    field.addEventListener("blur", () => finish(true, false));
    open.replaceWith(field);
    field.focus();
    field.select();
  }

  let deleted: { readonly list: readonly Removed[]; readonly notice: Notice } | null = null;
  async function remove(row: Row): Promise<void> {
    if (row.open) { runner.cancel(); app.cancelPending(); }
    const removed = await tabs.remove(row.id);
    if (!removed) return;
    // Several deletions share one message, and its button puts all of them back.
    const before = deleted, list = [...before?.list ?? [], removed];
    before?.notice.close();
    const group = { list, notice: chrome.notice(list.length === 1 ? `Deleted "${removed.title}".` : `Deleted ${list.length} drawings.`, {
      ms: UNDO_DELETE_MS, closed: () => { if (deleted === group) deleted = null; },
      action: { label: "Undo", run: () => { for (const each of [...list].reverse()) void each.undo(); } },
    }) };
    deleted = group;
  }

  function rowNode(row: Row, now: number, only: boolean): HTMLElement {
    const item = element("div", `drawing${row.open ? " on" : ""}`);
    item.dataset.row = row.id;
    const open = button("open", "", row.open ? "This drawing is open" : row.readable ? "Open this drawing" : "This drawing cannot be opened. You can download its stored text.");
    open.setAttribute("role", "menuitem");
    open.dataset.key = `${row.id} open`;
    if (row.open) open.setAttribute("aria-current", "true");
    open.title += " " + rowHistory(row, now);
    open.append(element("span", "name", row.title));
    const note = rowNote(row);
    if (note) {
      const second = element("small", "warn", note.text);
      second.title = note.help;
      second.prepend(element("i", "warn-dot"));
      open.append(second);
    }
    open.addEventListener("click", () => {
      menu?.close(true);
      void tabs.open(row.id);
    });

    const actions = element("div", "acts");
    const action = (name: Parameters<typeof iconButton>[0], label: string, help: string, run: () => void): void => {
      const node = iconButton(name, help);
      node.setAttribute("aria-label", `${label}: ${row.title}`);
      node.setAttribute("role", "menuitem");
      node.dataset.key = `${row.id} ${label}`;
      node.addEventListener("click", run);
      actions.append(node);
    };
    if (row.readable) {
      action("pen", "Rename", "Change the title", () => {
        if (!row.open) { rename(row, open); return; }
        // The open drawing has its title in the top bar.
        menu?.close();
        title.focus();
      });
      action("copy", "Duplicate", "Make a copy of this drawing", () => { void drawings.duplicate(row.id); });
    } else {
      action("download", "Download text", "Download the stored text of this drawing", () => {
        void drawings.raw(row.id).then((file) => { if (file) saveAs(file.name, file.text, "text/plain"); });
      });
    }
    action("trash", "Delete", "Delete this drawing. You can undo it for a few seconds.", () => { void remove(row); });
    // Without this, the page replaces an empty drawing with another empty drawing.
    if (only && isEmpty(app.file())) {
      const last = actions.lastElementChild as HTMLButtonElement;
      last.disabled = true;
      last.title = "This is the only drawing, and it is empty.";
    }
    item.append(open, actions);
    return item;
  }

  function fillDrawings(node: HTMLElement): void {
    const now = Date.now();
    const list = element("div", "drawing-list");
    const rows = drawings.rows();
    list.append(...rows.map((row) => rowNode(row, now, rows.length === 1)));
    const add = menuLine("New drawing", { icon: "plus" });
    add.addEventListener("click", () => { menu?.close(true); newDrawing(); });
    const open = menuLine("Open file", { icon: "open", keys: keyText("open") });
    open.addEventListener("click", () => { menu?.close(true); chooseFile(); });
    node.append(list, element("hr"), add, open, element("hr"),
      element("p", "note", "The drawings are in this browser only, and the browser can delete them. Download a drawing to keep it as a file."));
  }

  drawingsButton.addEventListener("click", () => {
    if (document.activeElement === title) title.blur();
    renaming = null;
    menu = openMenu({ anchor: drawingsButton, under: title, side: "below", width: 310, label: "Your drawings", fill: fillDrawings });
    menu?.node.classList.add("drawings");
  });

  function draw(): void {
    status.textContent = STATUS_TEXT[drawings.status];
    status.dataset.status = drawings.status;
    status.title = STATUS_HELP[drawings.status];
    if (drawings.status === "unsaved") {
      notSaved ??= chrome.notice("This drawing is not saved. The browser did not store it: its storage can be full or switched off. Download the drawing to keep it.", {
        ms: 0, warn: true, action: { label: "Download", run: () => { notSaved = null; void download().then(draw); } },
      });
    } else if (notSaved) {
      notSaved.close();
      notSaved = null;
    }
    try { if (drawings.openId) sessionStorage.setItem(OPEN_KEY, drawings.openId); } catch { /* the tab opens the last drawing of the browser */ }
    if (renaming === null && menu?.node.isConnected) menu.refresh();
    app.invalidate();
  }

  // ---------------------------------------------- download and open a file

  function saveAs(name: string, text: BlobPart, type = "application/json"): void {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async function download(): Promise<void> {
    if (document.activeElement === title) title.blur();
    const file = await drawings.file();
    if (!file) return;
    saveAs(file.name, file.text);
    await drawings.downloaded(file.id, file.text);
    app.message(`Downloaded "${file.name}".`);
  }

  exportButton.addEventListener("click", () => {
    openMenu({
      anchor: exportButton, side: "below-end", width: 290, label: "Export",
      fill(node, popup) {
        const box = element("div", "export");
        const kind = element("div", "kind");
        kind.append(element("span", "", "FluidDraw file"), element("small", "", "Everything in the drawing: the parts, the lines, the states and the symbol style. FluidDraw opens it again."));
        const go = button("btn main wide", "Download", keyHint("download","Download the open drawing as a file"));
        go.setAttribute("role", "menuitem");
        go.dataset.key = "download";
        const keys = keyText("download");
        if (keys) { const hint = element("kbd","",keys); hint.setAttribute("aria-hidden","true"); go.append(hint); }
        go.addEventListener("click", () => { popup.close(true); void download(); });
        box.append(element("p", "lab", "File type"), kind, go);
        node.append(box);
        exchangeMenu(node, popup, app, saveAs);
      },
    });
  });

  function showProblems(name: string, all: readonly string[]): void {
    const list = element("ol", "problems");
    list.append(...all.slice(0, SHOWN_PROBLEMS).map((text, index) => {
      const item = element("li");
      item.append(element("span", "muted", String(index + 1)), element("span", "", text));
      return item;
    }));
    const body: Node[] = [element("p", "second", `"${name}" has ${things(all.length, "problem")}. Your open drawing did not change.`), list];
    const rest = all.length - SHOWN_PROBLEMS;
    if (rest > 0) body.push(element("p", "second", `And ${things(rest, "more problem")}.`));
    const copy = button("btn", "Copy the list", "Copy all the problems as text, for example to give them to the writer of the file");
    copy.addEventListener("click", () => {
      const text = [`"${name}" has ${things(all.length, "problem")}:`, ...all.map((line, i) => `${i + 1}. ${line}`)].join("\n");
      navigator.clipboard.writeText(text).then(
        () => { copy.textContent = "Copied"; },
        () => { copy.textContent = "The browser did not allow the copy"; },
      );
    });
    const close = button("btn main", "Close");
    const win = openWindow({ title: "The file did not open", width: 520, body, footer: [copy, close] });
    win.node.classList.add("file-problems");
    close.addEventListener("click", () => win.close());
    problemsOpen = win;
  }
  let problemsOpen: { close(): void } | null = null;
  const hideProblems = (): void => { problemsOpen?.close(); problemsOpen = null; };

  async function openText(name: string, text: string, said: (title: string) => string): Promise<void> {
    if (document.activeElement === title) title.blur();
    const result = await drawings.addFile(text);
    if (result.problems.length > 0) { showProblems(name, result.problems); return; }
    hideProblems();
    if (result.opened) app.message([said(drawings.title), result.message].filter(Boolean).join(" "));
  }

  async function openFile(file: File): Promise<void> {
    if (file.size > MAX_SIZE) {
      showProblems(file.name, [`The file is too large: ${(file.size / 1024 / 1024).toFixed(1)} MB. FluidDraw opens files of up to ${MAX_SIZE / 1024 / 1024} MB.`]);
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      showProblems(file.name, ["The browser could not read this file. Check that it is a file and not a folder."]);
      return;
    }
    await openText(file.name, text, (name) => `Opened "${file.name}" as the new drawing "${name}".`);
  }

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";   // the same file can be chosen again
    if (file) void openFile(file);
  });
  const chooseFile = (): void => fileInput.click();
  const newDrawing = (): void => { if (document.activeElement === title) title.blur(); void drawings.add(); };
  const openSample = (): void => { void openText("The sample drawing", sample, (name) => `Opened the sample drawing as "${name}".`); };
  installTabs(tabs, newDrawing, chooseFile);

  // A file that is dropped on the page opens as a new drawing.
  const carriesFile = (e: DragEvent): boolean => e.dataTransfer?.types.includes("Files") ?? false;
  let dragDepth = 0;
  const dropping = (on: boolean): void => { document.body.classList.toggle("dropping", on); };
  window.addEventListener("dragenter", (e) => { if (carriesFile(e)) { dragDepth++; dropping(true); } });
  window.addEventListener("dragleave", (e) => { if (carriesFile(e) && --dragDepth <= 0) { dragDepth = 0; dropping(false); } });
  window.addEventListener("dragover", (e) => {
    if (!carriesFile(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });
  window.addEventListener("drop", (e) => {
    if (!carriesFile(e)) return;
    e.preventDefault();
    dragDepth = 0;
    dropping(false);
    const dropped = e.dataTransfer?.files;
    const file = dropped?.[0];
    if (!file) return;
    if (dropped.length > 1) chrome.notice(`You dropped ${dropped.length} files. Only "${file.name}" is opened.`, { ms: MESSAGE_MS });
    void openFile(file);
  });


  // ------------------------------------------------------------- the tab

  // Save at once when the page goes away. Read the list again when the user comes back from another tab.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { tabs.save(); void drawings.flush(); } else void drawings.refresh();
  });
  const noteKey = NOTE_KEY + Math.random().toString(36).slice(2);
  window.addEventListener("pagehide", () => {
    tabs.save();
    const note = drawings.note();
    try { if (note !== null) localStorage.setItem(noteKey, note); } catch { /* the save below can still end in time */ }
    void drawings.flush();
  });
  // The browser kept the page and shows it again: the page still has the change.
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    try { localStorage.removeItem(noteKey); } catch { /* there is no note */ }
    void drawings.flush();
  });
  window.addEventListener("focus", () => { void drawings.refresh(); });
  window.addEventListener("beforeunload", (e) => { if (!drawings.canLeave() || app.symbolHasChanges?.()) e.preventDefault(); });
  window.setInterval(draw, 30_000);   // "Changed 5 min ago" stays true

  let preferred: string | null = null;
  try { preferred = sessionStorage.getItem(OPEN_KEY); } catch { /* open the last drawing of the browser */ }
  document.body.classList.add("loading");
  const recoverNotes = async (): Promise<void> => {
    let keys: string[] = [];
    try { keys = Object.keys(localStorage).filter((key) => key.startsWith(NOTE_KEY)); } catch { /* there are no notes */ }
    for (const key of keys) {
      const note = localStorage.getItem(key);
      if (note === null || !await drawings.recover(note)) continue;
      // Its tab can come back and leave a newer note during the wait.
      if (localStorage.getItem(key) === note) localStorage.removeItem(key);
    }
  };
  void recoverNotes().catch(() => { /* the next visit tries again */ }).then(() => tabs.start(preferred)).finally(() => {
    document.body.classList.remove("loading");
    showTitle();
    draw();
  });
  return { drawings, download, newDrawing, openFile: chooseFile, openSample };
}
