import { addType } from "../core/library";
import { equalData } from "../core/json";
import type { OwnType } from "../core/model";
import { allTypes } from "../core/parts";
import { lettersFree, MAX_LETTERS } from "../core/names";
import { readOwnType } from "../core/read-library";
import type { Drawing } from "../core/states";
import { browserStore } from "./store";
import type { Store } from "./store";
import { freeValue } from "./symbol-type-actions";

export const mySymbolsStore = browserStore("fluiddraw-my-symbols");

export async function keepSymbol(store: Store, type: OwnType): Promise<void> {
  readOwnType(type, "the saved symbol");
  let written: boolean;
  try {
    const old = await store.get(type.id);
    if (old && equalData(old.type, type)) return;
    const count = old ? Number(old.count) : null;
    written = await store.put({ id: type.id, count: (count ?? 0)+1, type },count);
  } catch {
    throw new Error("The browser could not keep this symbol. Its storage may be full or unavailable.");
  }
  if (!written) throw new Error("Another tab changed this symbol. Open My symbols to see the saved copy.");
}

export async function savedSymbols(store: Store): Promise<{types: OwnType[]; damaged: number}> {
  const types: OwnType[] = [];
  let damaged = 0;
  for (const record of await store.all()) {
    try { types.push(readOwnType(record.type,"a saved symbol")); } catch { damaged++; }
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
