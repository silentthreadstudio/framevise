/**
 * The lab's manifest lines as v0 `Asset` rows (plan § 3.4). The lab wrote one JSON object per job
 * with drifting keys: `backend` as free text, cost as `cost_usd` or prose, times without an offset.
 * Each line is coerced field by field, and every guess is said in the row's `source.note`, so the
 * ledger shows where an imported value came from.
 */
import { Asset, AssetId } from "@framevise/spec";
import { parseRecord, RefusalError } from "../process/index.ts";
import { fromBackend } from "./legacy.ts";

/** One lab line and what the importer made of its files. */
export interface LabLineInput {
  /** The parsed JSON of the line. */
  raw: unknown;
  /** Its 1-based line number in the lab's `manifest.jsonl`. */
  line: number;
  id: string;
  /** The line's files as copied into the film folder. */
  files: Asset["files"];
}

const KINDS: Record<string, Asset["kind"]> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  wav: "audio",
  mp3: "audio",
  flac: "audio",
  m4a: "audio",
  aac: "audio",
  mp4: "video",
  mov: "video",
  webm: "video",
  glb: "model3d",
  gltf: "model3d",
};

/** Licences that allow commercial use; anything else is `unknown` until a person checks it. */
const COMMERCIAL = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0"]);

/** The lab keys kept as `params`: what the job was asked for, beyond its prompt and seed. */
const PARAMS = ["workflow", "size", "cue", "settings"];

/** The asset kind a file's extension names; `data` for anything else. */
export function kindOf(path: string): Asset["kind"] {
  return KINDS[path.split(".").at(-1)?.toLowerCase() ?? ""] ?? "data";
}

/** An asset id made from a film path: its extension dropped, `/` and other separators as `-`. */
export function assetIdOf(path: string): string {
  const id = path
    .replace(/\.[^./]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return AssetId.parse(id);
}

/** The absolute paths a lab line lists in `files`. */
export function labFiles(raw: unknown): string[] {
  const files = (raw as { files?: unknown } | null)?.files;
  return Array.isArray(files) ? files.filter((f): f is string => typeof f === "string") : [];
}

/** Credits as a number: a number as is, the first number in prose, else undefined. */
function credits(value: unknown): { credits: number; fromText: boolean } | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return { credits: value, fromText: false };
  }
  const n = typeof value === "string" ? /\d+(?:\.\d+)?/.exec(value)?.[0] : undefined;
  return n === undefined ? undefined : { credits: Number(n), fromText: true };
}

/** An ISO time with an offset: the lab's own when it has one, else its wall time read as local. */
function isoTime(value: unknown, line: number, notes: string[]): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new RefusalError({
      error: "validation",
      message: `lab manifest line ${line} has no readable time (${JSON.stringify(value)})`,
    });
  }
  if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) return value;
  notes.push(`its time ${value} had no offset and was read as this machine's local time`);
  return new Date(value).toISOString();
}

/** One lab line as an `Asset`, checked with the spec's schema. */
export function labAsset({ raw, line, id, files }: LabLineInput): Asset {
  const x = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const notes = [`imported from the lab's manifest.jsonl, line ${line}`];
  const backendText = typeof x.backend === "string" ? x.backend : "";
  const backend =
    backendText === "comfy-cloud" || backendText === "elevenlabs" ? backendText : "local";
  const tool =
    (backend === "comfy-cloud" ? "comfyui" : backendText.replace(/\s*\(.*$/, "")) || "unknown";
  const kind = kindOf(files[0]?.path ?? "");

  const lineCost = x.cost as { credits?: unknown } | undefined;
  const cost = credits(x.credits ?? lineCost?.credits);
  if (!cost) {
    notes.push("manifest.jsonl records no credits for it, so it is imported as 0, not measured");
    if (backend === "comfy-cloud")
      notes.push("the lab's notes.md:100 has a credits counter reading");
  } else if (cost.fromText) notes.push("its credits were read from the lab's text");
  const usd = typeof x.cost_usd === "number" && x.cost_usd >= 0 ? x.cost_usd : undefined;

  const licence = typeof x.licence === "string" && x.licence !== "" ? x.licence : "unknown";
  const params = Object.fromEntries(PARAMS.filter((k) => x[k] !== undefined).map((k) => [k, x[k]]));
  if (Array.isArray(x.refs) && x.refs.length > 0) {
    notes.push(`its lab refs ${JSON.stringify(x.refs)} name no framevise asset and were left out`);
  }
  const at = isoTime(x.time, line, notes);

  return parseRecord(
    Asset,
    {
      id,
      kind,
      files,
      tool,
      ...(typeof x.model === "string" ? { model: x.model } : {}),
      ...fromBackend(backend, { id, tool, kind }),
      ...(Number.isInteger(x.seed) ? { seed: x.seed } : {}),
      ...(typeof x.prompt === "string" ? { prompt: x.prompt } : {}),
      ...(Object.keys(params).length > 0 ? { params } : {}),
      cost: {
        credits: cost?.credits ?? 0,
        ...(backend === "comfy-cloud" ? { provider: "comfy-cloud" } : {}),
        ...(usd === undefined ? {} : { usd }),
      },
      licence: { id: licence, commercial: COMMERCIAL.has(licence) ? "yes" : "unknown" },
      source: { note: `${notes.join("; ")}.` },
      made: { at },
    },
    `lab manifest line ${line}`,
  );
}
