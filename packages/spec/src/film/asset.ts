/** One line of manifest.jsonl: append-only, written only by the engine (plan § 3.2). */
import { z } from "zod";
import { AssetId, Path } from "./common.ts";

export const Asset = z.strictObject({
  id: AssetId,
  kind: z.enum(["image", "audio", "video", "model3d", "data", "capture"]),
  files: z.array(z.strictObject({ path: Path, sha256: z.string().regex(/^[0-9a-f]{64}$/) })).min(1),
  tool: z.string().min(1),
  model: z.string().optional(),
  workflow: Path.optional(),
  backend: z.enum(["local", "comfy-cloud", "elevenlabs", "synth", "capture", "import"]),
  seed: z.int().optional(),
  prompt: z.string().optional(),
  refs: z.array(AssetId).optional(),
  params: z.unknown().optional(),
  /** Always a number, reported by the runner. */
  cost: z.strictObject({
    credits: z.number().nonnegative(),
    provider: z.string().optional(),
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
