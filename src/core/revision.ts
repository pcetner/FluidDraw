import type { Json, JsonObject, Schematic } from "./file";
import { read, write, MAX_SIZE } from "./file";
import { changeRows } from "./change-text";

export type Revision = JsonObject & {
  readonly label: string;
  readonly date: string;
  readonly author?: string;
  readonly changes: readonly string[];
  readonly content: readonly Json[];
  readonly snapshot: number;
};

// A one-part edit copies at most one group of references and the short list of groups.
const GROUP_SIZE = 32;
const listKeys = ["parts", "junctions", "lines", "states", "fluids", "children"] as const;
const object = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);
const index = (v: unknown, limit: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v < limit;
const singleLine = (s: unknown): s is string => typeof s === "string" && !!s.trim() && !/[\r\n]/.test(s);
const validLabel = (s: unknown): s is string => singleLine(s) && s === s.trim() && s.toLowerCase() !== "now";

export function isRevision(value: Json): value is Revision {
  return object(value) && ("snapshot" in value || ("label" in value && "content" in value));
}

export function revisions(file: Schematic): Revision[] {
  return file.revisions.filter(isRevision);
}

// Each record in content has a permanent zero-based index across the blocks.
// A manifest references the header and one ordered list of record indices per collection.
export function checkRevisionBlocks(blocks: readonly Json[]): string | undefined {
  const pool: Json[] = [], labels = new Set<string>(), checkedLists = new Set<number>(), checkedGroups = new Set<number>();
  for (const block of blocks) {
    if (!isRevision(block)) continue; // Preserve unknown entries from the reserved field in version 1.
    if (!validLabel(block.label) || labels.has(block.label)) return "Give each revision a unique label other than now.";
    labels.add(block.label);
    const issue = `Revision ${block.label} has`;
    if (typeof block.date !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(block.date) || !Number.isFinite(Date.parse(block.date))) return issue + " an invalid date.";
    if (block.author !== undefined && !singleLine(block.author)) return issue + " an invalid author name.";
    if (!Array.isArray(block.changes) || !block.changes.every(singleLine)) return issue + " an invalid list of changes.";
    if (!Array.isArray(block.content)) return issue + " no content list.";
    for (const value of block.content) pool.push(value);
    const manifest = pool[block.snapshot];
    if (!index(block.snapshot, pool.length) || !object(manifest) || !index(manifest.header, block.snapshot))
      return issue + " an invalid snapshot reference.";
    const header = pool[manifest.header];
    if (!object(header) || "revisions" in header || listKeys.some(key => key in header))
      return issue + " an invalid snapshot header.";
    for (const key of listKeys) {
      const ref = manifest[key];
      if (!index(ref, block.snapshot)) return issue + ` an invalid reference for ${key}.`;
      if (checkedLists.has(ref)) continue;
      const groups = pool[ref];
      if (!Array.isArray(groups)) return issue + ` an invalid list of ${key}.`;
      for (const group of groups) {
        if (!index(group, ref)) return issue + ` an invalid reference in ${key}.`;
        if (checkedGroups.has(group)) continue;
        const rows = pool[group];
        if (!Array.isArray(rows) || !rows.length || rows.length > GROUP_SIZE || !rows.every(i => index(i, group)))
          return issue + ` an invalid group of ${key}.`;
        checkedGroups.add(group);
      }
      checkedLists.add(ref);
    }
  }
}

export function nextLabel(file: Schematic): string {
  const labels = new Set(revisions(file).map(r => r.label));
  let number = labels.size + 1;
  while (labels.has(String(number))) number++;
  return String(number);
}

export function withoutHistory(file: Schematic): Schematic {
  return file.revisions.length ? { ...file, revisions: [] } : file;
}

function openCopy(text: string): Schematic {
  const result = read(text);
  if (!result.ok) throw new Error(result.problems.join(" "));
  return result.file;
}

// Keep at most two decoded copies per history.
const copies = new WeakMap<readonly Json[], Map<number, Schematic>>();
export function revisionCopy(file: Schematic, label: string): Schematic {
  if (label === "now") return openCopy(write(withoutHistory(file)));
  const history = revisions(file), block = history.find(r => r.label === label);
  if (!block) throw new Error(`There is no revision labeled "${label}".`);
  const cache = copies.get(file.revisions) ?? new Map<number, Schematic>();
  const known = cache.get(block.snapshot);
  if (known) return known;
  const pool: Json[] = [];
  for (const r of history) {
    for (const value of r.content) pool.push(value);
    if (r === block) break;
  }
  const manifest = pool[block.snapshot] as Record<string, number>;
  const raw = { ...pool[manifest.header!] as JsonObject };
  // Bound the expanded file before constructing its text. A damaged file can repeat references.
  let length = JSON.stringify(raw).length;
  for (const key of listKeys) {
    const rows: Json[] = [];
    for (const group of pool[manifest[key]!] as number[]) for (const i of pool[group] as number[]) {
      const value = pool[i]!;
      length += JSON.stringify(value).length + 1;
      if (length > MAX_SIZE) throw new Error(`The copy in revision ${label} is too large to open.`);
      rows.push(value);
    }
    raw[key] = rows;
  }
  const result = read(JSON.stringify(raw));
  if (!result.ok) throw new Error(`Revision ${label} cannot open. ${result.problems.join(" ")}`);
  if (cache.size >= 2) cache.delete(cache.keys().next().value!);
  cache.set(block.snapshot, result.file);
  copies.set(file.revisions, cache);
  return result.file;
}

function draftFrom(file: Schematic, latest: Schematic): string[] {
  const last = revisions(file).at(-1);
  return last ? changeRows(revisionCopy(file, last.label), latest).map(row => row.text) : ["First revision."];
}
export function revisionDraft(file: Schematic): string[] {
  return draftFrom(file, revisionCopy(file, "now"));
}

export interface SaveOptions {
  label?: string;
  author?: string;
  changes?: readonly string[];
  date?: Date;
}
export function saveRevision(file: Schematic, options: SaveOptions = {}): Schematic {
  const history = revisions(file), label = options.label?.trim() ?? nextLabel(file);
  if (!validLabel(label)) throw new Error("Give the revision a label other than now.");
  if (history.some(r => r.label === label)) throw new Error(`Revision ${label} already exists. Choose another label.`);
  // Compare and archive the same representation, including the writer's coordinate precision.
  const text = write(withoutHistory(file));
  const draft = draftFrom(file, openCopy(text));
  if (!draft.length) throw new Error(`No changes since revision ${history.at(-1)!.label}.`);
  const author = options.author?.trim();
  if (author && !singleLine(author)) throw new Error("Type the author name on one line.");
  const changes = (options.changes ?? draft).map(s => s.trim()).filter(Boolean);
  if (!changes.every(singleLine)) throw new Error("Put each change on a separate line.");

  const content: Json[] = [], seen = new Map<string, number>();
  let count = 0;
  for (const r of history) for (const value of r.content) seen.set(JSON.stringify(value), count++);
  function intern(value: Json): number {
    const key = JSON.stringify(value), old = seen.get(key);
    if (old !== undefined) return old;
    const i = count++;
    seen.set(key, i);
    content.push(value);
    return i;
  }
  const raw = JSON.parse(text) as Record<string, Json>;
  delete raw.revisions;
  const manifest: Record<string, number> = {};
  for (const key of listKeys) {
    const indices = (raw[key] as Json[]).map(intern), groups: number[] = [];
    for (let i = 0; i < indices.length; i += GROUP_SIZE) groups.push(intern(indices.slice(i, i + GROUP_SIZE)));
    manifest[key] = intern(groups);
    delete raw[key];
  }
  manifest.header = intern(raw);
  const snapshot = intern(manifest);
  const block: Revision = { label, date: (options.date ?? new Date()).toISOString(), ...(author && {author}), changes, content, snapshot };
  const result = { ...file, revisions: [...file.revisions, block] };
  // Check the size and nesting of the complete archive before an editor commits the undo step.
  openCopy(write(result));
  return result;
}
