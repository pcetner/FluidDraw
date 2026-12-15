import { applyAppearance, keyHint, keyText, options } from "./options";
import { byCommand } from "./commands";
import type { CommandId } from "./commands";
// The frame of the page: undo and redo in the top bar, the messages, the zoom
// buttons, the colour theme, Ctrl+\ that hides every bar, and the hints for
// an empty drawing and for a connection in progress.

import { fit, zoom } from "./actions";
import type { Page } from "./actions";
import type { App } from "./app";
import { button, byId, element } from "./dom";
import type { IconName } from "./icons";
import { icon, iconButton } from "./icons";
import { fitRoom, TIGHT, zoomText } from "./layout";
import type { Size } from "./layout";
import { visibleFlow } from "./flow-actions";
import { closeMenu, openWindow } from "./overlay-ui";

const MESSAGE_MS = 2600;
const NOTICE_MS = 9000;

/** A message that stays until its time is over or until it is closed. */
export interface Notice { close(): void }
export interface NoticeOptions {
  /** A button in the message. The message closes after the click. */
  readonly action?: { readonly label: string; readonly run: () => void };
  /** More buttons, after `action`. */
  readonly actions?: readonly { readonly label: string; readonly run: () => void }[];
  /** How long the message stays, in milliseconds. 0: until `close` is called. */
  readonly ms?: number;
  /** True for a message about a risk to the work of the user. */
  readonly warn?: boolean;
  /** Runs once when the message goes away. */
  readonly closed?: () => void;
}
export interface Chrome {
  /** Show a message with its own line. Several can show at the same time. */
  notice(text: string, options?: NoticeOptions): Notice;
  /** The size of the window, and the room that the bars and panels take from the drawing. */
  readonly page: Page;
  /** True while the page has the dark colours. */
  dark(): boolean;
  /** Change between the dark and the light colours. The browser keeps the choice. */
  toggleTheme(): void;
  /** Hide the names of the parts on the drawing, or show them again. The browser keeps the choice. */
  toggleNames(): void;
  /** Show the flow in the pipes, or hide it. The browser keeps the choice. */
  toggleFlow(): void;
  /** Hide every bar and panel, or show them again: Ctrl+\. */
  toggleBars(): void;
}

export function installChrome(app: App, stage: HTMLElement): Chrome {
  // The markup names its icons. They are drawn here, so each shape is in one place.
  for (const node of document.querySelectorAll<HTMLElement>("[data-icon]")) {
    node.prepend(icon(node.dataset.icon as IconName, node.dataset.small !== undefined));
  }

  // A read of the size makes the browser lay out the page, so it happens only after a change.
  let size: Size | undefined;
  const forget = () => { size = undefined; };
  window.addEventListener("resize", forget);
  new ResizeObserver(forget).observe(stage);
  const page: Page = {
    size: () => size ??= { w: stage.clientWidth, h: stage.clientHeight },
    room: (properties = false) => fitRoom({
      properties: properties || page.size().w >= TIGHT &&
        (!!app.selection.size || !!app.compare || !!app.revisionCompare || !!app.childPath.length || !!app.revisionPanel),
      width: page.size().w,
      hidden: document.body.classList.contains("bare"),
      library: !app.childPath.length && !document.body.classList.contains("no-library"),
    }),
  };

  const undo = byId<HTMLButtonElement>("undo"), redo = byId<HTMLButtonElement>("redo");
  undo.addEventListener("click", () => app.undo());
  redo.addEventListener("click", () => app.redo());

  // Zoom
  const zoomFit = byId<HTMLButtonElement>("zoom-fit");
  byId("zoom-out").addEventListener("click", () => zoom(app, page, -1));
  byId("zoom-in").addEventListener("click", () => zoom(app, page, 1));
  zoomFit.addEventListener("click", () => fit(app, page));

  // Messages
  const toast = byId("toast");
  let timer = 0;
  app.message = (text, changes) => {
    if (changes?.length) {
      notice(text, { action: { label:"Show changes", run:() => {
        const list = element("ul","symbol-changes");
        list.append(...changes.map(change=>element("li","",change)));
        openWindow({title:"Changes to the drawing",width:480,body:[list]});
      } } });
      return;
    }
    toast.textContent = text;
    toast.hidden = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { toast.hidden = true; }, MESSAGE_MS);
  };
  // A message without a button gives way to the next one, so that the messages do not pile up.
  let plain: Notice | null = null;
  const notice = (text: string, options: NoticeOptions = {}): Notice => {
    const actions = [...(options.action ? [options.action] : []), ...(options.actions ?? [])];
    if (actions.length === 0 && !options.warn) plain?.close();
    const node = element("div", options.warn ? "float toast notice warn" : "float toast notice");
    node.setAttribute("role", options.warn ? "alert" : "status");
    if (options.warn) node.append(element("i", "warn-dot"));
    node.append(element("span", "", text));
    const ms = options.ms ?? NOTICE_MS;
    let closing = 0;
    const close = (): void => { window.clearTimeout(closing); if (node.isConnected) { node.remove(); options.closed?.(); } };
    for (const action of actions) {
      const b = button("btn", action.label);
      b.addEventListener("click", () => { close(); action.run(); });
      node.append(b);
    }
    if (ms > 0) {
      const x = iconButton("close", "Close this message");
      x.addEventListener("click", close);
      node.append(x);
      closing = window.setTimeout(close, ms);
    }
    // The newest message is on top, under the hint for a connection in progress.
    toast.after(node);
    if (actions.length === 0 && !options.warn) plain = { close };
    return { close };
  };

  const root = document.documentElement;
  const dark = () => root.dataset.theme !== "light";
  const toggleTheme = () => options.set({theme:dark() ? "light" : "dark"});
  const flowButton = byId<HTMLButtonElement>("flow-button");
  applyAppearance(() => {
    app.showNames = options.get().names;
    app.showFlow = options.get().flowView;
    for (const node of document.querySelectorAll<HTMLElement>("[data-shortcut]")) {
      const id = node.dataset.shortcut as CommandId;
      node.title = keyHint(id,node.dataset.tip ?? byCommand.get(id)!.name);
    }
    app.invalidate();
  });
  const toggleNames = (): void => {
    options.set({names:!app.showNames});
    app.message(app.showNames ? "The drawing shows the names of the parts." : "The names of the parts are hidden.");
  };
  // The message about the flow is true only for the drawing and the state that it describes.
  let flowNote: {drawing: App["drawing"]; state: string; notice: Notice} | undefined;
  app.draw(() => {
    if (!flowNote || flowNote.drawing === app.drawing && flowNote.state === app.stateId) return;
    flowNote.notice.close(); flowNote = undefined;
  });
  const toggleFlow = (): void => {
    options.set({flowView:!app.showFlow});
    flowNote?.notice.close();
    flowNote = app.showFlow && !visibleFlow(app)
      ? {drawing:app.drawing,state:app.stateId,notice:notice("No pipe has flow in this state.")} : undefined;
  };
  flowButton.addEventListener("click", toggleFlow);

  // Ctrl+\: only the drawing stays. The drawing does not move.
  const toggleBars = (): void => {
    closeMenu();
    const bare = document.body.classList.toggle("bare");
    if (bare) app.message("The bars are hidden. Press "+keyText("bars")+" to show them again.");
    else toast.hidden = true;
    app.invalidate();
  };

  // The buttons and the hints follow the document on every frame.
  const empty = byId("empty"), status = byId("status");
  let zoomShown = "";
  app.draw(() => {
    undo.disabled = !app.canUndo;
    redo.disabled = !app.canRedo;
    flowButton.setAttribute("aria-pressed", String(app.showFlow));
    flowButton.disabled = !!app.revisionCompare;
    const text = zoomText(app.view);
    if (text !== zoomShown) { zoomFit.textContent = text; zoomShown = text; }
    const blank = app.doc.parts.length + app.doc.junctions.length + app.doc.lines.length + (app.doc.notes?.length ?? 0) === 0;
    empty.hidden = !!app.revisionCompare || !blank || app.busy || app.preview !== null || app.pending !== null || app.armed !== null
      || document.body.classList.contains("loading");
    // A hint while a connection or a part waits for the next click.
    const cancel = keyText("cancel");
    const stop = cancel ? " Press "+cancel+" to stop." : "";
    const hint = app.pending ? "Click another dot or a line to connect."+stop
      : app.armed ? "Click the drawing to place the selected item."+stop : "";
    if (status.textContent !== hint) status.textContent = hint;
    status.hidden = hint === "";
    stage.classList.toggle("armed", app.armed !== null);
  });
  window.addEventListener("resize", () => app.invalidate());
  return { notice, page, dark, toggleTheme, toggleNames, toggleFlow, toggleBars };
}
