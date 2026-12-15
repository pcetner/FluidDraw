import { chord, commandFor } from "./commands";
import { keyHint, options } from "./options";
import { affectedDrawings } from "../core/child-path";
import { portChanges, sourceId } from "../core/child";
import { nextLabel } from "../core/revision";
import { fileDiff } from "../core/change-text";
import { write } from "../core/file";
import { damageMessage, revisions, revisionCopy, revisionDamaged } from "../core/revision";
import type { App } from "./app";
import type { Chrome, Notice } from "./chrome";
import type { FilesUi } from "./drawings-ui";
import type { GestureRunner } from "./gesture";
import { afterPanelClick, byId, button, element, inTextField, keepFocus } from "./dom";
import { iconButton } from "./icons";
import { closeMenu, openWindow, seg, windowIsOpen } from "./overlay-ui";
import type { RevisionDraft } from "./revision-actions";
import { compareRevisions, finishComparison, focusChange, prepareDraft, saveDraftRevision } from "./revision-actions";
import { endCompare } from "./state-actions";

function action(text: string, run: () => void, css = "btn"): HTMLButtonElement {
  const node = button(css, text);
  node.addEventListener("click", run);
  return node;
}
function field(label: string, node: HTMLElement): HTMLLabelElement {
  const wrap = element("label", "revision-field", label);
  wrap.append(node);
  return wrap;
}
function pick(label: string, entries: readonly [string,string][], selected: string, run: (id: string) => void): HTMLSelectElement {
  const node = element("select", "field");
  node.setAttribute("aria-label", label);
  node.title = label;
  for (const [id, text] of entries) {
    const option = element("option", "", text);
    option.value = id;
    node.append(option);
  }
  node.value = selected;
  node.addEventListener("change", () => run(node.value));
  return node;
}

export function installRevisions(app: App, chrome: Chrome, files: FilesUi, runner: GestureRunner) {
  const top = byId<HTMLButtonElement>("revisions-button"), side = byId("side"), bar = element("div", "states-row revision-bar");
  byId("states").append(bar);
  const authorKey = "fluiddraw-revision-author";
  let author = "";
  try { author = localStorage.getItem(authorKey) ?? ""; } catch { /* Keep the name for this visit. */ }
  let draft: RevisionDraft | undefined;
  let drawn: unknown, load = app.loads, raw = false;
  let notice: Notice | undefined, savedStep: App["drawing"] | undefined;
  const refresh = () => { drawn = undefined; app.invalidate(); };
  const safe = (run: () => void) => { try { run(); } catch (e) { app.message((e as Error).message); } };
  const currentDraft = () => draft = prepareDraft(app, draft);
  function save(overwrite=false) {
    if (app.childPath.length) {app.readOnlyMessage();return;}
    const focus = document.activeElement;
    if (focus instanceof HTMLElement && focus.matches("input, textarea, select, [contenteditable=true]")) focus.blur();
    if (app.pendingNames) {
      const opened = app.loads;
      void app.pendingNames.then(() => { if (app.loads === opened) save(); }, () => { /* The edit reported its error. */ });
      return;
    }
    if (app.revisionCompare) { app.readOnlyMessage(); return; }
    safe(() => {
      const d = currentDraft();
      const file=app.file(), label=d.label.trim();
      if (!overwrite && revisions(file).some(r=>r.label===label)) {
        const step=app.drawing, load=app.loads;
        void files.drawings.dependencies().then(drawings=>{
          if (app.loads!==load || app.drawing!==step) return;
          const affected=affectedDrawings(drawings,sourceId(file),label);
          const list=element("ul","revision-notes");
          list.append(...affected.map(r=>element("li","",r.title+" ("+r.count+" "+(r.count===1?"copy":"copies")+")")));
          const changes=portChanges(revisionCopy(file,label),file);
          const win=openWindow({title:"Revision "+label+(affected.length ? " is in use" : " already exists"),width:480,
            body:[element("p","",affected.length ? "These drawings use this revision of "+file.title+"." : "Replace the stored content of this revision?"),
              list,...changes.map(c=>element("p","",c)),element("p","note","Files sent to other people cannot be checked.")],
            footer:[action("Save as a new revision",()=>{win.close();if(app.drawing!==step)return; d.label=nextLabel(file);save();},"btn main"),
              action("Save over revision "+label,()=>{win.close();if(app.drawing===step)save(true);}),action("Cancel",()=>win.close())]});
        }).catch(error=>app.message((error as Error).message));
        return;
      }
      saveDraftRevision(app, d, author,overwrite);
      savedStep = app.drawing;
      notice = chrome.notice(`Saved revision ${d.label.trim()}.`, {action:{label:"Undo", run:() => {
        if (app.drawing === savedStep) app.undo();
      }}});
      draft = undefined;
      refresh();
    });
  }
  app.watch(() => { if (app.drawing !== savedStep) { notice?.close(); notice = undefined; } });
  function close() {
    if (app.revisionCompare) finishComparison(app);
    else app.revisionPanel = false;
    top.focus();
    refresh();
  }
  function toggle() {
    if (document.body.classList.contains("loading") || runner.running) return;
    if (app.revisionCompare) finishComparison(app);
    app.revisionPanel = !app.revisionPanel;
    closeMenu();
    if (app.revisionPanel) {
      endCompare(app);
      app.cancelPending();
      app.armed = null;
      app.copy = null;
      app.show(null);
    }
    refresh();
  }
  top.addEventListener("click", toggle);
  function compare(from: string, to = "now", moved = false, state = "") {
    safe(() => {
      compareRevisions(app, from, to, moved, state);
      notice?.close();
      refresh();
    });
  }
  function header(title: string, sub?: string) {
    const head = element("header"), text = element("div", "grow");
    text.append(element("h3", "", title));
    if (sub) text.append(element("p", "", sub));
    const x = iconButton("close", "Close (Esc)");
    x.addEventListener("click", close);
    head.append(text, x);
    return head;
  }
  function historyPanel() {
    const d = currentDraft(), file = app.file(), scroll = element("div", "scroll"), form = element("section");
    form.append(element("h4", "", d.last ? "Changes since revision " + d.last :
      revisions(file).length ? "Changes for this revision" : "Changes for the first revision"));
    const notes = element("textarea", "field");
    notes.value = d.text;
    notes.addEventListener("input", () => { d.text = notes.value; });
    const label = element("input", "field"), by = element("input", "field");
    label.value = d.label;
    by.value = author;
    by.autocomplete = "name";
    by.addEventListener("input", () => {
      author = by.value;
      try { localStorage.setItem(authorKey, author); } catch { /* Keep the name for this visit. */ }
    });
    const submit = action("", ()=>save(), "btn main wide");
    submit.dataset.shortcut = "revision";
    submit.title = keyHint("revision","Save a revision");
    function saveLabel() {
      const target=label.value.trim();
      const earlier=target!==d.last && revisions(file).some(r=>r.label===target && !revisionDamaged(file,r));
      submit.textContent=d.auto.length || earlier ? "Save revision "+target : "No changes since revision "+d.last;
      submit.disabled=(!d.auto.length && !earlier) || !target;
    }
    label.addEventListener("input", () => { d.label = label.value; saveLabel(); });
    saveLabel();
    form.append(field("Changes (one per line)", notes), field("Revision label", label), field("Author (optional)", by), submit);
    scroll.append(form);
    for (const r of revisions(file).reverse()) {
      const section = element("section"), date = new Date(r.date).toLocaleString();
      section.append(element("h4", "", "Revision " + r.label), element("p", "muted", date + (r.author ? " · " + r.author : "")));
      const list = element("ul", "revision-notes");
      for (const line of r.changes.slice(0,3)) list.append(element("li", "", line));
      section.append(list);
      const more = r.changes.length - 3;
      if (more > 0) {
        const label = `and ${more} more ${more === 1 ? "change" : "changes"}`;
        const expand = action(label, () => {
          const open = expand.getAttribute("aria-expanded") === "true";
          if (open) while (list.children.length > 3) list.lastElementChild!.remove();
          else for (const line of r.changes.slice(3)) list.append(element("li", "", line));
          expand.textContent = open ? label : "Show fewer changes";
          expand.setAttribute("aria-expanded", String(!open));
        });
        expand.setAttribute("aria-expanded", "false");
        section.append(expand);
      }
      scroll.append(section);
      if (revisionDamaged(file, r)) {
        section.append(element("p", "", damageMessage(r.label)));
        continue;
      }
      const buttons = element("div", "buttons");
      buttons.append(action("Compare", () => { raw = false; compare(r.label); }), action("Open as a copy", () => safe(() => {
        const copy = revisionCopy(file, r.label);
        void files.drawings.addFile(write(copy)).then(result => {
          if (result.opened) app.message(`Opened revision ${r.label} as a new drawing.`);
          else if (result.problems.length) app.message(result.problems.join(" "));
        });
      })));
      section.append(buttons);
    }
    side.replaceChildren(header("Revisions"), scroll);
  }
  function comparisonPanel() {
    const view = app.revisionCompare!;
    const file = app.file();
    const options: [string,string][] = revisions(file).filter(r => !revisionDamaged(file,r)).map(r => [r.label, "Revision " + r.label]);
    options.push(["now", "Now"]);
    function choose(next: Partial<Pick<typeof view, "from" | "to" | "moved" | "state">>) {
      const current = app.revisionCompare;
      if (current) compare(next.from ?? current.from, next.to ?? current.to, next.moved ?? current.moved, next.state ?? current.state);
    }
    bar.replaceChildren(pick("From revision", options, view.from, from => choose({from})),
      element("span", "second", "to"), pick("To revision", options, view.to, to => choose({to})), action("Done", close));
    const scroll = element("div", "scroll"), settings = element("section"), changes = element("section");
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.checked = view.moved;
    checkbox.addEventListener("change", () => choose({moved:checkbox.checked}));
    const moves = element("label", "revision-moves");
    moves.append(checkbox, "Show moved parts");
    const states = new Map([...view.before.states, ...view.after.states].map(s => [s.id, s.name]));
    settings.append(field("Compare positions in", pick("Compare positions in", [["","All states"], ...states], view.state,
      state => choose({state}))), moves,
      seg("Changes", [{id:"list",label:"List",current:!raw},{id:"raw",label:"File text",current:raw}], id => { raw = id === "raw"; refresh(); }));
    if (view.hiddenMoves) {
      const count = view.hiddenMoves, subject = count === 1 ? "part" : "parts", pronoun = count === 1 ? "it" : "them";
      changes.append(element("p", "", `${count} ${subject} moved. Turn on Show moved parts to see ${pronoun}.`));
    }
    if (!view.rows.length) {
      if (!view.hiddenMoves) changes.append(element("p", "second", "No changes."));
    } else if (raw) {
      const pre = element("pre", "revision-text");
      for (const line of fileDiff(view.before, view.after, view.rows).split("\n"))
        pre.append(element("div", line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : "", line));
      changes.append(pre);
    }
    else {
      const list = element("ul", "rows revision-changes");
      for (const row of view.rows) {
        const li = element("li"), node = row.item ? action("", () => focusChange(app, chrome.page, row, side.offsetWidth), "") : element("span");
        const kind = row.difference.kind;
        node.append(element("i", "sw " + (kind === "added" ? "go" : kind === "removed" ? "stop" : "change")), row.text);
        li.append(node);
        list.append(li);
      }
      changes.append(list);
    }
    scroll.append(settings, changes);
    const labelOf = (id: string) => options.find(([key]) => id === key)![1];
    side.replaceChildren(header("Changes", labelOf(view.from) + " to " + labelOf(view.to)), scroll);
  }

  app.askRename = (question, answer) => {
    // Wait for the input change that requested the dialog to finish restoring its focus.
    queueMicrotask(() => {
      const yes = button("btn", "Rename all"), some = button("btn", "Rename selected parts"), no = button("btn main", "Keep all old names");
      some.hidden = true;
      const selected = new Set(question.renames.map(r => r.id));
      let answerIds: string[] = [];
      const rows = question.renames.map(r => {
        const check = element("input");
        check.type = "checkbox";
        check.checked = true;
        check.addEventListener("change", () => {
          if (check.checked) selected.add(r.id); else selected.delete(r.id);
          some.hidden = selected.size === 0 || selected.size === question.renames.length;
        });
        const row = element("label", "revision-moves");
        row.append(check, r.before + " → " + r.after);
        return row;
      });
      const parent = document.querySelector<HTMLElement>("dialog[open]") ??
        document.querySelector<HTMLElement>('[aria-modal="true"]') ?? undefined;
      const win = openWindow({title:"Rename parts?", width:480, parent, footer:[yes,some,no],
        body:[element("p", "", `Select the parts to rename. Each row shows the name in revision ${question.label} and the proposed name.`), ...rows],
        closed:() => answer(answerIds)});
      win.node.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); win.close(); } });
      yes.onclick = () => { answerIds = question.renames.map(r => r.id); win.close(); };
      some.onclick = () => { answerIds = [...selected]; win.close(); };
      no.onclick = () => win.close();
    });
  };
  app.draw(afterPanelClick([side,bar], () => {
    if (load !== app.loads) { load = app.loads; draft = undefined; drawn = undefined; notice?.close(); }
    const last = revisions(app.file()).at(-1);
    top.textContent = last ? "Revision " + last.label : "No revisions";
    top.setAttribute("aria-expanded", String(app.revisionPanel));
    bar.hidden = !app.revisionCompare;
    document.body.classList.toggle("reviewing-revision", !!app.revisionCompare);
    if (!app.revisionPanel) { drawn = undefined; return; }
    side.hidden = false;
    safe(() => {
      const model = app.revisionCompare ?? currentDraft();
      if (drawn === model) return;
      drawn = model;
      keepFocus(bar.contains(document.activeElement) ? bar : side, () => {
        if (app.revisionCompare) comparisonPanel(); else historyPanel();
      });
    });
  }));

  window.addEventListener("keydown", e => {
    if (windowIsOpen() || document.querySelector("dialog[open]") || runner.running || document.body.classList.contains("loading")) return;
    if (!app.revisionPanel || inTextField(e.target)) return;
    if (e.target instanceof Element && e.target.closest("#drawing-tabs") && ["ArrowLeft","ArrowRight","Delete"].includes(e.key)) return;
    if (e.key === "Escape" && !document.querySelector('[role="menu"]')) {
      e.preventDefault(); e.stopImmediatePropagation(); close(); return;
    }
    if (!app.revisionCompare || e.key === "Tab" ||
      ["Shift","Control","Alt","Meta","Enter"," "].includes(e.key)) return;
    if (commandFor("drawing",chord(e),options.get().bindings)?.when.review) return;
    if (e.ctrlKey && e.key.toLowerCase() === "c") return;
    e.preventDefault(); e.stopImmediatePropagation(); app.readOnlyMessage();
  }, true);
  // Keep write controls out of the comparison, including keyboard-activated buttons.
  function guard(e: Event) {
    if (!app.revisionCompare || !(e.target instanceof Element)) return;
    if (e.target.closest("#side,#states,#view,#revisions-button,#options-button,#toasts,#tab-bar")) return;
    if (e.target.closest("#canvas") && e instanceof PointerEvent && e.button === 1) return;
    if (e.target.closest("#stage,#library,#library-show,#top")) {
      e.preventDefault(); e.stopImmediatePropagation(); app.readOnlyMessage();
    }
  }
  for (const event of ["pointerdown","click","contextmenu","beforeinput","drop"]) document.addEventListener(event, guard, true);
  return () => save();
}
