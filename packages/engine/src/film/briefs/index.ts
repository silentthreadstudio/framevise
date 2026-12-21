/** Each stage's own rules (D86): `next` returns them with its step, and no other stage's. */
import type { DEFAULT_STAGES } from "@framevise/spec";
import { BRIEF as assemble } from "./assemble.ts";
import { BRIEF as beat } from "./beat.ts";
import { BRIEF as build } from "./build.ts";
import { BRIEF as concept } from "./concept.ts";
import { BRIEF as critique } from "./critique.ts";
import { BRIEF as film } from "./film.ts";
import { BRIEF as look } from "./look.ts";
import { BRIEF as packaging } from "./package.ts";
import { BRIEF as publish } from "./publish.ts";
import { BRIEF as research } from "./research.ts";
import { BRIEF as script } from "./script.ts";
import { BRIEF as styleframes } from "./styleframes.ts";

/** A brief fits one screen. */
export const BRIEF_MAX_LINES = 12;

export const BRIEFS: Record<(typeof DEFAULT_STAGES)[number], readonly string[]> = {
  research,
  concept,
  look,
  styleframes,
  script,
  beat,
  build,
  assemble,
  critique,
  film,
  package: packaging,
  publish,
};

/** The stage's brief; empty for a stage with none, or one outside the default stages. */
export function briefFor(stage: string): readonly string[] {
  return Object.hasOwn(BRIEFS, stage) ? BRIEFS[stage as keyof typeof BRIEFS] : [];
}
