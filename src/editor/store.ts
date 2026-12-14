// Where the drawings are kept between visits. The page uses the browser
// database (IndexedDB). Tests use the memory version.

/** One stored drawing. */
export type Entry = {
  readonly id: string;
  readonly title: string;
  /** The file text. */
  readonly text: string;
  /** Time of the last change, in milliseconds. */
  readonly modified: number;
  /** Time of the last download, or null. */
  readonly downloaded: number | null;
  /** Goes up by 1 at each save. A save that sees another number knows that another tab saved. */
  readonly count: number;
};

/** A record as it is in the store. A damaged record still has its ID. */
export type Stored = { readonly id: string } & Readonly<Record<string, unknown>>;

export interface Store {
  /** Every record, as stored. */
  all(): Promise<Stored[]>;
  get(id: string): Promise<Stored | undefined>;
  /**
   * Write a record if the stored record has the count `expected` (null: there
   * is no record with this ID). The check and the write are one step.
   * False means that the stored record is different, and nothing was written.
   */
  put(record: Stored, expected: number | null): Promise<boolean>;
  remove(id: string): Promise<void>;
  /** The drawing that was open last, in any tab. */
  lastOpen(): Promise<string | null>;
  setLastOpen(id: string): Promise<void>;
}

const countOf = (record: Stored | undefined): unknown => (record === undefined ? null : record["count"]);

/** A store in memory. `fail` makes every call fail, as a full or missing browser store does. */
export interface MemoryStore extends Store {
  fail: boolean;
  /** The number of records written so far. */
  writes: number;
  readonly records: Map<string, Stored>;
}

export function memoryStore(): MemoryStore {
  const records = new Map<string, Stored>();
  let open: string | null = null;
  const store: MemoryStore = {
    fail: false,
    writes: 0,
    records,
    // Each call gives its answer one step later, as the browser database does.
    async all() { await check(); return [...records.values()]; },
    async get(id) { await check(); return records.get(id); },
    async put(record, expected) {
      await check();
      if (countOf(records.get(record.id)) !== expected) return false;
      records.set(record.id, record);
      store.writes++;
      return true;
    },
    async remove(id) { await check(); records.delete(id); },
    async lastOpen() { await check(); return open; },
    async setLastOpen(id) { await check(); open = id; },
  };
  async function check(): Promise<void> {
    await Promise.resolve();
    if (store.fail) throw new Error("The store does not work.");
  }
  return store;
}

const DATABASE = "fluiddraw";
const DRAWINGS = "drawings";
const SETTINGS = "settings";
const OPEN_TIMEOUT_MS = 4000;

/** The store in the browser database. Every call fails if the browser has no database or refuses it. */
export function browserStore(databaseName = DATABASE): Store {
  let opening: Promise<IDBDatabase> | null = null;

  const database = (): Promise<IDBDatabase> => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === "undefined") { reject(new Error("This browser has no storage for pages.")); return; }
      const timer = setTimeout(() => reject(new Error("The browser storage did not answer.")), OPEN_TIMEOUT_MS);
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DRAWINGS)) db.createObjectStore(DRAWINGS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS);
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        const db = request.result;
        // Another tab wants a newer database layout, or the browser closed the database: open it again at the next call.
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
      request.onerror = () => { clearTimeout(timer); reject(request.error ?? new Error("The browser storage did not open.")); };
    });
    opening.catch(() => { opening = null; });   // try again at the next call
    return opening;
  };

  /** Run `work` in one transaction. The answer comes when the transaction is complete. */
  async function run<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction, answer: (value: T) => void) => void): Promise<T> {
    const db = await database();
    return new Promise<T>((resolve, reject) => {
      let result: T | undefined;
      let tx: IDBTransaction;
      try { tx = db.transaction(stores, mode); } catch (error) { opening = null; reject(error); return; }
      tx.oncomplete = () => resolve(result as T);
      tx.onerror = () => reject(tx.error ?? new Error("The browser storage refused the request."));
      tx.onabort = () => reject(tx.error ?? new Error("The browser storage stopped the request."));
      try { work(tx, (value) => { result = value; }); } catch (error) { try { tx.abort(); } catch { /* already stopped */ } reject(error); }
    });
  }

  return {
    all: () => run<Stored[]>([DRAWINGS], "readonly", (tx, answer) => {
      const request = tx.objectStore(DRAWINGS).getAll();
      request.onsuccess = () => answer(request.result as Stored[]);
    }),
    get: (id) => run<Stored | undefined>([DRAWINGS], "readonly", (tx, answer) => {
      const request = tx.objectStore(DRAWINGS).get(id);
      request.onsuccess = () => answer(request.result as Stored | undefined);
    }),
    put: (record, expected) => run<boolean>([DRAWINGS], "readwrite", (tx, answer) => {
      const drawings = tx.objectStore(DRAWINGS);
      const request = drawings.get(record.id);
      request.onsuccess = () => {
        if (countOf(request.result as Stored | undefined) !== expected) { answer(false); return; }
        drawings.put(record);
        answer(true);
      };
    }),
    remove: (id) => run<void>([DRAWINGS], "readwrite", (tx) => { tx.objectStore(DRAWINGS).delete(id); }),
    lastOpen: () => run<string | null>([SETTINGS], "readonly", (tx, answer) => {
      const request = tx.objectStore(SETTINGS).get("open");
      request.onsuccess = () => answer(typeof request.result === "string" ? request.result : null);
    }),
    setLastOpen: (id) => run<void>([SETTINGS], "readwrite", (tx) => { tx.objectStore(SETTINGS).put(id, "open"); }),
  };
}
