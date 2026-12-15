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

/** A caller can also compare the stored contents when the count alone is insufficient. */
type Expected = number | null | ((record: Stored) => boolean);

function matches(record: Stored | undefined, expected: Expected): boolean {
  if (expected === null) return record === undefined;
  return !!record && (typeof expected === "number" ? record.count === expected : expected(record));
}

export interface Store {
  /** Every record, as stored. */
  all(): Promise<Stored[]>;
  get(id: string): Promise<Stored | undefined>;
  /**
   * Write a record if the stored record has the count `expected` (null: there
   * is no record with this ID). The check and the write are one step.
   * False means that the stored record is different, and nothing was written.
   */
  put(record: Stored, expected: Expected): Promise<boolean>;
  /** Return the removed record. With an expected count, leave a newer record in place. */
  remove(id: string, expected?: Expected): Promise<Stored | undefined>;
  /** The drawing that was open last, in any tab. */
  lastOpen(): Promise<string | null>;
  setLastOpen(id: string): Promise<void>;
}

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
      if (!matches(records.get(record.id),expected)) return false;
      records.set(record.id, record);
      store.writes++;
      return true;
    },
    async remove(id,expected) {
      await check();
      const old = records.get(id);
      if (expected !== undefined && !matches(old,expected)) return undefined;
      records.delete(id);
      return old;
    },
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
        if (!matches(request.result as Stored | undefined,expected)) { answer(false); return; }
        drawings.put(record);
        answer(true);
      };
    }),
    remove: (id,expected) => run<Stored | undefined>([DRAWINGS], "readwrite", (tx,answer) => {
      const records = tx.objectStore(DRAWINGS), request = records.get(id);
      request.onsuccess = () => {
        const old = request.result as Stored | undefined;
        if (!old || expected !== undefined && !matches(old,expected)) { answer(undefined); return; }
        records.delete(id);
        answer(old);
      };
    }),
    lastOpen: () => run<string | null>([SETTINGS], "readonly", (tx, answer) => {
      const request = tx.objectStore(SETTINGS).get("open");
      request.onsuccess = () => answer(typeof request.result === "string" ? request.result : null);
    }),
    setLastOpen: (id) => run<void>([SETTINGS], "readwrite", (tx) => { tx.objectStore(SETTINGS).put(id, "open"); }),
  };
}
