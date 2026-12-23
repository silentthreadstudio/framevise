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

/** Words that mark a sound as an effect, and as a voice, in a row's id or tool. */
const SFX_WORDS = new Set(["sfx", "tick", "knock", "slide", "swish", "whoosh"]);
const VOICE_WORDS = new Set(["tts", "voice", "speech", "narration"]);
/** Words that mark an old elevenlabs sound as music, which is otherwise a voice. */
const MUSIC_WORDS = new Set(["music", "track", "score", "theme", "song"]);

/** The whole words of a row's id and tool: `sound-sfx-slide` says sound, sfx and slide. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/);
}

/** What a file is, from its kind and the words of its id and tool (`sound-sfx-slide`, `tts`). */
export function capabilityOf(kind: Asset["kind"], words: string): AssetCapability {
  switch (kind) {
    case "image":
    case "video":
    case "model3d":
    case "capture":
    case "font":
      return kind;
    case "audio": {
      const said = wordsOf(words);
      if (said.some((w) => SFX_WORDS.has(w))) return "sfx";
      return said.some((w) => VOICE_WORDS.has(w)) ? "voice" : "music";
    }
    case "data":
      return "render";
  }
}

/** The row an old `backend` is mapped from: its id, tool and kind. */
export interface OldRow {
  id: string;
  tool: string;
  kind: Asset["kind"];
}

/** The capability and provider an old `backend` maps to. */
export function fromBackend(
  backend: Backend,
  { id, tool, kind }: OldRow,
): Pick<Asset, "capability" | "provider"> {
  const capability = capabilityOf(kind, `${id} ${tool}`);
  switch (backend) {
    case "local":
      return { capability, provider: providerOfTool(tool) };
    case "comfy-cloud":
      return { capability, provider: "comfy-cloud" };
    case "elevenlabs": {
      // An effect stays an effect; any other sound is a voice unless a music word names it.
      if (capability !== "music" && capability !== "voice") {
        return { capability, provider: "elevenlabs" };
      }
      const music = wordsOf(`${id} ${tool}`).some((w) => MUSIC_WORDS.has(w));
      return { capability: music ? "music" : "voice", provider: "elevenlabs" };
    }
    case "synth":
      return { capability: "sfx", provider: "framevise" };
    case "capture":
      return { capability: "capture", provider: providerOfTool(tool) };
    case "import":
      return { capability, provider: "user" };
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
  const id = typeof rest.id === "string" ? rest.id : "";
  const tool = typeof rest.tool === "string" ? rest.tool : "";
  const kind = (typeof rest.kind === "string" ? rest.kind : "data") as Asset["kind"];
  return { ...rest, ...fromBackend(backend, { id, tool, kind }) };
}
