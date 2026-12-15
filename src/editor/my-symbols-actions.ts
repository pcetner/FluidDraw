import { addType } from "../core/library";
import { equalData } from "../core/json";
import type { OwnType } from "../core/model";
import { allTypes } from "../core/parts";
import { lettersFree, MAX_LETTERS } from "../core/names";
import { readOwnType } from "../core/read-library";
import type { Drawing } from "../core/states";
import { browserStore } from "./store";
import type { Store, Stored } from "./store";
import { freeValue } from "./symbol-type-actions";

export const mySymbolsStore = browserStore("fluiddraw-my-symbols");

const changedElsewhere = "Another tab changed this symbol. Open My symbols to see the saved copy.";

function storedType(record: Stored): OwnType | undefined {
  try {
    const type = readOwnType(record.type,"a saved symbol");
    if (type.id === record.id) return type;
  } catch { /* A damaged definition can be replaced. */ }
  return undefined;
}

function savedCount(record?: Stored) {
  const count = record?.count;
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

// A removed symbol's identifier and count can both be reused by another tab.
function sameRecord(old: Stored) {
  const count = savedCount(old), type = storedType(old);
  return (current: Stored) => savedCount(current) === count &&
    (type ? equalData(current.type,type) : storedType(current) === undefined);
}

export async function keepSymbol(store: Store, type: OwnType): Promise<string> {
  readOwnType(type, "the saved symbol");
  let written: boolean;
  let replaced = false;
  try {
    const records = await store.all();
    const same = records.find(r=>(r.id===type.id || r.origin===type.id) && storedType(r)?.name===type.name);
    const occupied = new Set(records.filter(r=>r.id!==type.id || storedType(r)).map(r=>r.id));
    const id = same?.id ?? freeValue(type.id,key=>!occupied.has(key),64,"-");
    const old = records.find(r=>r.id===id), count = savedCount(old);
    const saved = id === type.id ? type : {...type,id};
    if (typeof count === "number" && equalData(old?.type,saved)) return `"${type.name}" is already in My symbols.`;
    const next = typeof count === "number" && count < Number.MAX_SAFE_INTEGER ? count+1 : 1;
    written = await store.put({...old,id,origin:old?.origin ?? type.id,count:next,type:saved},old ? sameRecord(old) : null);
    replaced = !!old;
  } catch {
    throw new Error("The browser could not keep this symbol. Its storage may be full or unavailable.");
  }
  if (!written) throw new Error(changedElsewhere);
  return replaced ? `Replaced "${type.name}" in My symbols.` : `Saved "${type.name}" in My symbols.`;
}

export async function removeSymbol(store: Store, type: OwnType) {
  const current = await store.get(type.id);
  if (!current || !equalData(current.type,type)) throw new Error(changedElsewhere);
  const removed = await store.remove(type.id,sameRecord(current));
  if (!removed) throw new Error(changedElsewhere);
  return async () => {
    if (!await store.put(removed,null)) throw new Error("The symbol could not be restored because its identifier is in use.");
  };
}

export async function savedSymbols(store: Store): Promise<{types: OwnType[]; damaged: number}> {
  const types: OwnType[] = [];
  let damaged = 0;
  for (const record of await store.all()) {
    const type = storedType(record);
    if (type) types.push(type); else damaged++;
  }
  return { types: types.sort((a,b) => a.name.localeCompare(b.name)), damaged };
}

/** Compute the document used for a drag preview. Only its successful drop commits it. */
export function copyIntoDrawing(d: Drawing, saved: OwnType): {drawing: Drawing; type: OwnType} {
  const types = allTypes(d.doc), owns = d.doc.library?.types ?? [];
  const compatible = owns.find(t => equalData(t,saved));
  if (compatible) return { drawing: d, type: compatible };
  function availableNames(except?: string) {
    const name = freeValue(saved.name,v => types.every(t => t.type === except || t.name.toLowerCase() !== v.toLowerCase()),80," ");
    const letters = freeValue(saved.letters,v => lettersFree(d.doc,d.naming,v,except),MAX_LETTERS);
    return {name,letters};
  }
  const names = availableNames();
  const renamed = names.name !== saved.name || names.letters !== saved.letters;
  let existing: OwnType | undefined;
  const id = freeValue(saved.id,v => {
    const taken = types.find(t => t.type === v);
    if (!taken) return v !== saved.id || !renamed;
    if (v === saved.id) return false;
    const own = owns.find(t => t.id === v);
    if (!own || !equalData(own,{ ...saved,id:v,...availableNames(v) })) return false;
    existing = own;
    return true;
  },64,"-");
  if (existing) return {drawing:d,type:existing};
  const type = { ...saved, id,...names };
  return { drawing: addType(d,type).drawing, type };
}
