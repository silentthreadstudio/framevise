/**
 * Manifest lines written before `capability` and `provider`, when a row named one of six fixed
 * `backend`s. They are mapped as they are read and never rewritten on disk, so the ledger stays
 * append-only. The lab importer and the engine's own writers use the same rules for a local tool.
 */
import type { Asset, AssetCapability, ProviderId } from "@framevise/spec";

const BACKENDS = ["local", "comfy-cloud", "elevenlabs", "synth", "capture", "import"] as const;
type Backend = (typeof BACKENDS)[number];

/** The provider of a job run by a tool on this machine: ComfyUI, else the tool's name as a slug. */
export function providerOfTool(tool: string): ProviderId {
  if (/comfy/i.test(tool)) return "comfyui-local";
  const slug = tool
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug === "" ? "unknown" : slug;
}

/** What a generated file's kind says its job did; audio is a voice when its tool speaks. */
export function capabilityOf(kind: Asset["kind"], tool: string): AssetCapability {
  switch (kind) {
    case "image":
    case "video":
    case "model3d":
    case "capture":
      return kind;
    case "audio":
      return /tts|voice|speech/i.test(tool) ? "voice" : "music";
    case "data":
      return "render";
  }
}

/** The capability and provider an old `backend` maps to, given the row's tool and kind. */
export function fromBackend(
  backend: Backend,
  tool: string,
  kind: Asset["kind"],
): Pick<Asset, "capability" | "provider"> {
  switch (backend) {
    case "local":
      return { capability: capabilityOf(kind, tool), provider: providerOfTool(tool) };
    case "comfy-cloud":
      return { capability: capabilityOf(kind, tool), provider: "comfy-cloud" };
    case "elevenlabs":
      return {
        capability: kind === "audio" ? "voice" : capabilityOf(kind, tool),
        provider: "elevenlabs",
      };
    case "synth":
      return { capability: "sfx", provider: "framevise" };
    case "capture":
      return { capability: "capture", provider: providerOfTool(tool) };
    case "import":
      return { capability: "import", provider: "user" };
  }
}

function isBackend(value: unknown): value is Backend {
  return (BACKENDS as readonly unknown[]).includes(value);
}

/**
 * A parsed manifest line in the current shape: an old line's `backend` swapped for the fields it
 * maps to; anything else as it came, for the schema to judge (an unknown `backend`, or one beside
 * the new fields, is still refused).
 */
export function fromOldLine(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
  const { backend, ...rest } = raw as Record<string, unknown>;
  if (!isBackend(backend) || "capability" in rest || "provider" in rest) return raw;
  const tool = typeof rest.tool === "string" ? rest.tool : "";
  const kind = (typeof rest.kind === "string" ? rest.kind : "data") as Asset["kind"];
  return { ...rest, ...fromBackend(backend, tool, kind) };
}
