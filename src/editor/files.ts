// The files panel, the title and the save status in the top bar, download,
// open file, and the list of problems of a file that did not open.

import { MAX_SIZE } from "../core/file";
import { disarm, fit } from "./actions";
import type { App } from "./app";
import type { Chrome, Notice } from "./chrome";
import type { Row } from "./drawings";
import { Drawings, ago, cleanTitle, downloadState } from "./drawings";
import type { GestureRunner } from "./gesture";
import type { Store } from "./store";

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page has no element with the id "${id}".`);
  return node as T;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const PANEL_KEY = "fluiddraw-files";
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

export function installFiles(app: App, runner: GestureRunner, stage: HTMLElement, chrome: Chrome, store: Store): Drawings {
  const title = byId<HTMLInputElement>("title");
  const status = byId("save-status");
  const list = byId<HTMLUListElement>("drawings");
  const fileInput = byId<HTMLInputElement>("file-input");
  let notSaved: Notice | null = null;
  /** The row that has a text field for its new title. The list is not drawn again while it is there. */
  let renaming: string | null = null;

  const drawings = new Drawings(store, {
    show(file) {
      runner.cancel();
      disarm(app);
      app.load(file);
      // The state that this tab showed for this drawing comes back.
      let shown: string | null = null;
      try { if (drawings.openId) shown = sessionStorage.getItem(STATE_KEY + drawings.openId); } catch { /* show the Default State */ }
      if (shown !== null) app.showState(shown, false);
      fit(app, stage);
      showTitle();
    },
    retitle(text) {
      app.title = text;
      showTitle();
    },
    say(text) { chrome.notice(text, { ms: MESSAGE_MS }); },
    update() { draw(); },
  });
  app.changed = () => drawings.changed(app.file());
  app.stateShown = () => {
    try { if (drawings.openId) sessionStorage.setItem(STATE_KEY + drawings.openId, app.stateId); } catch { /* the choice lasts until a reload */ }
  };

  // ------------------------------------------------------------ the title

  function showTitle(): void {
    if (document.activeElement !== title) title.value = app.title;
    document.title = `${app.title} - FluidDraw`;
  }

  /** Give the open drawing a new title. It is saved like every other change. An empty title changes nothing. */
  function setTitle(text: string): void {
    const clean = cleanTitle(text);
    if (clean !== "" && clean !== app.title) {
      app.title = clean;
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

  // ------------------------------------------------------------- the list

  function rename(row: Row, open: HTMLElement): void {
    const field = element("input", "rename");
    field.type = "text";
    field.maxLength = 200;
    field.spellcheck = false;
    field.value = row.title;
    field.setAttribute("aria-label", `New title for ${row.title}`);
    renaming = row.id;
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      renaming = null;
      const text = cleanTitle(field.value);
      if (save && text !== "" && text !== row.title) {
        if (row.id === drawings.openId) setTitle(text); else void drawings.rename(row.id, text);
      }
      draw();
    };
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    field.addEventListener("blur", () => finish(true));
    open.replaceWith(field);
    field.focus();
    field.select();
  }

  async function remove(row: Row): Promise<void> {
    if (row.open) { runner.cancel(); app.cancelPending(); }
    const removed = await drawings.remove(row.id);
    if (!removed) return;
    chrome.notice(`Deleted "${removed.title}".`, { ms: UNDO_DELETE_MS, action: { label: "Undo", run: () => { void removed.undo(); } } });
  }

  function rowNode(row: Row, now: number): HTMLLIElement {
    const item = element("li", `drawing${row.open ? " current" : ""}${row.readable ? "" : " damaged"}`);
    const open = element("button", "open");
    open.type = "button";
    open.dataset.key = `${row.id} open`;
    open.title = row.open ? "This drawing is open" : row.readable ? "Open this drawing" : "This drawing cannot be opened. You can download its stored text.";
    if (row.open) open.setAttribute("aria-current", "true");
    const name = element("span", "name", row.title);
    const state = row.readable ? downloadState(row) : { text: "cannot be opened", warn: true };
    open.append(name);
    if (row.modified !== null) open.append(element("span", "when", `changed ${ago(now, row.modified)}`));
    open.append(element("span", state.warn ? "state warn" : "state", state.text));
    open.addEventListener("click", () => { if (!row.open) void drawings.open(row.id); });

    const actions = element("div", "row-actions");
    const action = (label: string, help: string, run: () => void): void => {
      const button = element("button", "", label);
      button.type = "button";
      button.title = help;
      button.setAttribute("aria-label", `${help}: ${row.title}`);
      button.dataset.key = `${row.id} ${label}`;
      button.addEventListener("click", run);
      actions.append(button);
    };
    if (row.readable) {
      action("Rename", "Change the title", () => rename(row, open));
      action("Duplicate", "Make a copy of this drawing", () => { void drawings.duplicate(row.id); });
    } else {
      action("Download text", "Download the stored text of this drawing", () => {
        void drawings.raw(row.id).then((file) => { if (file) saveAs(file.name, file.text, "text/plain"); });
      });
    }
    action("Delete", "Delete this drawing. You can undo it for a few seconds", () => { void remove(row); });
    item.append(open, actions);
    return item;
  }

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
    if (renaming !== null) return;
    const focus = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
    const now = Date.now();
    list.replaceChildren(...drawings.rows().map((row) => rowNode(row, now)));
    if (focus !== undefined) {
      for (const node of list.querySelectorAll<HTMLElement>("[data-key]")) if (node.dataset.key === focus) node.focus();
    }
  }

  // ---------------------------------------------- download and open a file

  function saveAs(name: string, text: string, type = "application/json"): void {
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

  const problems = byId("problems");
  function showProblems(name: string, all: readonly string[]): void {
    byId("problems-title").textContent = `"${name}" was not opened`;
    byId("problems-intro").textContent = `The file has ${things(all.length, "problem")}. Nothing was changed.`;
    byId("problems-list").replaceChildren(...all.slice(0, SHOWN_PROBLEMS).map((text) => element("li", "", text)));
    const more = byId("problems-more"), rest = all.length - SHOWN_PROBLEMS;
    more.hidden = rest <= 0;
    more.textContent = rest > 0 ? `And ${things(rest, "more problem")}.` : "";
    const copy = byId<HTMLButtonElement>("problems-copy");
    copy.textContent = "Copy the list";
    copy.onclick = () => {
      const text = [`"${name}" has ${things(all.length, "problem")}:`, ...all.map((line, i) => `${i + 1}. ${line}`)].join("\n");
      navigator.clipboard.writeText(text).then(
        () => { copy.textContent = "Copied"; },
        () => { copy.textContent = "The browser did not allow the copy"; },
      );
    };
    problems.hidden = false;
    byId("problems-close").focus();
  }
  const hideProblems = (): void => { problems.hidden = true; };
  byId("problems-close").addEventListener("click", hideProblems);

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
    if (document.activeElement === title) title.blur();
    const result = await drawings.addFile(text);
    if (result.problems.length > 0) { showProblems(file.name, result.problems); return; }
    hideProblems();
    if (result.opened) app.message(`Opened "${file.name}" as the new drawing "${drawings.title}".`);
  }

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";   // the same file can be chosen again
    if (file) void openFile(file);
  });
  const chooseFile = (): void => fileInput.click();

  byId("new").addEventListener("click", () => { if (document.activeElement === title) title.blur(); void drawings.add(); });
  byId("open-file").addEventListener("click", chooseFile);
  byId("download").addEventListener("click", () => { void download(); });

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

  // Ctrl+S and Ctrl+O work in a text field too, or the browser would save or open a web page.
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !problems.hidden) { hideProblems(); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const key = e.key.toLowerCase();
    if (key !== "s" && key !== "o") return;
    e.preventDefault();
    if (e.repeat) return;
    if (key === "s") void download(); else chooseFile();
  });

  // ------------------------------------------------ the panel and the tab

  const panelButton = byId<HTMLButtonElement>("files-button");
  const showPanel = (on: boolean): void => {
    document.body.classList.toggle("no-files", !on);
    panelButton.setAttribute("aria-expanded", String(on));
    app.invalidate();
  };
  let hidden = false;
  try { hidden = localStorage.getItem(PANEL_KEY) === "hidden"; } catch { /* storage is off: show the panel */ }
  showPanel(!hidden);
  panelButton.addEventListener("click", () => {
    const on = document.body.classList.contains("no-files");
    showPanel(on);
    try { localStorage.setItem(PANEL_KEY, on ? "shown" : "hidden"); } catch { /* the choice lasts until a reload */ }
  });

  // Save at once when the page goes away. Read the list again when the user comes back from another tab.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void drawings.flush(); else void drawings.refresh();
  });
  const noteKey = NOTE_KEY + Math.random().toString(36).slice(2);
  window.addEventListener("pagehide", () => {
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
  window.addEventListener("beforeunload", (e) => { if (!drawings.canLeave()) e.preventDefault(); });
  window.setInterval(draw, 30_000);   // "changed 5 min ago" stays true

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
  void recoverNotes().catch(() => { /* the next visit tries again */ }).then(() => drawings.start(preferred)).finally(() => {
    document.body.classList.remove("loading");
    showTitle();
    draw();
  });
  return drawings;
}
