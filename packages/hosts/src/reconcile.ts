/**
 * `reconcile(record, plan, disk)`: what install, update and uninstall do with one host's files
 * (plan § 5.5). It compares what `.fv/install.json` recorded, what this release plans and what is on
 * disk, and returns actions; the installer applies them and asks where an action says to. An empty
 * plan is an uninstall.
 */
import type { InstalledFile, InstalledHost, MergedEntry } from "@framevise/spec";
import { canonicalJson, type FileEntry, type FileWrite, type MergeEntry, sha256 } from "./files.ts";

/** A file's current content on disk, or undefined when there is none. */
export type Disk = (path: string) => string | undefined;

export type Action =
  /** Write the planned file: it is new, missing from disk, or unedited and older than this release. */
  | { type: "write"; reason: "new" | "missing" | "stale"; file: FileEntry }
  /** The disk already holds the planned bytes. */
  | { type: "unchanged"; file: FileEntry }
  /** Edited by hand, and this release brings nothing new for it: keep the edit. */
  | { type: "edited"; file: FileEntry }
  /** Edited by hand (or not framevise's), and this release differs: write it to `.fv/pending/<path>` and ask. */
  | { type: "pending"; file: FileEntry }
  /** Recorded, no longer planned, unedited: delete it. */
  | { type: "delete"; recorded: InstalledFile }
  /** Recorded, no longer planned, edited by hand: update keeps it and says so; uninstall asks. */
  | { type: "orphan-edited"; recorded: InstalledFile }
  /** Recorded, no longer planned, already gone: drop it from the record. */
  | { type: "forget"; recorded: InstalledFile }
  /** Add the planned element (the installer skips it when an equal element is there). */
  | { type: "merge"; entry: MergeEntry }
  /** The recorded element is still planned: keep it. */
  | { type: "keep-merge"; entry: MergeEntry; recorded: MergedEntry }
  /** Take out the recorded element: found by its pointer, checked by its hash. */
  | { type: "unmerge"; recorded: MergedEntry };

/** One file has one key: macOS compares names after NFC normalisation and case folding. */
const fileKey = (path: string) => path.normalize("NFC").toLowerCase();

/** The array a recorded element's pointer sits in: `/permissions/allow/3` → `/permissions/allow`. */
const arrayOf = (pointer: string) => pointer.slice(0, pointer.lastIndexOf("/"));

const mergeKey = (file: string, array: string, hash: string) =>
  JSON.stringify([fileKey(file), array, hash]);

function reconcileFile(file: FileEntry, recorded: InstalledFile | undefined, disk: Disk): Action {
  const current = disk(file.path);
  if (current === undefined) return { type: "write", reason: recorded ? "missing" : "new", file };
  const onDisk = sha256(current);
  const planned = sha256(file.content);
  if (onDisk === planned) return { type: "unchanged", file };
  if (recorded && onDisk === recorded.sha256) return { type: "write", reason: "stale", file };
  if (recorded && planned === recorded.sha256) return { type: "edited", file };
  return { type: "pending", file };
}

function reconcileOrphan(recorded: InstalledFile, disk: Disk): Action {
  const current = disk(recorded.path);
  if (current === undefined) return { type: "forget", recorded };
  return sha256(current) === recorded.sha256
    ? { type: "delete", recorded }
    : { type: "orphan-edited", recorded };
}

export function reconcile(
  record: InstalledHost | undefined,
  plan: readonly FileWrite[],
  disk: Disk,
): Action[] {
  const actions: Action[] = [];
  const recordedFiles = new Map((record?.files ?? []).map((f) => [fileKey(f.path), f]));
  const recordedMerges = new Map(
    (record?.merged ?? []).map((m) => [mergeKey(m.file, arrayOf(m.pointer), m.sha256), m]),
  );
  for (const write of plan) {
    if (write.kind === "file") {
      const key = fileKey(write.path);
      actions.push(reconcileFile(write, recordedFiles.get(key), disk));
      recordedFiles.delete(key);
    } else {
      const key = mergeKey(write.file, write.pointer, sha256(canonicalJson(write.value)));
      const recorded = recordedMerges.get(key);
      actions.push(
        recorded ? { type: "keep-merge", entry: write, recorded } : { type: "merge", entry: write },
      );
      recordedMerges.delete(key);
    }
  }
  for (const recorded of recordedFiles.values()) actions.push(reconcileOrphan(recorded, disk));
  for (const recorded of recordedMerges.values()) actions.push({ type: "unmerge", recorded });
  return actions;
}
