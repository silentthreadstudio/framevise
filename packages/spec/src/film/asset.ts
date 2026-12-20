/** One line of manifest.jsonl: append-only, written only by the engine (plan § 3.2). */
import { z } from "zod";
import { AssetId, Path, Slug } from "./common.ts";

/**
 * What an asset is, never how it arrived: a file someone brought in is still an image, a track or
 * an effect, and its provider says who made it. A closed list: a new kind is a spec change.
 * `capture` is a recorded screen or browser session; `render` what a tool made from other assets.
 */
export const AssetCapability = z.enum([
  "image",
  "image-edit",
  "video",
  "model3d",
  "music",
  "voice",
  "sfx",
  "capture",
  "render",
]);
export type AssetCapability = z.infer<typeof AssetCapability>;

/**
 * Who ran the job, as an open slug id (`comfyui-local`, `comfy-cloud`, `elevenlabs`, `user`): any
 * provider fits without a spec change, so it is checked by pattern, never against a list.
 */
export const ProviderId = Slug;
export type ProviderId = z.infer<typeof ProviderId>;

export const Asset = z.strictObject({
  id: AssetId,
  kind: z.enum(["image", "audio", "video", "model3d", "data", "capture"]),
  files: z.array(z.strictObject({ path: Path, sha256: z.string().regex(/^[0-9a-f]{64}$/) })).min(1),
  tool: z.string().min(1),
  model: z.string().optional(),
  workflow: Path.optional(),
  capability: AssetCapability,
  provider: ProviderId,
  seed: z.int().optional(),
  prompt: z.string().optional(),
  refs: z.array(AssetId).optional(),
  params: z.unknown().optional(),
  /** Always a number, reported by the runner. */
  cost: z.strictObject({
    credits: z.number().nonnegative(),
    /**
     * The account that billed the credits: a key of the film's `budget.credits`. A provider id,
     * and not always the row's `provider`: who made a file and who billed for it may differ.
     */
    provider: ProviderId.optional(),
    usd: z.number().nonnegative().optional(),
  }),
  licence: z.strictObject({
    id: z.string().min(1),
    url: z.string().optional(),
    commercial: z.enum(["yes", "no", "unknown"]),
    restrictions: z.array(z.string()).optional(),
    attribution: z.string().optional(),
  }),
  source: z.strictObject({ url: z.string().optional(), note: z.string().optional() }).optional(),
  made: z.strictObject({
    step: z.string().optional(),
    job: z.string().optional(),
    /** An ISO 8601 string, never a Date. */
    at: z.iso.datetime({ offset: true }),
  }),
});
export type Asset = z.infer<typeof Asset>;
