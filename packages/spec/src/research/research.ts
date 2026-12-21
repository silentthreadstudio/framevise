/**
 * What backs a number in a film (D57): a saved measurement of the subject, or a source. The engine's
 * fact check reads both; the files that span these shapes are its to check.
 */
import { z } from "zod";
import { TextLine } from "../api/api.ts";

/** A file name in the measurement's own folder: no separator, so it cannot name a file elsewhere. */
const FileName = TextLine.regex(/^(?!\.\.?$)[^/\\]+$/, "must be a file name in this folder");

/** `research/measurements/<id>/measurement.json`, beside its script and its output. */
export const Measurement = z.strictObject({
  /** Exactly what was run. */
  command: TextLine,
  script: FileName,
  output: FileName,
  date: z.iso.date(),
  /** Model, chip, memory and OS. */
  machine: TextLine,
});
export type Measurement = z.infer<typeof Measurement>;

export const Source = z.strictObject({
  url: TextLine,
  title: TextLine,
  retrieved: z.iso.date(),
});
export type Source = z.infer<typeof Source>;

/**
 * One entry of `research/facts.json`, a list. It covers the numbers inside `claim` wherever that
 * phrase stands, word for word, in the place `where` names: the script, or one on-screen text.
 */
export const Fact = z.strictObject({
  claim: TextLine,
  where: z
    .string()
    .regex(/^(?:script\.md|world\.text\..+)$/, "must be script.md or world.text.<key>"),
  source: Source.optional(),
  /** The id of a folder under `research/measurements/`. */
  measurement: FileName.optional(),
  /** Why the number states no fact: a step number, a product name. */
  notAClaim: z.strictObject({ reason: TextLine }).optional(),
});
export type Fact = z.infer<typeof Fact>;
