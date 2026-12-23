/**
 * `framevise asset add`: the one way a sound, a picture, a clip or a font enters a film, with where
 * it came from written down once. Licences are recorded as stated and judged nowhere (D50). Also
 * what the assets add to a check's answer: warnings, which fail nothing.
 */
import { z } from "zod";
import { Asset, AssetCapability, ProviderId } from "../film/asset.ts";
import { Slug } from "../film/common.ts";
import { CheckResponse, TextLine } from "./api.ts";

/** The most a video may hold, in bytes. */
export const ASSET_VIDEO_MAX_BYTES = 4 * 2 ** 30;
/** The most any other asset may hold: a sound, a picture, a model or a font. */
export const ASSET_MAX_BYTES = 512 * 2 ** 20;
/** The longest id a new asset takes; its file is named after it. */
export const ASSET_ID_MAX = 64;
/** The longest line of a credit: a licence, an author or an address. */
export const CREDIT_MAX = 2000;

/** The engine's own effects. */
export const SynthName = z.enum(["tick", "knock", "swish"]);
export type SynthName = z.infer<typeof SynthName>;

export const NewAssetId = Slug.max(ASSET_ID_MAX);

const Credit = TextLine.max(CREDIT_MAX);

/** A file (`file`, `id`, `capability` and its credits), or one of the engine's effects (`synth`). */
export const AssetAddRequest = z.strictObject({
  film: z.string().min(1),
  synth: SynthName.optional(),
  /** The file to copy in, an absolute path. */
  file: z.string().min(1).optional(),
  /** `synth-<name>` for an effect when absent; needed for a file. */
  id: NewAssetId.optional(),
  capability: AssetCapability.optional(),
  provider: ProviderId.optional(),
  licence: Credit.optional(),
  licence_url: Credit.optional(),
  source: Credit.optional(),
  author: Credit.optional(),
});
export type AssetAddRequest = z.infer<typeof AssetAddRequest>;

/** The film and the manifest row written. */
export const AssetAddResponse = z.strictObject({ film: Slug, asset: Asset });
export type AssetAddResponse = z.infer<typeof AssetAddResponse>;

const [Pending, Done] = CheckResponse.options;

/**
 * A check's answer with what its assets warn of: a sound that another registered film has too, or
 * an added file that is no longer the one added. No warning changes the verdict.
 */
export const CheckAnswer = z.discriminatedUnion("status", [
  Pending,
  Done.extend({ warnings: z.array(z.string()).optional() }),
]);
export type CheckAnswer = z.infer<typeof CheckAnswer>;
