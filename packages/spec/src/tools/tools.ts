/**
 * The programs and libraries that films need and framevise does not ship: what each is, and what the
 * engine tells of it. The list itself is `list.ts`. A person installs one by copying its command,
 * from its makers' site, or by a press of the app's own button or a yes in a terminal; nobody else
 * names a command, only an id.
 */
import { z } from "zod";

export const ToolId = z.enum(["ffmpeg", "film-tools", "voices", "blender", "uv", "node"]);
export type ToolId = z.infer<typeof ToolId>;

/** `needed` for every film, `voice` if the user wants one, `used` only if they use it. */
export const ToolNeed = z.enum(["needed", "voice", "used"]);
export type ToolNeed = z.infer<typeof ToolNeed>;

/** One library of an entry that holds several. */
export const ToolPart = z.strictObject({
  name: z.string().min(1),
  version: z.string().min(1),
  licence: z.string().min(1),
  site: z.url(),
  /**
   * Told by the engine, absent in the list: `ready` is there in the version of the list, `other` is
   * there in another one, which `found` names. An engine from before this says nothing.
   */
  state: z.enum(["ready", "missing", "other"]).optional(),
  found: z.string().min(1).optional(),
});
export type ToolPart = z.infer<typeof ToolPart>;

/** How one system gets a tool. */
export interface ToolSystem {
  /**
   * The command, as programs with their words, run in this order with no shell. `{audio}` stands for
   * the folder of framevise's audio tools, `{libraries}` for the one that keeps the film libraries.
   */
  steps: readonly (readonly string[])[];
  /** A command to copy that needs a shell, and so is never run: in place of `steps`. */
  copy?: string;
  /** framevise may run it on a press. Absent: it is only copied. */
  button?: true;
  /** Where the user runs the copied command, when that matters. */
  where?: string;
  /** How much it loads, when that is a lot. */
  size?: string;
  /** The only processor it runs on. */
  arch?: "arm64";
}

/** A program that answers with its version, or files that are there. */
export type ToolDetect =
  | {
      /** Names looked up on the PATH, or whole paths, the first that is there. */
      programs: readonly string[];
      args: readonly string[];
      /** Its first group is the version; absent where the version says nothing of the tool. */
      version?: string;
    }
  | {
      /** All have to be there. `{audio}`, `{models}` and `*` for one folder of any name. */
      files: readonly string[];
    }
  | {
      /** The folder whose `node_modules` holds each of the entry's `parts` at its version. */
      packages: string;
    };

export interface ToolEntry {
  id: ToolId;
  name: string;
  /** What it is for, in one plain sentence. */
  does: string;
  need: ToolNeed;
  licence: string;
  /** The official address. */
  site: string;
  parts?: readonly ToolPart[];
  darwin?: ToolSystem;
  linux?: ToolSystem;
  /**
   * A folder of framevise's own that the install in a terminal empties first. The engine never does:
   * it adds what is missing, and puts the folder back as it was when that ends badly.
   */
  fresh?: string;
  /** Shown only while it is not ready: what everybody who got this far has as a rule. */
  onlyWhenMissing?: true;
  detect: ToolDetect;
}

export const ToolState = z.enum(["missing", "ready", "installing", "failed"]);
export type ToolState = z.infer<typeof ToolState>;

/** The most lines of an install's output that are kept, the newest ones. */
export const TOOL_OUTPUT_MAX = 200;

/** A tool as it stands on this computer. */
export const Tool = z.strictObject({
  id: ToolId,
  name: z.string().min(1),
  does: z.string().min(1),
  need: ToolNeed,
  licence: z.string().min(1),
  site: z.url(),
  size: z.string().optional(),
  /** The screen shows it only while its state is not `ready`. */
  onlyWhenMissing: z.literal(true).optional(),
  parts: z.array(ToolPart).optional(),
  /** The command to copy; absent where none is known for this system. */
  command: z.string().optional(),
  /** Where to run it, when that matters. */
  where: z.string().optional(),
  state: ToolState,
  version: z.string().optional(),
  /** Present where a press can install it now: exactly what the press runs. */
  install: z.strictObject({ runs: z.string().min(1) }).optional(),
  /** Why there is no button although there would be one, in a sentence. */
  blocked: z.string().optional(),
  /** One plain sentence on what went wrong. */
  why: z.string().optional(),
  /** What the last install wrote, the oldest line first. */
  output: z.array(z.string()).max(TOOL_OUTPUT_MAX).optional(),
});
export type Tool = z.infer<typeof Tool>;

/** `POST /v0/tools` and `GET /room/v0/tools`; `again` looks anew instead of telling what it found. */
export const ToolsRequest = z.strictObject({ again: z.boolean().optional() });
export type ToolsRequest = z.infer<typeof ToolsRequest>;

export const ToolsResponse = z.strictObject({ tools: z.array(Tool) });
export type ToolsResponse = z.infer<typeof ToolsResponse>;

/** `POST /room/v0/tools/<id>/install` and `/stop`: the id is in the path, and nothing else is said. */
export const ToolPress = z.strictObject({});
export type ToolPress = z.infer<typeof ToolPress>;

const BARE = /^[\w@%+=:,./-]+$/;
const shellWord = (word: string) => (BARE.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

/** The folders that stand in the list as `{audio}` and `{libraries}`. */
export interface ToolFolders {
  audio: string;
  libraries: string;
}

export const inFolders = (word: string, { audio, libraries }: ToolFolders): string =>
  word.replaceAll("{audio}", audio).replaceAll("{libraries}", libraries);

/**
 * The steps of `system` with its folders filled in. Of `parts` those that are ready are left out, so
 * that only the missing ones are installed; when all are ready the steps name them all.
 */
export function toolSteps(
  system: ToolSystem,
  folders: ToolFolders,
  parts: readonly ToolPart[] = [],
): string[][] {
  const ready = parts.filter(({ state }) => state === "ready");
  const had = new Set(
    ready.length < parts.length ? ready.map(({ name, version }) => `${name}@${version}`) : [],
  );
  return system.steps.map((step) =>
    step.filter((word) => !had.has(word)).map((word) => inFolders(word, folders)),
  );
}

/** Steps as one line that a person copies into a terminal. */
export const commandLine = (steps: readonly (readonly string[])[]): string =>
  steps.map((step) => step.map(shellWord).join(" ")).join(" && ");

/** What installs `entry` on this computer; undefined where nothing is known for it. */
export function systemOf(entry: ToolEntry, platform: string, arch: string): ToolSystem | undefined {
  const system =
    platform === "darwin" ? entry.darwin : platform === "linux" ? entry.linux : undefined;
  return system?.arch && system.arch !== arch ? undefined : system;
}

/** The programs that run installs, as a sentence names them. */
const INSTALLERS: Record<string, string> = {
  brew: "Homebrew (brew.sh)",
  uv: "uv (docs.astral.sh/uv)",
  npm: "Node (nodejs.org), which brings npm,",
};

/** Said where the program that would install is not there. */
export const noInstaller = (program: string): string =>
  `${INSTALLERS[program] ?? program} is not on this computer, so framevise cannot install this. ` +
  "Install that first, or get the tool from its makers.";
