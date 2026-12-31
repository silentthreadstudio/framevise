/**
 * The programs and libraries that films need and framevise does not ship: what each is, and what the
 * engine tells of it. The list itself is `list.ts`. A person installs one by copying its command,
 * from its makers' site, or by a press of the app's own button or a yes in a terminal; nobody else
 * names a command or an address, only an id.
 */
import { z } from "zod";

export const ToolId = z.enum([
  "ffmpeg",
  "browser",
  "uv",
  "film-tools",
  "voices",
  "blender",
  "node",
]);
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

/** One archive that framevise fetches from a maker. */
export interface ToolFile {
  /** What it holds, as a person reads it: `ffmpeg 9.1`. */
  name: string;
  url: string;
  /** `sha256-` in hex or `sha512-` in base64, as its makers write each; nothing else is installed. */
  sum: string;
  /** Its exact size. */
  bytes: number;
  /** The folder it is unpacked into, below the tool's own; absent for that one. */
  to?: string;
  /** How many of the outer folders in the archive are left out. */
  strip?: number;
  /** The one of the entry's `parts` it belongs to: fetched only while that one is not ready. */
  part?: string;
}

/** What framevise fetches itself, on a press: from whom, and which files. */
export interface ToolFetch {
  /** Who made or gives out these files, in a sentence's words. */
  by: string;
  /** Their own page. */
  site: string;
  files: readonly ToolFile[];
  /** Runs of the fetched programs, by their paths in the tool's folder: all must end well. */
  tries?: readonly (readonly string[])[];
  /** What the steps after it fetch in turn, and from whom, in a sentence. */
  after?: string;
  /** The only processor the files are for. */
  arch?: "arm64";
}

/** Programs with their words, run in this order with no shell. */
export type ToolSteps = readonly (readonly string[])[];

/** How one system gets a tool. */
export interface ToolSystem {
  /** What the button fetches first, where the program is not on the computer yet. */
  fetch?: ToolFetch;
  /**
   * What the button runs then, and the command to copy. `{audio}` stands for the folder of
   * framevise's audio tools, `{libraries}` for the one that keeps the film libraries.
   */
  steps: ToolSteps;
  /**
   * The command to copy where it is another one than `steps`. As a line it may need a shell. The
   * button never runs it.
   */
  copy?: string | ToolSteps;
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
      /** Other programs that have to be there too. */
      also?: readonly string[];
      /** A folder of Python tools whose packages have to be there, as its `uv.lock` names them. */
      python?: string;
    }
  | {
      /** All have to be there. `{audio}`, `{models}` and `*` for one folder of any name. */
      files: readonly string[];
      /** As above. */
      python?: string;
    }
  | {
      /** The page version whose browser has to be there. */
      draws: string;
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
  /** Who makes it, where framevise fetches no files that name their giver. */
  by?: string;
  parts?: readonly ToolPart[];
  darwin?: ToolSystem;
  linux?: ToolSystem;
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
  /** Who makes it, where nothing in `fetch` names one. */
  by: z.string().min(1).optional(),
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
  /** The folders of framevise's own that a ready one lies in: without them it is gone again. */
  kept: z.array(z.string().min(1)).min(1).optional(),
  /**
   * Present where a press can install it now: exactly what the press runs, or the command that does
   * the same where framevise fetches the files itself.
   */
  install: z.strictObject({ runs: z.string().min(1) }).optional(),
  /** Present where a press would fetch files from their makers: which, and where they go. */
  fetch: z
    .strictObject({
      /** All of it in plain sentences. */
      says: z.string().min(1),
      by: z.string().min(1),
      site: z.url(),
      files: z
        .array(z.strictObject({ name: z.string().min(1), url: z.url(), bytes: z.number() }))
        .min(1),
      /** Of all files together. */
      bytes: z.number(),
      /** The folder they go into. */
      to: z.string().min(1),
    })
    .optional(),
  /** While its files are being fetched: how much of them is here. */
  progress: z.strictObject({ bytes: z.number(), of: z.number() }).optional(),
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

/** Whether a press leaves `part` as it is: it is ready, and another one is not. */
const isKept = (part: string, parts: readonly ToolPart[]) =>
  parts.some(({ state }) => state !== "ready") &&
  parts.some(({ name, state }) => name === part && state === "ready");

/**
 * `steps` with its folders filled in. Of `parts` those that are ready are left out, so that only
 * the missing ones are installed; when all are ready the steps name them all.
 */
export function toolSteps(
  steps: ToolSteps,
  folders: ToolFolders,
  parts: readonly ToolPart[] = [],
): string[][] {
  const kept = new Set(
    parts.filter(({ name }) => isKept(name, parts)).map((p) => `${p.name}@${p.version}`),
  );
  return steps.map((step) =>
    step.filter((word) => !kept.has(word)).map((word) => inFolders(word, folders)),
  );
}

/** The files a press fetches: those of the parts that are ready are left out in the same way. */
export const toolFiles = (fetch: ToolFetch, parts: readonly ToolPart[] = []): ToolFile[] =>
  fetch.files.filter(({ part }) => part === undefined || !isKept(part, parts));

/** Steps as one line that a person copies into a terminal. */
export const commandLine = (steps: ToolSteps): string =>
  steps.map((step) => step.map(shellWord).join(" ")).join(" && ");

/** The command to copy; undefined where there is none. */
export function commandToCopy(
  { steps, copy = steps }: ToolSystem,
  folders: ToolFolders,
  parts?: readonly ToolPart[],
): string | undefined {
  if (typeof copy !== "string") return commandLine(toolSteps(copy, folders, parts)) || undefined;
  const { audio, libraries } = folders;
  return inFolders(copy, { audio: shellWord(audio), libraries: shellWord(libraries) });
}

/** The command of framevise itself that does what the button does. */
export const installCommand = (id: ToolId): string => `framevise tools install ${id}`;

/** What an agent does about a tool that is not there: it cannot install one itself. */
export const askFor = (id: ToolId): string =>
  "ask the user to install it, in the app under Tools or in a terminal with " +
  `\`${installCommand(id)}\`, then try again`;

export const megabytes = (bytes: number): string => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

export const bytesOf = (files: readonly ToolFile[]): number =>
  files.reduce((sum, { bytes }) => sum + bytes, 0);

/** What a press fetches, from whom, how much and where to, for a person to read before it. */
export function fetchSays(
  { licence }: ToolEntry,
  fetch: ToolFetch,
  files: readonly ToolFile[],
  to: string,
): string {
  const names = [...new Set(files.map(({ name, part }) => part ?? name))];
  const what = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return [
    `framevise fetches ${what}, ${megabytes(bytesOf(files))}, from ${fetch.by} ` +
      `(${new URL(fetch.site).host}), and puts it into ${to}.`,
    ...(fetch.after ? [fetch.after] : []),
    `Licence: ${licence}.`,
  ].join(" ");
}

/** What installs `entry` on this computer; undefined where nothing is known for it. */
export function systemOf(entry: ToolEntry, platform: string, arch: string): ToolSystem | undefined {
  const system =
    platform === "darwin" ? entry.darwin : platform === "linux" ? entry.linux : undefined;
  if (!system || (system.arch && system.arch !== arch)) return undefined;
  if (!system.fetch?.arch || system.fetch.arch === arch) return system;
  // Its files are not for this processor: the command to copy is what is left.
  const { fetch: _, button: __, ...rest } = system;
  return rest;
}

/** The programs that run installs, as a sentence names them. */
const INSTALLERS: Record<string, string> = {
  brew: "Homebrew (brew.sh)",
  uv: "uv (in this list too)",
};

/** Said where the program that would install is not there. */
export const noInstaller = (program: string): string =>
  `${INSTALLERS[program] ?? program} is not on this computer, so framevise cannot install this. ` +
  "Install that first, or get the tool from its makers.";
