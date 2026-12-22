/**
 * The JSON Schema files emitted from the Zod schemas, for editors, Python workers and anything else
 * without TypeScript. `bun run schema` writes them to `packages/spec/schema/`, which is never committed.
 * JSON Schema holds the shape only: the rules that span files or items live in `validateFilm`,
 * `validateInstall` and `validateRelease`.
 */
import { z } from "zod";
import { GateDecisions } from "./api/api.ts";
import { Asset } from "./film/asset.ts";
import { Beat } from "./film/beat.ts";
import { Film } from "./film/film.ts";
import { InstallProfile, InstallRecord } from "./install/install.ts";
import { ProcessDefinition } from "./process/process.ts";
import { ReleaseManifest } from "./release/release.ts";
import {
  AlignJob,
  AlignResult,
  CaptureJob,
  CaptureResult,
  MixJob,
  MixResult,
  SpeakJob,
  SpeakResult,
  TranscriptJob,
  TranscriptResult,
  WorkerJob,
  WorkerProgress,
  WorkerResult,
} from "./workers/workers.ts";

export const JSON_SCHEMAS = {
  "film.v0.json": Film,
  "beat.v0.json": Beat,
  "asset.v0.json": Asset,
  "process.v0.json": ProcessDefinition,
  "decisions.v0.json": GateDecisions,
  "worker-job.v0.json": WorkerJob,
  "worker-result.v0.json": WorkerResult,
  "worker-progress.v0.json": WorkerProgress,
  "worker-mix-job.v0.json": MixJob,
  "worker-mix-result.v0.json": MixResult,
  "worker-speak-job.v0.json": SpeakJob,
  "worker-speak-result.v0.json": SpeakResult,
  "worker-align-job.v0.json": AlignJob,
  "worker-align-result.v0.json": AlignResult,
  "worker-transcript-job.v0.json": TranscriptJob,
  "worker-transcript-result.v0.json": TranscriptResult,
  "worker-capture-job.v0.json": CaptureJob,
  "worker-capture-result.v0.json": CaptureResult,
  "install.v0.json": InstallRecord,
  "profile.v0.json": InstallProfile,
  "release.v0.json": ReleaseManifest,
} as const;

export type SchemaFile = keyof typeof JSON_SCHEMAS;

/** Each schema file's name and the JSON Schema it holds. */
export function jsonSchemas(): Record<SchemaFile, object> {
  const out = {} as Record<SchemaFile, object>;
  for (const [file, schema] of Object.entries(JSON_SCHEMAS)) {
    out[file as SchemaFile] = z.toJSONSchema(schema);
  }
  return out;
}
