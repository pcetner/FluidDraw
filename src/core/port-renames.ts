// A null entry removes the original port even if the new symbol reuses its name.
export type PortRenames = Readonly<Record<string,string | null>>;

export function matchPorts(before: readonly {name:string}[], after: readonly {name:string}[], renames: PortRenames) {
  const old = new Set(before.map(p => p.name)), next = new Set(after.map(p => p.name));
  for (const [from,to] of Object.entries(renames)) {
    if (!old.has(from)) throw new Error(`The original symbol has no port named "${from}".`);
    if (to !== null && !next.has(to)) throw new Error(`The changed symbol has no port named "${to}".`);
  }
  const oldForNew = new Map<string,string>();
  for (const from of old) {
    const to = Object.hasOwn(renames,from) ? renames[from] : from;
    if (to == null || !next.has(to)) continue;
    if (oldForNew.has(to)) throw new Error(`Two original ports cannot both become port "${to}".`);
    oldForNew.set(to,from);
  }
  return oldForNew;
}
