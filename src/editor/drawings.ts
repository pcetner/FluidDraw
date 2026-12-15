// The drawings in the store, and the one that is open. This module saves the
// open drawing after each change, and it never writes over a stored drawing
// that it did not read first. It does not touch the page.

import { isRevision } from "../core/revision";
import type { Schematic } from "../core/file";
import { DEFAULT_TITLE, MAX_TITLE, newSchematic, read, write } from "../core/file";
import type { Entry, Store, Stored } from "./store";

/** "saved": the store has the open drawing. "saving": a change waits. "unsaved": the store refused it. */
export type Status = "saved" | "saving" | "unsaved";

/** One line of the list of drawings. */
export interface Row {
  readonly id: string;
  readonly title: string;
  readonly modified: number | null;
  readonly downloaded: number | null;
  readonly open: boolean;
  /** False if the stored text cannot be opened. The row can be downloaded and deleted. */
  readonly readable: boolean;
}

/** The exact file texts on each side of a switch. A deleted or unsaved drawing has no previous text. */
export interface Opening {
  readonly previousText: string | null;
  readonly text: string;
  readonly sectionId: string | null;
}

/** What the page does for this module. */
export interface Host {
  /** Another drawing is open now. Show it. */
  show(file: Schematic, opening: Opening): void;
  /** The open drawing has a new title. Nothing else changed. */
  retitle(title: string): void;
  /** Tell the user. */
  say(text: string): void;
  /** The list or the status changed. */
  update(): void;
}

export interface Options {
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Wait this long after a change before the save, in milliseconds. */
  readonly delay?: number;
}

/** A deleted drawing. `undo` puts it back. */
export interface Removed {
  readonly title: string;
  undo(): Promise<void>;
}

const SAVE_DELAY_MS = 300;
const RETRY_MS = 5000;

interface Current {
  readonly id: string;
  readonly title: string;
  /** The stored text, or null if the store never took this drawing. */
  readonly text: string | null;
  readonly modified: number;
  readonly downloaded: number | null;
  readonly count: number | null;
}

/**
 * A change that the store does not have yet. The browser can stop a page before
 * its database write ends, so the page leaves this note where a write ends at once.
 */
interface Note {
  readonly id: string;
  /** The count of the stored drawing that the change was made on. Null: the store never took the drawing. */
  readonly count: number | null;
  /** The text that was on its way to the store, if a save was running. */
  readonly sending: string | null;
  readonly text: string;
}

function noteOf(json: string): Note | null {
  let value: unknown;
  try { value = JSON.parse(json); } catch { return null; }
  if (value === null || typeof value !== "object") return null;
  const { id, count, sending, text } = value as Record<string, unknown>;
  if (typeof id !== "string" || id === "" || typeof text !== "string") return null;
  if (count !== null && (typeof count !== "number" || !Number.isSafeInteger(count))) return null;
  return { id, count, sending: typeof sending === "string" ? sending : null, text };
}

interface Item {
  readonly record: Stored;
  /** The record as a drawing, or null if it is damaged. */
  readonly entry: Entry | null;
  /** True if the text of the entry opens. */
  readonly readable: boolean;
}

function entryOf(record: Stored): Entry | null {
  const { title, text, modified, downloaded, count } = record;
  if (typeof title !== "string" || typeof text !== "string" || typeof modified !== "number" || !Number.isFinite(modified)) return null;
  if (downloaded !== null && (typeof downloaded !== "number" || !Number.isFinite(downloaded))) return null;
  if (typeof count !== "number" || !Number.isSafeInteger(count)) return null;
  return { id: record.id, title, text, modified, downloaded, count };
}

/** A title as the page keeps it: one line, no control characters, not too long. */
export function cleanTitle(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE).trim();
}

/** The name of the downloaded file: the title with the characters that a file name cannot have replaced. */
export function fileName(title: string, extension = ".fluid.json"): string {
  let name = cleanTitle(title).replace(/[<>:"/\\|?*]/g, "-").replace(/^[. ]+/, "").replace(/[. ]+$/, "");
  if (name.length > 80) name = name.slice(0, 80).replace(/[. ]+$/, "");
  if (name === "") name = DEFAULT_TITLE;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) name = `${name}-drawing`;   // names that Windows keeps for itself
  return `${name}${extension}`;
}

/** "changed 5 min ago". */
export function ago(now: number, then: number): string {
  const minutes = Math.floor(Math.max(0, now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return `on ${new Date(then).toISOString().slice(0, 10)}`;
}

/** What the list says under a drawing that needs attention. */
export interface RowNote { readonly text: string; readonly help: string }

export function rowNote(row: Row): RowNote | null {
  return row.readable ? null : { text: "Cannot be opened.", help: "The stored text of this drawing has problems. You can download the text." };
}

/** When the drawing changed and when it was downloaded, for the help text of its row. */
export function rowHistory(row: Row, now: number): string {
  const changed = row.modified !== null ? `Changed ${ago(now, row.modified)}.` : "";
  return `${changed} ${row.downloaded === null ? "Not downloaded." : `Downloaded ${ago(now, row.downloaded)}.`}`.trim();
}

const randomId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** A short number for a text. Two different texts almost never give the same one. */
function hash(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

export const isEmpty = (file: Schematic): boolean =>
  file.doc.parts.length + file.doc.junctions.length + file.doc.lines.length + (file.doc.notes?.length ?? 0) + file.revisions.length === 0;

export class Drawings {
  status: Status = "saved";

  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly delay: number;
  private items = new Map<string, Item>();
  /** Whether a stored text opens, by ID. The count and the length tell if the text is still the same. */
  private readonly checked = new Map<string, { count: number; length: number; readable: boolean }>();
  private current: Current | null = null;
  /** The newest version of the open drawing, if the store does not have it yet. */
  private pending: Schematic | null = null;
  /** The text that a running save gives to the store. */
  private sending: string | null = null;
  /** The text of the open drawing at its last download in this visit. */
  private safeText: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Work on the store runs one after the other. */
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly store: Store, private readonly host: Host, options: Options = {}) {
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? randomId;
    this.delay = options.delay ?? SAVE_DELAY_MS;
  }

  // -------------------------------------------------------------- reading

  /** The ID of the open drawing. */
  get openId(): string | null { return this.current?.id ?? null; }
  private get savedText(): string | null { return this.pending ? null : this.current?.text ?? null; }
  /** The title of the open drawing. */
  get title(): string { return this.pending?.title ?? this.current?.title ?? DEFAULT_TITLE; }

  /** The drawings, with the newest change first. */
  private readonly decoded = new WeakMap<Entry,Schematic>();
  /** Read the current browser catalog before listing dependencies of an overwrite. */
  async dependencies() {
    return this.enqueue(async()=>{
      await this.reload();
      return this.available();
    });
  }

  available(): {id:string; file:Schematic}[] {
    const result: {id:string;file:Schematic}[]=[];
    for (const {entry,readable} of this.items.values()) {
      if (!entry || !readable || entry.id===this.openId) continue;
      let file=this.decoded.get(entry);
      if (!file) {
        const opened=read(entry.text);
        if (!opened.ok) continue;
        file=opened.file;
        this.decoded.set(entry,file);
      }
      result.push({id:entry.id,file});
    }
    return result;
  }

  rows(): Row[] {
    const rows: Row[] = [];
    const current = this.current;
    for (const item of this.items.values()) {
      const entry = item.entry;
      if (current && item.record.id === current.id) continue;
      rows.push({
        id: item.record.id,
        title: entry?.title || (typeof item.record["title"] === "string" && item.record["title"] !== "" ? item.record["title"] : DEFAULT_TITLE),
        modified: entry?.modified ?? null,
        downloaded: entry?.downloaded ?? null,
        open: false,
        readable: item.readable,
      });
    }
    if (current) {
      rows.push({ id: current.id, title: this.title || DEFAULT_TITLE, modified: current.modified, downloaded: current.downloaded, open: true, readable: true });
    }
    return rows.sort((a, b) => (b.modified ?? -Infinity) - (a.modified ?? -Infinity));
  }

  /**
   * False if a switch to another drawing would lose work: the store refused the
   * open drawing, it is not empty, and it was not downloaded after its last change.
   */
  canLeave(): boolean {
    const file = this.pending;
    if (this.status !== "unsaved" || !file) return true;
    return isEmpty(file) || write(file) === this.safeText;
  }

  // ------------------------------------------------------------- the store

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.chain.then(work);
    this.chain = result.then(() => undefined, () => undefined);
    return result;
  }

  private waiting = 0;
  private actions: Promise<unknown> = Promise.resolve();
  /**
   * Run an action that can change which drawing or tab is open. The actions run in the order in which the user
   * made them, so the last one decides. With nothing to wait for, the action runs at once. An action must not
   * wait for another one inside it.
   */
  inOrder<T>(work: () => T | Promise<T>): Promise<T> {
    const result = this.waiting ? this.actions.then(work) : work();
    if (!(result instanceof Promise)) return Promise.resolve(result);
    this.waiting++;
    const done = result.finally(() => { this.waiting--; });
    this.actions = done.catch(() => undefined);
    return done;
  }
  private enqueueSwitch<T>(work: () => Promise<T>): Promise<T> {
    return this.inOrder(() => this.enqueue(work));
  }

  private itemOf(record: Stored): Item {
    const entry = entryOf(record);
    if (!entry) return { record, entry, readable: false };
    const known = this.checked.get(entry.id);
    if (known && known.count === entry.count && known.length === entry.text.length) return { record, entry, readable: known.readable };
    const readable = read(entry.text).ok;
    this.checked.set(entry.id, { count: entry.count, length: entry.text.length, readable });
    return { record, entry, readable };
  }

  /** Read the list from the store. */
  private async reload(): Promise<void> {
    const records = await this.store.all();
    this.items = new Map(records.filter((r) => r !== null && typeof r === "object" && typeof r.id === "string").map((r) => [r.id, this.itemOf(r)]));
  }

  private async tryReload(): Promise<boolean> {
    try { await this.reload(); return true; } catch { return false; }
  }

  private setStatus(status: Status): void {
    this.status = status;
    this.host.update();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private remember(id: string): void {
    this.store.setLastOpen(id).catch(() => { /* the next visit opens the newest drawing */ });
  }

  /** A title that no drawing has: "Title", then "Title (2)", "Title (3)". */
  private unique(title: string): string {
    const base = cleanTitle(title) || DEFAULT_TITLE;
    const taken = new Set(this.rows().map((row) => row.title));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
      const suffix = ` (${n})`;
      const title = base.slice(0, MAX_TITLE - suffix.length).trimEnd() + suffix;   // the file format limits the length
      if (!taken.has(title)) return title;
    }
  }

  /** Save the newest version of the open drawing. Runs inside the chain. */
  private async save(): Promise<void> {
    this.clearTimer();
    const current = this.current, file = this.pending;
    if (!current || !file) return;
    const text = write(file);
    if (current.text === text) {
      this.pending = null;
      this.setStatus("saved");
      return;
    }
    const reopened = read(text);
    if (!reopened.ok) {
      this.setStatus("unsaved");
      this.host.say("The drawing could not be saved. The last saved copy is still available. " + reopened.problems.join(" "));
      return;
    }
    const entry: Entry = {
      id: current.id, title: file.title, text, modified: this.now(), downloaded: current.downloaded, count: (current.count ?? 0) + 1,
    };
    let stored: boolean;
    this.sending = text;
    try {
      stored = await this.store.put(entry, current.count);
    } catch {
      // The newest version stays in memory, and the save runs again later.
      this.timer ??= setTimeout(() => { this.timer = null; void this.flush(); }, RETRY_MS);
      this.setStatus("unsaved");
      return;
    } finally {
      this.sending = null;
    }
    if (stored) {
      this.current = entry;
      this.items.set(entry.id, { record: entry, entry, readable: true });
      this.checked.set(entry.id, { count: entry.count, length: text.length, readable: true });
      if (this.pending === file) this.pending = null;
      this.setStatus(this.pending ? "saving" : "saved");
      return;
    }
    // Another tab changed or deleted the stored drawing. This version becomes a new drawing.
    await this.tryReload();
    const newest = this.pending ?? file;
    const title = this.unique(`${newest.title || DEFAULT_TITLE} (copy)`);
    this.host.retitle(title);
    const what = this.items.has(current.id) ? "changed" : "deleted";
    await this.create({ ...newest, title }, false);
    if (this.status !== "unsaved") this.host.say(`Another tab ${what} "${current.title}". Your version is saved as a new drawing, "${title}", and this tab now works in it.`);
  }

  /**
   * Make `file` a new drawing and open it. Runs inside the chain. The switch
   * comes before the wait for the store, so a change during the wait belongs
   * to the new drawing.
   */
  private async create(file: Schematic, show = true): Promise<string> {
    const text = write(file);
    const previousText = this.savedText;
    const entry: Entry = { id: this.newId(), title: file.title, text, modified: this.now(), downloaded: null, count: 1 };
    this.clearTimer();
    this.current = { ...entry, text: null, count: null };
    this.pending = null;
    this.safeText = null;
    this.sending = text;
    this.status = "saving";
    if (show) this.host.show(file, { previousText, text, sectionId: null });
    const reopened = read(text);
    if (!reopened.ok) {
      this.sending = null;
      this.pending = file;
      this.setStatus("unsaved");
      this.host.say("The browser could not save this drawing. " + reopened.problems.join(" "));
      return entry.id;
    }
    let stored = false;
    try { stored = await this.store.put(entry, null); } catch { /* handled below */ }
    this.sending = null;
    if (stored) {
      this.current = entry;
      this.items.set(entry.id, { record: entry, entry, readable: true });
      this.checked.set(entry.id, { count: 1, length: text.length, readable: true });
      this.status = this.pending ? "saving" : "saved";
      this.remember(entry.id);
    } else {
      this.pending ??= file;
      this.status = "unsaved";
      this.timer ??= setTimeout(() => { this.timer = null; void this.flush(); }, RETRY_MS);
    }
    this.host.update();
    return entry.id;
  }

  /** Open a stored drawing. False if it is not there or cannot be opened. Runs inside the chain. */
  private async load(id: string, sectionId: string | null = null): Promise<boolean> {
    const record = await this.store.get(id);
    if (!record) { this.items.delete(id); return false; }
    const item = this.itemOf(record);
    this.items.set(id, item);
    const result = item.entry && item.readable ? read(item.entry.text) : null;
    if (!item.entry || !result?.ok) return false;
    // A change that came during the wait still belongs to the drawing that closes.
    if (!await this.settle()) return true;   // the user knows why this drawing stays open
    const previousText = this.savedText;
    this.clearTimer();
    this.current = item.entry;
    this.pending = null;
    this.safeText = null;
    this.status = "saved";
    this.remember(id);
    this.host.show(result.file, { previousText, text: item.entry.text, sectionId });
    this.host.update();
    return true;
  }

  /** True if the open drawing can be left. Says why if not. */
  private leave(): boolean {
    if (this.canLeave()) return true;
    this.host.say("This drawing is not saved in the browser. Download it first, so that its changes are not lost.");
    return false;
  }

  /**
   * Save until nothing waits, so that another drawing can open. False, with a
   * message, if the store refused the open drawing and the switch would lose it.
   */
  private async settle(): Promise<boolean> {
    if (!this.leave()) return false;
    do { await this.save(); } while (this.pending && this.status !== "unsaved");
    return this.leave();
  }

  /** The other drawings that open, newest first. */
  private others(): string[] {
    return this.rows().filter((row) => !row.open && row.readable).map((row) => row.id);
  }

  // ------------------------------------------------------------- commands

  /**
   * Open the drawing of the last visit. `prefer` is the drawing that this tab
   * had open. Without a stored drawing, a new one with the title "Untitled" opens.
   */
  start(prefer: string | null = null, alternatives: readonly string[] = []): Promise<void> {
    return this.enqueue(async () => {
      const wanted = [prefer, ...alternatives];
      if (await this.tryReload()) {
        try { wanted.push(await this.store.lastOpen()); } catch { /* open the newest */ }
        wanted.push(...this.others());
        for (const id of wanted) {
          try { if (id !== null && this.items.get(id)?.readable && await this.load(id)) return; } catch { break; }
        }
      }
      await this.create(newSchematic(this.unique(DEFAULT_TITLE)));
    });
  }

  /** The open drawing changed. It is saved soon. */
  changed(file: Schematic): void {
    if (!this.current) return;
    this.pending = file;
    this.clearTimer();
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.delay);
    this.setStatus(this.status === "unsaved" ? "unsaved" : "saving");
  }

  /** Save now, without the wait. */
  flush(): Promise<void> {
    if (!this.pending) return this.chain;
    this.clearTimer();
    return this.enqueue(() => this.save());
  }

  /** A note about the change that the store does not have yet, or null. The page keeps it when it goes away. */
  note(): string | null {
    // A new drawing on its way to the store has no pending change, only the text that is sent.
    const text = this.pending ? write(this.pending) : this.sending;
    if (!this.current || text === null) return null;
    if (this.pending && !read(text).ok) return null;
    const note: Note = { id: this.current.id, count: this.current.count, sending: this.sending, text };
    return JSON.stringify(note);
  }

  /**
   * Save the change of a note from an earlier visit. Call it before `start`.
   * If the stored drawing changed after the note, the note becomes a new
   * drawing. True if the note is not needed any more.
   */
  recover(json: string): Promise<boolean> {
    return this.enqueue(async () => {
      const note = noteOf(json);
      const result = note && read(note.text);
      if (!note || !result?.ok) return true;
      try {
        await this.reload();
        // A write fails if another tab wrote first, perhaps the same note. Then look at the stored drawing again.
        for (let tries = 0; tries < 3; tries++) {
          const record = await this.store.get(note.id);
          const entry = record ? entryOf(record) : null;
          if (entry?.text === note.text) return true;
          const landed = entry !== null && note.sending !== null && entry.text === note.sending && entry.count === (note.count ?? 0) + 1;
          if (!(record ? entry?.count === note.count || landed : note.count === null)) break;
          const next: Entry = {
            id: note.id, title: result.file.title, text: note.text, modified: this.now(), downloaded: entry?.downloaded ?? null, count: (entry?.count ?? 0) + 1,
          };
          if (await this.store.put(next, entry?.count ?? null)) return true;
        }
        const title = this.unique(`${result.file.title || DEFAULT_TITLE} (copy)`);
        // The same note always gives the same ID, so two tabs that start together keep one copy.
        const copy: Entry = { id: `${note.id}-${hash(note.text)}`, title, text: write({ ...result.file, title }), modified: this.now(), downloaded: null, count: 1 };
        if (!await this.store.put(copy, null)) return (await this.store.get(copy.id)) !== undefined;
        this.host.say(`Another tab changed or deleted "${result.file.title}" before your last change was saved. Your version is in the list as "${title}".`);
        return true;
      } catch {
        return false;   // the next visit tries again
      }
    });
  }

  /** Read the list again, for example after another tab worked. */
  refresh(): Promise<void> {
    return this.enqueue(async () => { await this.tryReload(); this.host.update(); });
  }

  /** Open another drawing of the list. */
  open(id: string, sectionId: string | null = null): Promise<void> {
    return this.inOrder(() => this.openNow(id, sectionId));
  }

  /** The same, for an action that already runs in order. */
  openNow(id: string, sectionId: string | null = null): Promise<void> {
    return this.enqueue(async () => {
      if (id === this.current?.id || !await this.settle()) return;
      let opened = false;
      try { opened = await this.load(id, sectionId); } catch { /* said below */ }
      if (!opened) {
        await this.tryReload();
        this.host.say(this.items.has(id)
          ? "This drawing cannot be opened: its stored text has problems. You can download the text."
          : "This drawing is not in the browser any more.");
        this.host.update();
      }
    });
  }

  /** Make a new, empty drawing and open it. */
  add(): Promise<void> {
    return this.enqueueSwitch(async () => {
      if (!this.leave()) return;
      await this.tryReload();
      if (!await this.settle()) return;
      await this.create(newSchematic(this.unique(DEFAULT_TITLE)));
    });
  }

  /**
   * Open a file text as a new drawing. It never replaces a stored drawing.
   * With problems in the text, nothing changes. A second drawing with the same
   * title gets " (2)".
   */
  async addFile(text: string): Promise<{ readonly opened: boolean; readonly problems: readonly string[]; readonly message?: string }> {
    const result = read(text);
    if (!result.ok) return { opened: false, problems: result.problems };
    const opened = await this.enqueueSwitch(async () => {
      if (!this.leave()) return false;
      await this.tryReload();
      if (!await this.settle()) return false;
      await this.create({ ...result.file, title: this.unique(result.file.title) });
      return true;
    });
    return { opened, problems: [], ...(result.message && {message: result.message}) };
  }

  /** Make a copy of a drawing. The open drawing stays open. */
  duplicate(id: string): Promise<void> {
    return this.enqueue(async () => {
      if (id === this.current?.id) await this.save();
      try {
        await this.reload();
        const entry = this.items.get(id)?.entry;
        const result = entry ? read(entry.text) : null;
        // The open drawing can be newer than the store, if the store refused it.
        const file = id === this.current?.id && this.pending ? this.pending : result?.ok ? result.file : null;
        if (!file) { this.host.say("This drawing cannot be copied: its stored text has problems."); return; }
        const title = this.unique(`${file.title || DEFAULT_TITLE} (copy)`);
        const drawingId=this.newId();
        const history=file.revisions.map(r=>isRevision(r) ? {...r,drawingId} : r);
        const copy: Entry = { id:drawingId, title, text: write({ ...file, title, revisions:history }), modified: this.now(), downloaded: null, count: 1 };
        if (!await this.store.put(copy, null)) throw new Error("The ID is in use.");
        await this.reload();
        this.host.say(`Made the copy "${title}".`);
      } catch {
        this.host.say("The copy was not made, because the browser did not save it.");
      }
      this.host.update();
    });
  }

  /** Give a stored drawing that is not open a new title. */
  rename(id: string, title: string): Promise<void> {
    return this.enqueue(async () => {
      const clean = cleanTitle(title);
      if (clean === "" || id === this.current?.id) return;
      try {
        const record = await this.store.get(id);
        const entry = record && entryOf(record);
        const result = entry ? read(entry.text) : null;
        if (!entry || !result?.ok) { this.host.say("This drawing cannot be renamed: its stored text has problems."); return; }
        if (entry.title === clean) return;
        const next: Entry = { ...entry, title: clean, text: write({ ...result.file, title: clean }), modified: this.now(), count: entry.count + 1 };
        if (!await this.store.put(next, entry.count)) this.host.say(`"${entry.title}" changed in another tab at the same moment. Try again.`);
      } catch {
        this.host.say("The new title was not saved, because the browser did not save it.");
      }
      await this.tryReload();
      this.host.update();
    });
  }

  /**
   * Delete a drawing. If it is the open one, the next drawing opens, or a new
   * one. Gives a way to put the drawing back, or null if nothing was deleted.
   */
  remove(id: string, prefer?: { drawingId: string; sectionId: string | null }): Promise<Removed | null> {
    return this.enqueueSwitch(async () => {
      const wasOpen = id === this.current?.id;
      if (wasOpen) await this.save();
      let record: Stored | undefined;
      if (wasOpen && this.pending && this.current) {
        // The store refused the newest version of the open drawing. It is kept from memory.
        const file = this.pending;
        record = { id, title: file.title, text: write(file), modified: this.now(), downloaded: this.current.downloaded, count: (this.current.count ?? 0) + 1 };
      }
      try {
        record ??= await this.store.get(id);
        await this.store.remove(id);
      } catch {
        // Only a drawing that the store never took can go away without the store.
        if (!wasOpen || !this.current || this.current.count !== null) {
          this.host.say("The drawing was not deleted, because the browser storage did not answer.");
          return null;
        }
      }
      if (!record) { await this.tryReload(); this.host.update(); return null; }
      const gone = record;
      const title = typeof gone["title"] === "string" && gone["title"] !== "" ? gone["title"] : DEFAULT_TITLE;
      this.items.delete(id);
      this.checked.delete(id);
      /** The empty drawing that opened because no other drawing was left. */
      let filler: { id: string; text: string } | null = null;
      if (wasOpen) {
        this.clearTimer();
        this.current = null;
        this.pending = null;
        let opened = false;
        for (const next of new Set([prefer?.drawingId, ...this.others()])) {
          if (!next || next === id) continue;
          const section = next === prefer?.drawingId ? prefer.sectionId : null;
          try { if (await this.load(next, section)) { opened = true; break; } } catch { break; }
        }
        if (!opened) {
          const file = newSchematic(this.unique(DEFAULT_TITLE));
          filler = { id: await this.create(file), text: write(file) };
        }
      }
      this.host.update();
      return {
        title,
        undo: () => this.enqueueSwitch(async () => {
          try {
            if (!await this.store.put(gone, null)) { this.host.say(`"${title}" is in the list again already.`); return; }
          } catch {
            this.host.say(`"${title}" was not put back, because the browser did not save it.`);
            return;
          }
          await this.tryReload();
          if (wasOpen && await this.settle()) {
            const back = this.current;
            let opened = false;
            try { opened = await this.load(id); } catch { /* the drawing is in the list */ }
            // The empty drawing that took its place goes away again, if nothing was drawn in it.
            if (opened && this.current?.id === id && filler && back?.id === filler.id && back.text === filler.text && back.count === 1) {
              try { await this.store.remove(filler.id); this.items.delete(filler.id); } catch { /* it stays in the list */ }
            }
          }
          this.host.update();
        }),
      };
    });
  }

  /** The open drawing as a file. Call `downloaded` when the browser took it. */
  async file(): Promise<{ readonly id: string; readonly name: string; readonly text: string } | null> {
    await this.flush();
    return this.enqueue(async () => {
      const current = this.current;
      if (!current) return null;
      const text = this.pending ? write(this.pending) : current.text;
      return text === null ? null : { id: current.id, name: fileName(this.title), text };
    });
  }

  /** The browser took the text of the open drawing as a download. */
  downloaded(id: string, text: string): Promise<void> {
    return this.enqueue(async () => {
      const current = this.current;
      if (!current || current.id !== id) return;
      this.safeText = text;
      if (current.count !== null && current.text === text) {
        const entry: Entry = { id, title: current.title, text, modified: current.modified, downloaded: this.now(), count: current.count + 1 };
        try {
          if (await this.store.put(entry, current.count)) {
            this.current = entry;
            this.items.set(id, { record: entry, entry, readable: true });
            this.checked.set(id, { count: entry.count, length: text.length, readable: true });
          }
        } catch { /* the list keeps the old download time */ }
      }
      this.host.update();
    });
  }

  /** The stored text of a drawing that cannot be opened, as a file. */
  raw(id: string): Promise<{ readonly name: string; readonly text: string } | null> {
    return this.enqueue(async () => {
      let record: Stored | undefined;
      try { record = await this.store.get(id); } catch { record = this.items.get(id)?.record; }
      if (!record) return null;
      const title = typeof record["title"] === "string" ? record["title"] : DEFAULT_TITLE;
      const text = typeof record["text"] === "string" ? record["text"] : JSON.stringify(record, null, 2);
      return { name: fileName(`${title} (stored text)`, ".txt"), text };
    });
  }
}
