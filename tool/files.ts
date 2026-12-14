import { open, readFile, realpath, rename, link, unlink, lstat, stat, chmod } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { checkedWrite, read } from "../src/core/file";
import type { Schematic } from "../src/core/file";

export class Usage extends Error {}
export class FileError extends Error {}

function outside(root: string, path: string) {
  const rel = relative(root, path);
  return rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel);
}

export class Files {
  private constructor(private readonly root?: string) {}
  static async under(root?: string) {
    if (root === undefined) return new Files();
    const folder = await realpath(resolve(root));
    if (!(await stat(folder)).isDirectory()) throw new Usage("Choose an existing folder for --root.");
    return new Files(folder);
  }

  async path(input: string, suffix: ".fluid.json" | ".svg" | ".json"): Promise<string> {
    if (!input.endsWith(suffix) || input.includes("\0")) throw new Usage(`Choose a file whose name ends with ${suffix}.`);
    const path = resolve(this.root ?? ".", input);
    if (process.platform === "win32" && (path.startsWith("\\\\?\\") || path.startsWith("\\\\.\\") ||
      path.slice(2).includes(":") || path.split("\\").some((s) => /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s)))) {
      throw new Usage("Choose an ordinary file path.");
    }
    const check = (p: string) => {
      if (this.root && outside(this.root, p)) throw new Usage("Choose a file inside the folder given by --root.");
      return p;
    };
    check(path);
    const target = check(join(await realpath(dirname(path)), basename(path)));
    const info = await lstat(target).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (info?.isSymbolicLink()) {
      const actual = check(await realpath(target));
      if (!actual.endsWith(suffix) || !(await stat(actual)).isFile()) throw new Usage(`Choose a link to a regular ${suffix} file.`);
      return actual;
    }
    if (info && !info.isFile()) throw new Usage("Choose a regular file.");
    return target;
  }

  async load(input: string) {
    const path = await this.path(input, ".fluid.json");
    const bytes = await readFile(path);
    let text: string;
    try { text = new TextDecoder("utf-8", {fatal: true}).decode(bytes); }
    catch { throw new FileError("The file contains invalid UTF-8 text. Open a lossless copy of the drawing."); }
    const result = read(text, true);
    if (!result.ok) throw new FileError(result.problems.join("\n"));
    return {file: result.file, path, bytes};
  }
}

// Refuse a write when the canonical file would drop information (for
// example, a coordinate more precise than the file writer can represent).
export function checkedText(file: Schematic): string {
  const check = checkedWrite(file);
  if (!check.ok) throw new FileError(check.problems.join("\n"));
  return check.text;
}

// A hard link publishes a complete new file with exclusive-create semantics.
// A rename publishes a replacement. Both operations stay in one directory.
export async function save(path: string, text: string, options: {newFile?: boolean; expected?: Buffer} = {}) {
  const temp = join(dirname(path), ".fluiddraw-" + randomUUID() + ".tmp");
  const handle = await open(temp, "wx", 0o600);
  try {
    try { await handle.writeFile(text, "utf8"); } finally { await handle.close(); }
    if (options.newFile) {
      try { await link(temp, path); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new FileError("A file already exists there. Choose a new schematic file name.");
        throw error;
      }
    } else {
      if (options.expected) {
        await chmod(temp, (await stat(path)).mode & 0o777);
        if (!(await readFile(path)).equals(options.expected)) throw new FileError("The file changed during this edit. Read it again before retrying.");
      }
      await rename(temp, path);
    }
  } finally {
    await unlink(temp).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
  }
}

// Serialize editors in separate tool processes. The lock contains no drawing data.
export async function editing<T>(path: string, run: () => Promise<T>): Promise<T> {
  const lock = path + ".lock";
  const handle = await open(lock, "wx").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "EEXIST") throw new FileError(`Another edit holds ${lock}. Retry after it finishes, or remove the lock if its process has stopped.`);
    throw e;
  });
  try { return await run(); } finally { await handle.close(); await unlink(lock); }
}
