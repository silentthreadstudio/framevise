/**
 * Applies `reconcile`'s actions for one host (plan § 5.5): writes and deletes files, puts a
 * hand-edited file's new version in `.fv/pending/<path>` and asks, takes an edited file away on
 * uninstall with its text kept in `.fv/kept/`, merges and unmerges config elements, and returns what
 * to record. install, update and uninstall all go through here;
 * `drift` is the read-only twin behind `install --check`.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, parse, relative } from "node:path";
import { diff } from "node:util";
import {
  type Action,
  canonicalJson,
  type FileWrite,
  type JsonValue,
  type MergeEntry,
  plannedPointer,
  reconcile,
  sha256,
} from "@framevise/hosts";
import type { Host, InstalledFile, InstalledHost, MergedEntry } from "@framevise/spec";
import { pathKey } from "@framevise/spec";
import { escaped } from "../../control/index.ts";
import {
  addElement,
  type ConfigDoc,
  holds,
  indexOf,
  loadConfig,
  removeElement,
  removeOurHooks,
  removeSingle,
  saveConfig,
  setSingle,
  valueAt,
} from "./config.ts";
import {
  below,
  firstMissing,
  guard,
  guardFile,
  keptFile,
  type Layout,
  pendingFile,
  Refusal,
  real,
  shown,
} from "./scope.ts";

/** Asks the owner a yes/no question; absent when there is no terminal to ask on. */
export type Ask = (question: string) => Promise<boolean>;

export interface Change {
  host: Host;
  /** From the host's root; a merged element also names its `pointer`. */
  path: string;
  pointer?: string;
  action: "write" | "replace" | "delete" | "merge" | "unmerge";
}

/**
 * A file kept as the owner left it: its new version waits in `pending`, or it is no longer
 * framevise's. Or, after an uninstall, his text of it, in `copy`. Or a value of a config file, which also names its `pointer`.
 */
export interface Kept {
  host: Host;
  path: string;
  pointer?: string;
  /** Where this release's version waits, from the base folder. */
  pending?: string;
  /** Where the text he wrote is now, from the base folder; the file itself is gone. */
  copy?: string;
  why: string;
}

export interface Outcome {
  changes: Change[];
  kept: Kept[];
}

/** One file's text, or undefined when there is none. */
function readAt(root: string, path: string): string | undefined {
  guard(root, path);
  try {
    return readFileSync(join(root, path), "utf8");
  } catch (e) {
    if ((e as { code?: unknown }).code === "ENOENT") return undefined;
    throw new Refusal(`${join(root, path)} cannot be read: ${(e as Error).message}`);
  }
}

/** A line as the terminal may show it: every refused character but tab escaped. */
const printable = (line: string) => line.split("\t").map(escaped).join("\t");

/** The unchanged lines shown on each side of a change. */
const CONTEXT = 2;

/**
 * The lines that differ between the owner's copy (`-`) and this release's version (`+`), with
 * `CONTEXT` unchanged lines around each change; `…` stands for the unchanged lines left out.
 */
function changedLines(mine: string, release: string): string {
  const entries = diff(mine.split("\n"), release.split("\n"));
  const shown = entries.map(() => false);
  for (const [i, [op]] of entries.entries()) {
    if (op === 0) continue;
    for (let j = Math.max(0, i - CONTEXT); j <= Math.min(entries.length - 1, i + CONTEXT); j++) {
      shown[j] = true;
    }
  }
  const out: string[] = [];
  let skipped = false;
  for (const [i, [op, line]] of entries.entries()) {
    if (!shown[i]) {
      skipped = true;
      continue;
    }
    if (skipped) out.push("…");
    skipped = false;
    out.push(`${op === 0 ? " " : op === 1 ? "-" : "+"} ${printable(line)}`);
  }
  if (skipped) out.push("…");
  return out.join("\n");
}

/** Writes `text` unless the file already holds it; true when written. */
function writeAt(file: string, text: string): boolean {
  try {
    if (readFileSync(file, "utf8") === text) return false;
  } catch {}
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return true;
}

/**
 * Deletes a file below `root`, then each folder it leaves empty. Nothing between `root` and the
 * file may be a link, and each of those folders is checked inside `root` by its real path. Above
 * `root`, pruning goes on only up to (not including) `stop`: the root itself, then the folders the
 * install recorded creating, each only while its real path is its spelling below `stop` (no link
 * on the way). `root` itself may be a link (an owner's dotfiles); it is then left alone.
 */
export function removeAt(file: string, root: string, stop: string = root): void {
  guardFile(root, file);
  rmSync(file, { force: true });
  const realRoot = real(root);
  let dir = dirname(file);
  for (; below(root, dir); dir = dirname(dir)) {
    try {
      if (!below(realRoot, realpathSync(dir))) return;
      rmdirSync(dir);
    } catch {
      return;
    }
  }
  const realStop = real(stop);
  for (; below(stop, dir); dir = dirname(dir)) {
    try {
      if (realpathSync(dir) !== join(realStop, relative(stop, dir))) return;
      rmdirSync(dir);
    } catch {
      return;
    }
  }
}

const recordOf = (w: FileWrite & { kind: "file" }): InstalledFile => ({
  path: w.path,
  sha256: sha256(w.content),
  asset: w.asset,
  version: w.version,
});

/** Every version of a file that waits for the owner under `host`, whoever wrote the file itself. */
export function pendingOf(lay: Layout, host: Host): string[] {
  const folder = pendingFile(lay, host, lay.scope === "project" ? `.${host}` : ".");
  guardFile(lay.base, join(folder, "x"));
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name));
}

/**
 * Writes the owner's text of an edited file where no host reads it, and says where. A copy that is
 * there from before stays: another text goes beside it under the next free name.
 */
function keepText(lay: Layout, host: Host, path: string): string {
  const first = keptFile(lay, host, path);
  const { dir, name, ext } = parse(first);
  const text = readAt(lay.root(host), path) ?? "";
  for (let n = 1; ; n++) {
    const file = n === 1 ? first : join(dir, `${name}-${n}${ext}`);
    guardFile(lay.base, file);
    if (existsSync(file) && readFileSync(file, "utf8") !== text) continue;
    writeAt(file, text);
    return file;
  }
}

/** Whether a recorded pointer names a list's element, or a single value. */
const inList = (pointer: string) => plannedPointer(pointer) !== pointer;
const indexIn = (pointer: string) => Number(pointer.slice(pointer.lastIndexOf("/") + 1));

/** The value the user has where framevise would have set its own, as install tells it. */
function keptValue(host: Host, entry: MergeEntry, theirs: JsonValue | undefined): Kept {
  const { file: path, pointer, value } = entry;
  const why =
    `"${pointer.slice(1)}" is already ${JSON.stringify(theirs)} and stays: ` +
    `to talk to ${value}, start ${host} --agent ${value}`;
  return { host, path, pointer, why };
}

/** Every config file the actions touch, loaded (and checked) before anything is written. */
function loadConfigs(lay: Layout, host: Host, actions: Action[]): Map<string, ConfigDoc> {
  const root = lay.root(host);
  const docs = new Map<string, ConfigDoc>();
  for (const a of actions) {
    const file =
      a.type === "merge" || a.type === "keep-merge"
        ? a.entry.file
        : a.type === "unmerge"
          ? a.recorded.file
          : undefined;
    if (file === undefined || docs.has(file)) continue;
    guard(root, file);
    docs.set(file, loadConfig(join(root, file), shown(lay, join(root, file))));
  }
  return docs;
}

/** Plans against what is recorded and on disk; reading only. */
function actionsFor(
  lay: Layout,
  host: Host,
  recorded: InstalledHost | undefined,
  plan: FileWrite[],
) {
  const root = lay.root(host);
  for (const w of plan) guard(root, w.kind === "file" ? w.path : w.file);
  return reconcile(recorded, plan, (path) => readAt(root, path));
}

export interface SyncOptions {
  ask: Ask | undefined;
  /** Uninstall takes an edited file away and keeps its text; update leaves it. */
  uninstalling: boolean;
}

/** One host's actions and the config files they touch, read and checked; nothing written yet. */
export interface Prepared {
  lay: Layout;
  host: Host;
  recorded: InstalledHost | undefined;
  actions: Action[];
  docs: Map<string, ConfigDoc>;
}

/** Everything that can refuse (a link in the way, an unreadable file, a commented config). */
export function prepare(
  lay: Layout,
  host: Host,
  recorded: InstalledHost | undefined,
  plan: FileWrite[],
): Prepared {
  firstMissing(lay.root(host)); // refuses a link to a missing folder on the way to the root
  const actions = actionsFor(lay, host, recorded, plan);
  // Every file action may write or clear its `.fv/pending` copy: no link may sit on that path.
  for (const a of actions) {
    const path =
      "file" in a
        ? a.file.path
        : "recorded" in a && "path" in a.recorded
          ? a.recorded.path
          : undefined;
    if (path !== undefined) guardFile(lay.base, pendingFile(lay, host, path));
    if (a.type === "orphan-edited") guardFile(lay.base, keptFile(lay, host, a.recorded.path));
  }
  return { lay, host, recorded, actions, docs: loadConfigs(lay, host, actions) };
}

/** Brings one host's files to its plan (empty: uninstall) and returns what to record for it. */
export async function apply(
  prepared: Prepared,
  options: SyncOptions,
  out: Outcome,
): Promise<Pick<InstalledHost, "files" | "merged">> {
  const { lay, host, recorded, actions, docs } = prepared;
  const root = lay.root(host);
  const stop = lay.stop(host);
  const byKey = new Map((recorded?.files ?? []).map((f) => [pathKey(f.path), f]));
  const files: InstalledFile[] = [];
  const merges: { file: string; array: string; hash: string; single: boolean }[] = [];
  const change = (path: string, action: Change["action"], pointer?: string) =>
    out.changes.push({ host, path, ...(pointer === undefined ? {} : { pointer }), action });
  const clearPending = (path: string) => removeAt(pendingFile(lay, host, path), lay.base);

  for (const a of actions) {
    switch (a.type) {
      case "write":
        writeAt(join(root, a.file.path), a.file.content);
        files.push(recordOf(a.file));
        change(a.file.path, a.reason === "stale" ? "replace" : "write");
        clearPending(a.file.path);
        break;
      case "unchanged":
      case "edited":
        files.push(byKey.get(pathKey(a.file.path)) ?? recordOf(a.file));
        clearPending(a.file.path);
        break;
      case "pending": {
        const waiting = pendingFile(lay, host, a.file.path);
        writeAt(waiting, a.file.content);
        const mine = readAt(root, a.file.path) ?? "";
        const question =
          `${a.file.path} was edited by hand; this release's version is in ` +
          `${shown(lay, waiting)}:\n${changedLines(mine, a.file.content)}\n` +
          "Replace your copy with it? [y/N] ";
        if (options.ask && (await options.ask(question))) {
          writeAt(join(root, a.file.path), a.file.content);
          files.push(recordOf(a.file));
          change(a.file.path, "replace");
          clearPending(a.file.path);
        } else {
          const before = byKey.get(pathKey(a.file.path));
          if (before) files.push(before);
          out.kept.push({
            host,
            path: a.file.path,
            pending: shown(lay, waiting),
            why: "edited by hand; this release's version waits in pending",
          });
        }
        break;
      }
      case "delete":
        removeAt(join(root, a.recorded.path), root, stop);
        change(a.recorded.path, "delete");
        clearPending(a.recorded.path);
        break;
      case "orphan-edited": {
        if (options.uninstalling) {
          // Left where it is, the host would still read it, and its hooks would still run.
          const copy = shown(lay, keepText(lay, host, a.recorded.path));
          removeAt(join(root, a.recorded.path), root, stop);
          change(a.recorded.path, "delete");
          out.kept.push({
            ...{ host, path: a.recorded.path, copy },
            why: `edited by hand: removed, and your text of it is in ${copy}`,
          });
        } else {
          out.kept.push({
            host,
            path: a.recorded.path,
            why: "edited by hand and no longer framevise's: kept",
          });
        }
        clearPending(a.recorded.path);
        break;
      }
      case "forget":
        clearPending(a.recorded.path);
        break;
      case "merge":
      case "keep-merge": {
        const doc = docs.get(a.entry.file) as ConfigDoc;
        const hash = sha256(canonicalJson(a.entry.value));
        const single = a.entry.single === true;
        const added = (single ? setSingle : addElement)(doc, a.entry.pointer, a.entry.value);
        if (added) change(a.entry.file, "merge", a.entry.pointer);
        const theirs = single && !holds(doc, a.entry.pointer, hash);
        if (theirs) out.kept.push(keptValue(host, a.entry, valueAt(doc, a.entry.pointer)));
        // An equal element the user wrote is theirs: framevise neither records nor removes it.
        if (added || (a.type === "keep-merge" && !theirs)) {
          merges.push({ file: a.entry.file, array: a.entry.pointer, hash, single });
        }
        break;
      }
      case "unmerge": {
        const doc = docs.get(a.recorded.file) as ConfigDoc;
        const array = plannedPointer(a.recorded.pointer);
        const removed = inList(a.recorded.pointer)
          ? removeElement(doc, array, a.recorded.sha256, indexIn(a.recorded.pointer))
          : removeSingle(doc, array, a.recorded.sha256);
        // One that was edited is not found by its hash, and would go on calling framevise.
        if (removed || (options.uninstalling && removeOurHooks(doc, array))) {
          change(a.recorded.file, "unmerge", array);
        }
        break;
      }
    }
  }

  for (const doc of docs.values()) {
    if (saveConfig(doc) === "deleted") removeAt(doc.file, root, stop);
  }
  // Indexes are read last, once every element went in or out.
  const merged: MergedEntry[] = merges.map(({ file, array, hash, single }) => {
    if (single) return { file, pointer: array, sha256: hash };
    const doc = docs.get(file) as ConfigDoc;
    return { file, pointer: `${array}/${indexOf(doc, array, hash)}`, sha256: hash };
  });
  return { files, merged };
}

export interface Drift {
  host: Host;
  path: string;
  pointer?: string;
  state: "edited" | "stale" | "missing";
}

/** How the disk differs from `plan` and the record, for `install --check`; writes nothing. */
export function drift(
  lay: Layout,
  host: Host,
  recorded: InstalledHost | undefined,
  plan: FileWrite[],
): Drift[] {
  const actions = actionsFor(lay, host, recorded, plan);
  const docs = loadConfigs(lay, host, actions);
  const found: Drift[] = [];
  const add = (path: string, state: Drift["state"], pointer?: string) =>
    found.push({ host, path, ...(pointer === undefined ? {} : { pointer }), state });
  for (const a of actions) {
    switch (a.type) {
      case "write":
        add(a.file.path, a.reason === "stale" ? "stale" : "missing");
        break;
      case "edited":
      case "pending":
        add(a.file.path, "edited");
        break;
      case "delete":
        add(a.recorded.path, "stale");
        break;
      case "orphan-edited":
        add(a.recorded.path, "edited");
        break;
      case "forget":
        add(a.recorded.path, "missing");
        break;
      case "merge":
      case "keep-merge": {
        const doc = docs.get(a.entry.file) as ConfigDoc;
        const hash = sha256(canonicalJson(a.entry.value));
        // Another value than ours is the user's choice, and no drift.
        const there = a.entry.single
          ? valueAt(doc, a.entry.pointer) !== undefined
          : indexOf(doc, a.entry.pointer, hash) >= 0;
        if (!there) add(a.entry.file, "missing", a.entry.pointer);
        break;
      }
      case "unmerge":
        add(a.recorded.file, "stale", plannedPointer(a.recorded.pointer));
        break;
      case "unchanged":
        break;
    }
  }
  return found;
}
