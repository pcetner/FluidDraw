import type { Json, JsonObject, Schematic } from "./file";
import { decodeDrawing, parseFileText, read, write, MAX_SIZE } from "./file";
import { permanentId } from "./model";
import { sourceId } from "./child";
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
const validDate = (s: string) => /^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s));

export function isRevision(value: Json): value is Revision {
  return object(value) && typeof value.label === "string" && typeof value.date === "string" &&
    typeof value.snapshot === "number" && Array.isArray(value.content) &&
    Array.isArray(value.changes) && value.changes.every(s => typeof s === "string");
}

export function revisions(file: Schematic): Revision[] {
  return file.revisions.filter(isRevision);
}

interface Archive {
  pool: Json[];
  damaged: Set<number>;
  copies: Map<number, Schematic>;
  sizes: Map<number, number>;
}
const archives = new WeakMap<readonly Json[], Archive>();

export function checkRevisionBlocks(blocks: readonly Json[]): string | undefined {
  if (!blocks.length || archives.has(blocks)) return;
  const pool: Json[] = [], labels = new Set<string>(), checkedLists = new Set<number>(), checkedGroups = new Set<number>();
  const archive: Archive = {pool, damaged:new Set(), copies:new Map(), sizes:new Map()};
  const checkedSnapshots = new Set<number>();
  function validList(ref: Json | undefined, limit: number): boolean {
    if (!index(ref, limit)) return false;
    if (checkedLists.has(ref)) return true;
    const groups = pool[ref];
    if (!Array.isArray(groups)) return false;
    for (const group of groups) {
      if (!index(group, ref)) return false;
      if (checkedGroups.has(group)) continue;
      const rows = pool[group];
      if (!Array.isArray(rows) || !rows.length || rows.length > GROUP_SIZE || !rows.every(i => index(i, group))) return false;
      checkedGroups.add(group);
    }
    checkedLists.add(ref);
    return true;
  }
  for (const block of blocks) {
    if (!isRevision(block)) continue; // Preserve unknown entries from the reserved field in version 1.
    if (!validLabel(block.label) || labels.has(block.label)) return "Give each revision a unique label other than now.";
    labels.add(block.label);
    const issue = `Revision ${block.label} has`;
    if (!validDate(block.date)) return issue + " an invalid date.";
    if (block.drawingId!==undefined && !singleLine(block.drawingId)) return issue+" an invalid drawing identifier.";
    if (block.author !== undefined && !singleLine(block.author)) return issue + " an invalid author name.";
    if (!block.changes.every(singleLine)) return issue + " an invalid list of changes.";
    for (const value of block.content) pool.push(value);
    const manifest = pool[block.snapshot];
    if (!index(block.snapshot, pool.length) || !object(manifest))
      return issue + " an invalid snapshot reference.";
    if (checkedSnapshots.has(block.snapshot)) continue;
    const split = "fields" in manifest;
    const header = split ? manifest.fields : index(manifest.header, block.snapshot) && pool[manifest.header];
    if (!object(header) || "revisions" in header || listKeys.some(key => key in header))
      return issue + " an invalid snapshot header.";
    if (split) {
      for (const [key, ref] of Object.entries(header)) {
        if (!index(ref, block.snapshot)) return issue + ` an invalid reference for ${key}.`;
        if (key !== "library") continue;
        const library = pool[ref];
        if (!object(library)) return issue + " an invalid library reference.";
        for (const [name, i] of Object.entries(library)) {
          if (name === "types" || name === "symbols" ? !validList(i, ref) : !index(i, ref))
            return issue + ` an invalid reference for library.${name}.`;
        }
      }
    }
    for (const key of listKeys) {
      if (!validList(manifest[key], block.snapshot)) return issue + ` an invalid reference for ${key}.`;
    }
    checkedSnapshots.add(block.snapshot);
    try { decodeCopy(archive, block); }
    catch { archive.damaged.add(block.snapshot); }
  }
  archives.set(blocks, archive);
}

function archiveOf(file: Schematic): Archive {
  const issue = checkRevisionBlocks(file.revisions);
  if (issue) throw new Error(issue);
  return archives.get(file.revisions)!;
}

export function revisionDamaged(file: Schematic, block: Revision): boolean {
  return archiveOf(file).damaged.has(block.snapshot);
}

export function damageMessage(label: string): string {
  return `Revision ${label} is damaged and cannot be opened or compared.`;
}

export function lastReadable(file: Schematic): Revision | undefined {
  return revisions(file).reverse().find(r => !revisionDamaged(file, r));
}

export function nextLabel(file: Schematic): string {
  const labels = new Set(revisions(file).map(r => r.label));
  const last = revisions(file).at(-1)?.label ?? "";
  let number = /^\d{1,14}$/.test(last) ? Number(last) + 1 : labels.size + 1;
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

export function revisionCopy(file: Schematic, label: string): Schematic {
  if (label === "now") return openCopy(write(withoutHistory(file)));
  const history = revisions(file), block = history.find(r => r.label === label);
  if (!block) throw new Error(`There is no revision labeled "${label}".`);
  const archive = archiveOf(file);
  if (archive.damaged.has(block.snapshot)) throw new Error(damageMessage(label));
  return archive.copies.get(block.snapshot) ?? decodeCopy(archive, block);
}

function decodeCopy({pool, sizes, copies}: Archive, block: Revision): Schematic {
  const manifest = pool[block.snapshot] as JsonObject;
  let length = 0;
  function entry(ref: number): Json {
    const value = pool[ref]!;
    let size = sizes.get(ref);
    if (size === undefined) { size = JSON.stringify(value).length; sizes.set(ref, size); }
    length += size;
    if (length > MAX_SIZE) throw new Error("The revision is too large to open.");
    return value;
  }
  function list(ref: number) {
    const rows: Json[] = [];
    for (const group of pool[ref] as number[]) for (const i of pool[group] as number[]) {
      if (rows.length) length++;
      rows.push(entry(i));
    }
    return rows;
  }
  const raw: Record<string, Json> = {};
  if (object(manifest.fields)) {
    for (const [key, ref] of Object.entries(manifest.fields)) {
      if (key === "library") {
        const fields = pool[ref as number] as Record<string, number>;
        raw.library = Object.fromEntries(Object.entries(fields).map(([k, i]) =>
          [k, k === "types" || k === "symbols" ? list(i) : entry(i)]));
      } else raw[key] = entry(ref as number);
    }
  } else Object.assign(raw, entry(manifest.header as number));
  for (const key of listKeys) raw[key] = list(manifest[key] as number);
  // The expansion limit also includes the keys and punctuation of the assembled objects.
  if (JSON.stringify(raw).length > MAX_SIZE) throw new Error("The revision is too large to open.");
  const result = decodeDrawing(raw);
  if (!result.ok) throw new Error(result.problems.join(" "));
  if (copies.size >= 2) copies.delete(copies.keys().next().value!);
  copies.set(block.snapshot, result.file);
  return result.file;
}

function draftFrom(file: Schematic, latest: Schematic): string[] {
  const last = lastReadable(file);
  if (last) return changeRows(revisionCopy(file, last.label), latest).map(row => row.text);
  return [revisions(file).length ? "Saved the current drawing." : "First revision."];
}
export function revisionDraft(file: Schematic): string[] {
  return draftFrom(file, revisionCopy(file, "now"));
}

export interface SaveOptions {
  label?: string;
  author?: string;
  changes?: readonly string[];
  date?: Date;
  overwrite?: boolean;
}
export function saveRevision(file: Schematic, options: SaveOptions = {}): Schematic {
  const history = revisions(file), label = options.label?.trim() ?? nextLabel(file);
  if (!validLabel(label)) throw new Error("Give the revision a label other than now.");
  const existing = history.find(r => r.label === label);
  if (existing && !options.overwrite) throw new Error(`Revision ${label} already exists. Choose another label.`);
  // Compare and archive the same representation, including the writer's coordinate precision.
  const text = write(withoutHistory(file));
  const latest = openCopy(text), draft = existing ? changeRows(revisionCopy(file,label),latest).map(row=>row.text) : draftFrom(file, latest);
  if (!draft.length) throw new Error(`No changes since revision ${existing?.label ?? lastReadable(file)!.label}.`);
  const author = options.author?.trim();
  if (author && !singleLine(author)) throw new Error("Type the author name on one line.");
  const changes = (options.changes ?? draft).map(s => s.trim()).filter(Boolean);
  if (!changes.every(singleLine)) throw new Error("Put each change on a separate line.");

  const content: Json[] = [], seen = new Map<string, number>();
  let count = 0;
  for (const r of history) for (const value of r.content) seen.set(JSON.stringify(value), count++);
  function intern(value: Json, refs: readonly number[] = []): number {
    const key = JSON.stringify(value), old = seen.get(key);
    // A data record can look like a list of references. Every reference must point backward.
    if (old !== undefined && refs.every(ref => ref < old)) return old;
    const i = count++;
    seen.set(key, i);
    content.push(value);
    return i;
  }
  const raw = JSON.parse(text) as Record<string, Json>;
  delete raw.revisions;
  const lists: Record<string, number> = {};
  function internList(rows: readonly Json[]) {
    const indices = rows.map(row => intern(row)), groups: number[] = [];
    for (let i = 0; i < indices.length; i += GROUP_SIZE) {
      const group = indices.slice(i, i + GROUP_SIZE);
      groups.push(intern(group, group));
    }
    return intern(groups, groups);
  }
  for (const key of listKeys) {
    lists[key] = internList(raw[key] as Json[]);
    delete raw[key];
  }
  const fields: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "library") {
      const library = Object.fromEntries(Object.entries(value as JsonObject).map(([k, v]) =>
        [k, k === "types" || k === "symbols" ? internList(v as Json[]) : intern(v)]));
      fields.library = intern(library, Object.values(library));
    } else fields[key] = intern(value);
  }
  const snapshot = intern({...lists, fields}, [...Object.values(lists), ...Object.values(fields)]);
  const drawingId = history.length ? sourceId(file) : permanentId();
  const block: Revision = { label, date: (options.date ?? new Date()).toISOString(), ...(drawingId && {drawingId}), ...(author && {author}), changes, content, snapshot };
  if (!validDate(block.date)) throw new Error(`Revision ${label} has an invalid date.`);
  // References in later snapshots are absolute. Move the suffix of the pool
  // into the overwritten block so that all references still point backward.
  const start = existing ? file.revisions.indexOf(existing) : file.revisions.length;
  const later = file.revisions.slice(start).filter(isRevision);
  const result = { ...file, revisions: existing ? [...file.revisions.slice(0,start),
    {...block,content:[...later.flatMap(r=>r.content),...content]},
    ...file.revisions.slice(start+1).map(r=>isRevision(r) ? {...r,content:[]} : r)] : [...file.revisions, block] };
  // Check the size and nesting of the complete archive before an editor commits the undo step.
  const checked = parseFileText(write(result));
  if (!checked.ok) throw new Error(checked.problems.join(" "));
  const prior = file.revisions.length ? archiveOf(file) : undefined;
  archives.set(result.revisions, {pool:[...prior?.pool ?? [], ...content], damaged:new Set(prior?.damaged),
    copies:new Map([[snapshot, latest]]), sizes:new Map()});
  return result;
}
