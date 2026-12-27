/**
 * What a host plan asks the installer to do (seam S8, plan § 5.4). A plan is data: the installer
 * applies it and records each write in `.fv/install.json` as an `InstalledFile` or a `MergedEntry`.
 */
import { createHash } from "node:crypto";
import type { FilePath, ReleaseAssetId, Version } from "@framevise/spec";

/** A JSON value, as merged into a config file the user shares with framevise. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A file framevise writes whole, and the release asset it comes from. */
export interface FileEntry {
  kind: "file";
  path: FilePath;
  content: string;
  asset: ReleaseAssetId;
  version: Version;
}

/**
 * One element framevise adds to the array at `pointer` in a shared config file (`/permissions/allow`
 * in `.claude/settings.json`, `/instructions` in `opencode.jsonc`). The installer appends it when no
 * equal element is there, and records it as a `MergedEntry` whose pointer names the element's index
 * (`/permissions/allow/3`) and whose hash is `sha256(canonicalJson(value))`, so removing it takes out
 * only framevise's element.
 */
export interface MergeEntry {
  kind: "merge";
  file: FilePath;
  pointer: string;
  value: JsonValue;
  /**
   * True when `pointer` names the value itself (`/agent`) and not a list: it is set only when the
   * user has none, recorded under the same pointer, and removed only while it is still ours.
   */
  single?: true;
}

/**
 * The list a recorded entry sits in (`/permissions/allow/3` → `/permissions/allow`), or the pointer
 * itself for a single value: what a planned entry's `pointer` names.
 */
export const plannedPointer = (recorded: string): string => recorded.replace(/\/\d+$/, "");

export type FileWrite = FileEntry | MergeEntry;

/** What `generate` returns: the whole plan for one host and profile. */
export type Files = FileWrite[];

/** JSON with object keys sorted at every level, so one value has one spelling and one hash. */
export function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k] as JsonValue)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The sha256 of a string's UTF-8 bytes, as 64 lowercase hex digits. */
export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
