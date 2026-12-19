/**
 * release.json (seam S10, plan § 5.5, D30): shipped in the npm package by the release script. It
 * lists every agent and skill with its version and hash, the host versions framevise supports, and
 * what each workflow needs from the machine. `framevise doctor` checks the floors and requirements.
 */
import { z } from "zod";
import { ownKeys, Slug } from "../film/common.ts";
import { duplicateIssues, type ManifestIssue, shapeIssues } from "./issues.ts";

/** A sha256 digest as 64 lowercase hex digits. */
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, "must be 64 lowercase hex digits");
export type Sha256 = z.infer<typeof Sha256>;

/** A plain `MAJOR.MINOR.PATCH` version, with no prerelease or build suffix. */
export const Version = z
  .string()
  .regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/, "must be MAJOR.MINOR.PATCH");
export type Version = z.infer<typeof Version>;

/** The oldest OpenCode framevise installs into (D28). */
export const OPENCODE_FLOOR = "2.6.4";

/**
 * A version at or above 2.6.4. A pattern rather than a refinement, so the emitted JSON Schema
 * refuses an older floor too.
 */
export const OpenCodeFloor = z
  .string()
  .regex(
    /^(?:2\.6\.(?:[4-9]|[1-9]\d+)|2\.(?:[7-9]|[1-9]\d+)\.(?:0|[1-9]\d*)|(?:[3-9]|[1-9]\d+)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/,
    `must be a MAJOR.MINOR.PATCH version at or above ${OPENCODE_FLOOR}`,
  );

/** The id of an installable source asset: `fv-director`, `fv-directing`, `fv-loop`. */
export const ReleaseAssetId = z.string().regex(/^fv-[a-z0-9]+(?:-[a-z0-9]+)*$/);
export type ReleaseAssetId = z.infer<typeof ReleaseAssetId>;

/** An agent or skill as released: its sidecar or `metadata.version`, and the hash of its source. */
export const ReleaseAsset = z.strictObject({
  id: ReleaseAssetId,
  version: Version,
  sha256: Sha256,
});
export type ReleaseAsset = z.infer<typeof ReleaseAsset>;

/** A ComfyUI model file a workflow loads, from `workflows/comfy/<name>.meta.json`. Never shipped. */
export const ComfyModel = z.strictObject({
  /** A bare file name, so joining it onto a models folder cannot leave that folder. */
  name: z
    .string()
    // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point; \p{Cc} would not port to Python's re through the JSON Schema
    .regex(/^(?!\.{1,2}$)[^/\\\x00-\x1f\x7f]+$/, "must be a bare file name, not a path"),
  url: z.string().regex(/^https:\/\/\S+$/, "must be an https URL"),
  sha256: Sha256,
  licence: z.string().min(1),
});
export type ComfyModel = z.infer<typeof ComfyModel>;

/**
 * The shape only, which the emitted JSON Schema mirrors. An agent or skill listed twice passes it:
 * only `validateRelease` refuses duplicates.
 */
export const ReleaseManifest = z.strictObject({
  $schema: z.string().optional(),
  specVersion: z.literal(0),
  agents: z.array(ReleaseAsset),
  skills: z.array(ReleaseAsset),
  floors: z.strictObject({
    opencode: OpenCodeFloor,
    /** The Claude Code version proof 2 tests. */
    claude: Version,
  }),
  requirements: z.strictObject({
    /** The default for new films; each film still pins its own in the Film Spec. */
    hyperframes: Version,
    blender: Version,
    /** By workflow name. */
    workflows: ownKeys(z.record(Slug, z.strictObject({ comfyModels: z.array(ComfyModel) }))),
  }),
});
export type ReleaseManifest = z.infer<typeof ReleaseManifest>;

/** Returns every issue found; an empty list means the manifest is valid. */
export function validateRelease(input: unknown): ManifestIssue[] {
  const release = ReleaseManifest.safeParse(input);
  if (!release.success) return shapeIssues(release.error);
  return (["agents", "skills"] as const).flatMap((kind) =>
    duplicateIssues(
      release.data[kind],
      (a) => a.id,
      (a, i) => ({
        rule: "duplicate-id",
        path: `/${kind}/${i}/id`,
        message: `"${a.id}" is listed twice in ${kind}`,
      }),
    ),
  );
}
