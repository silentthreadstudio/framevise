/**
 * The stage graph as data (plan § 2.4, S3): its order changes per film without code (D11).
 * In `film` mode the engine refuses out-of-order work; in `lab` mode later stages may run ahead,
 * and each skipped gate is recorded as skipped, never as passed.
 */
import { z } from "zod";
import { Path, Slug } from "../film/common.ts";

export const ProcessMode = z.enum(["film", "lab"]);
export type ProcessMode = z.infer<typeof ProcessMode>;

export const Stage = z.strictObject({
  id: Slug,
  agent: z.string().min(1),
  skill: z.string().min(1),
  refs: z.array(z.string().min(1)),
  /** The outputs the step must submit. */
  expects: z.array(Path),
  /** The job kinds this step may run. */
  allowedJobs: z.array(z.string().min(1)),
  /** The gate that closes the stage, when it has one. */
  gate: Slug.optional(),
  /** Steps that several builders claim at once, one beat each. */
  parallel: z.boolean().optional(),
});
export type Stage = z.infer<typeof Stage>;

export const ProcessDefinition = z.strictObject({
  mode: ProcessMode,
  /** In order: the first stage runs first. */
  stages: z.array(Stage).min(1),
});
export type ProcessDefinition = z.infer<typeof ProcessDefinition>;

/** The default order, from the ux map (D11). `script` locks the driver before the build. */
export const DEFAULT_STAGES = [
  "research",
  "concept",
  "look",
  "styleframes",
  "script",
  "beat",
  "build",
  "assemble",
  "critique",
  "film",
  "package",
  "publish",
] as const;

/**
 * Music, footage and data films gather their material (the song, the transcript, the data) first,
 * because their concepts need it (D11).
 */
export const MATERIAL_FIRST_STAGES = ["material", ...DEFAULT_STAGES] as const;
