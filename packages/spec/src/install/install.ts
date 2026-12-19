/**
 * .fv/install.json (seam S10, plan § 5.5, D30): what `framevise install` wrote, per host, so that
 * `framevise update` replaces only unedited files and `framevise uninstall` removes exactly these.
 * The user-scope record has the same shape.
 */
import { z } from "zod";
import { FilePath, ownKeys } from "../film/common.ts";
import { duplicateIssues, type ManifestIssue, shapeIssues } from "../release/issues.ts";
import { ReleaseAssetId, Sha256, Version } from "../release/release.ts";

export const Host = z.enum(["claude", "opencode"]);
export type Host = z.infer<typeof Host>;

/** Where the paths are relative to: the project folder, or the host's user config folder. */
export const InstallScope = z.enum(["project", "user"]);
export type InstallScope = z.infer<typeof InstallScope>;

/** A file framevise wrote whole, and the release asset it came from. */
export const InstalledFile = z.strictObject({
  path: FilePath,
  /** Of the bytes written, so an edit by hand shows as a different hash. */
  sha256: Sha256,
  asset: ReleaseAssetId,
  version: Version,
});
export type InstalledFile = z.infer<typeof InstalledFile>;

/** A JSON Pointer to a value below the root of a document: `/permissions/3`, `/hooks/Stop`. */
export const JsonPointer = z.string().regex(/^(?:\/(?:[^~/]|~[01])*)+$/, "must be a JSON Pointer");
export type JsonPointer = z.infer<typeof JsonPointer>;

/**
 * A value framevise merged into a config file it shares with the user (`opencode.jsonc`
 * instructions and permissions, `.claude/settings.json` permissions, the Stop hook), so removing it
 * takes out only framevise's lines.
 */
export const MergedEntry = z.strictObject({
  file: FilePath,
  pointer: JsonPointer,
  /** Of the merged value as canonical JSON. */
  sha256: Sha256,
});
export type MergedEntry = z.infer<typeof MergedEntry>;

export const InstalledHost = z.strictObject({
  version: Version,
  files: z.array(InstalledFile),
  merged: z.array(MergedEntry),
});
export type InstalledHost = z.infer<typeof InstalledHost>;

/**
 * The shape only, which the emitted JSON Schema mirrors. A path or merged entry recorded twice
 * passes it: only `validateInstall` refuses duplicates.
 */
export const InstallRecord = z.strictObject({
  $schema: z.string().optional(),
  specVersion: z.literal(0),
  framevise: Version,
  scope: InstallScope,
  hosts: ownKeys(z.partialRecord(Host, InstalledHost)),
});
export type InstallRecord = z.infer<typeof InstallRecord>;

/**
 * One file has one key. macOS disks ignore case by default, so `FV-director.md` is `fv-director.md`,
 * and APFS treats a name in NFC and in NFD as one file, so names are normalised before folding.
 */
export const pathKey = (path: string) => path.normalize("NFC").toLowerCase();

/** Returns every issue found; an empty list means the record is valid. */
export function validateInstall(input: unknown): ManifestIssue[] {
  const record = InstallRecord.safeParse(input);
  if (!record.success) return shapeIssues(record.error);
  return Object.entries(record.data.hosts).flatMap(([host, { files, merged }]) => [
    ...duplicateIssues(
      files,
      (f) => pathKey(f.path),
      (f, i) => ({
        rule: "duplicate-path",
        path: `/hosts/${host}/files/${i}/path`,
        message: `"${f.path}" is recorded twice for ${host}`,
      }),
    ),
    ...duplicateIssues(
      merged,
      (m) => JSON.stringify([pathKey(m.file), m.pointer]),
      (m, i) => ({
        rule: "duplicate-entry",
        path: `/hosts/${host}/merged/${i}`,
        message: `${m.file} ${m.pointer} is recorded twice for ${host}`,
      }),
    ),
  ]);
}
