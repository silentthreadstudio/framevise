/**
 * What the Director suggests to install for one film: a tool, and what it is for there. He never
 * installs; the user presses Install (`ToolPress`) or says no, and a no stands for that film.
 */
import { z } from "zod";
import { Slug, TextLine } from "../film/common.ts";
import { ToolId } from "./tools.ts";

/** The longest reason, in letters: one sentence that is read at a glance. */
export const SUGGEST_WHY_MAX = 200;

/** `open` waits for the user; `failed` can be pressed again. */
export const ToolSuggestState = z.enum(["open", "installing", "ready", "failed", "declined"]);
export type ToolSuggestState = z.infer<typeof ToolSuggestState>;

export const ToolSuggest = z.strictObject({
  tool: ToolId,
  /** What it is for in this film, in the Director's words. */
  why: TextLine.max(SUGGEST_WHY_MAX),
  /** How much it loads, as the list of tools says it. */
  size: z.string().min(1).optional(),
  /** Who makes it, or who gives out what is fetched. */
  by: z.string().min(1).optional(),
  /** When it was suggested. */
  at: z.iso.datetime({ offset: true }),
  state: ToolSuggestState,
});
export type ToolSuggest = z.infer<typeof ToolSuggest>;

/** `framevise suggest`. */
export const ToolSuggestRequest = z.strictObject({
  /** The film's folder, absolute. */
  film: z.string().min(1),
  /** Any word: a refusal names the tools there are. */
  tool: z.string().min(1),
  why: z.string().min(1),
});
export type ToolSuggestRequest = z.infer<typeof ToolSuggestRequest>;

export const ToolSuggested = z.strictObject({
  film: Slug,
  suggests: ToolSuggest,
  lines: z.array(z.string()),
});
export type ToolSuggested = z.infer<typeof ToolSuggested>;

/**
 * `POST /room/v0/films/<id>/suggests/decline`: the user's no, to the tool he saw; it answers the
 * `ToolSuggest` as it stands then. As an install, only the app's own window may send it.
 */
export const ToolDeclineRequest = z.strictObject({ tool: ToolId });
export type ToolDeclineRequest = z.infer<typeof ToolDeclineRequest>;
