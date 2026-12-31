/**
 * `framevise uninstall --everything`: takes framevise off this computer. It says first what goes and
 * how big it is, and asks once. Only a person at a terminal removes anything, as with
 * `tools install`: an agent or a script is told what would go, also with `--yes`.
 *
 * What goes is the engine home with the tools framevise fetched into it, the link
 * `~/.local/bin/framevise` when framevise made it, and what `install` added to each folder that was
 * set up. What stays is said at the end: the films always, whatever a person edited or put there,
 * programs that came from elsewhere, and the app, which only its user moves to the Trash. One that
 * broke off in the middle is finished by running it again.
 */
import { existsSync, lstatSync, readFileSync, readlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { engineMakes, registeredDirs, stopEngine } from "@framevise/engine/client";
import { InstallRecord, type InstallScope } from "@framevise/spec";
import { installedAt } from "../../engine-link/root.ts";
import type { Answer } from "../../main.ts";
import { EXIT } from "../../output/index.ts";
import { notedFolders } from "../install/folders.ts";
import { type Context, uninstall } from "../install/run.ts";
import { Refusal, real } from "../install/scope.ts";
import { type EngineFolder, engineFolder, type Left, removeEngineFolder } from "./engine-folder.ts";

export interface Place {
  /** The person's home, the program's own folder (`source`) and, at a terminal, who is asked. */
  ctx: Context;
  /** The engine home. */
  home: string;
  /** Whether a person types and reads here. */
  person: boolean;
  /** Where the app may lie, beside the one this program is in. */
  apps: readonly string[];
  print: (line: string) => void;
}

export interface Options {
  /** Goes on without asking, for a person all the same. */
  yes: boolean;
}

interface SetUp {
  dir: string;
  scope: InstallScope;
  /** How many files and settings framevise added to it. */
  added: number;
  /** A file the record names where framevise writes none: then the record is not framevise's. */
  odd?: string;
}

/** All there is of framevise here, found without a change. */
interface Survey {
  engine: EngineFolder | undefined;
  links: string[];
  folders: SetUp[];
  films: string[];
  /** What the engine is making, and would not finish. */
  making: string[];
  left: Left[];
}

/** The app that holds the program in `source`, as `bun run package` lays it. */
const IN_APP = /^(.*\/[^/]+\.app)\/Contents\/Resources\/framevise$/;
const LINKED = /\/Framevise\.app\/Contents\/Resources\/framevise\/bin\/framevise$/;

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

function linkAt(path: string): string | undefined {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The link to this program or to one in the app, and `fv` beside it (`linkAlias`). A file of that
 * name, or a link to anything else, is somebody's own.
 */
function commandLinks({ ctx }: Place): Pick<Survey, "links" | "left"> {
  const bin = join(ctx.home, ".local", "bin");
  const command = join(bin, "framevise");
  const to = linkAt(command);
  const program = join(ctx.source, "bin", "framevise");
  const ours =
    to !== undefined &&
    (LINKED.test(to) || (ctx.built === true && real(command) === real(program)));
  if (ours) {
    const alias = join(bin, "fv");
    return { links: [command, ...(linkAt(alias) === "framevise" ? [alias] : [])], left: [] };
  }
  const why = to === undefined ? "is not a link framevise made" : `leads to ${to}`;
  return { links: [], left: existsSync(command) || to ? [{ path: command, why }] : [] };
}

/** The set up folder `dir`; undefined where framevise is not in it. Only `person` has user settings. */
function setUp(dir: string, person: string): SetUp | undefined {
  const file = join(dir, ".fv", "install.json");
  if (!existsSync(file)) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch {}
  // A record that cannot be read is refused in its turn, with the reason.
  const { data } = InstallRecord.safeParse(json);
  const hosts = Object.values(data?.hosts ?? {});
  const added = hosts.reduce((sum, { files, merged }) => sum + files.length + merged.length, 0);
  const scope = dir === person ? (data?.scope ?? "project") : "project";
  const odd =
    scope === "project"
      ? hosts.flatMap(({ files }) => files).find(({ path }) => !/^\.(claude|opencode)\//.test(path))
      : undefined;
  return { dir, scope, added, ...(odd ? { odd: odd.path } : {}) };
}

/**
 * The folders that were set up: those written down, those the known films lie in, the one this runs
 * in, and the user's own settings, which an earlier version wrote to.
 */
function setUpFolders({ ctx, home }: Place, films: readonly string[]) {
  const noted = notedFolders(home);
  const near = [...films, ctx.project].map(installedAt).filter((dir) => dir !== undefined);
  const dirs = [...new Set([...noted, ...near, ctx.home].map(real))];
  const folders = dirs.map((dir) => setUp(dir, real(ctx.home))).filter((one) => one !== undefined);
  const gone = noted
    .filter((dir) => !existsSync(dir))
    .map((path) => ({
      path,
      why: "was set up and is not there now: if you moved it, run framevise uninstall in it first",
    }));
  return { folders, gone };
}

function knownFilms(home: string): { films: string[]; left: Left[] } {
  try {
    return { films: registeredDirs(home).filter((dir) => existsSync(dir)), left: [] };
  } catch (e) {
    return { films: [], left: [{ path: home, why: text(e) }] };
  }
}

async function survey(place: Place): Promise<Survey> {
  const { ctx, home } = place;
  const { films, left } = knownFilms(home);
  const engine = engineFolder(home, films, ctx.home);
  const command = commandLinks(place);
  const { folders, gone } = setUpFolders(place, films);
  return {
    ...{ engine, films, folders, links: command.links },
    making: engine && left.length === 0 ? await engineMakes(home) : [],
    left: [...left, ...(engine?.left ?? []), ...command.left, ...gone],
  };
}

const size = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/** At most this many paths of one kind are said; `--json` has them all. */
const SAID = 12;

function some<T>(list: readonly T[], line: (one: T) => string): string[] {
  const more = list.length - SAID;
  return [...list.slice(0, SAID).map(line), ...(more > 0 ? [`  and ${more} more`] : [])];
}

/** What goes, in the lines a person reads before the question. */
function goes({ engine, links, folders, making }: Survey): string[] {
  const { bytes, dir, goes = [] } = engine ?? {};
  const parts = bytes && [
    ...(bytes.tools > 0 ? [`${size(bytes.tools)} of tools and libraries it fetched`] : []),
    ...(bytes.voice > 0 ? [`${size(bytes.voice)} of voice models`] : []),
    "its record of your films' steps and approvals",
  ];
  return [
    "This takes framevise off this Mac. It removes:",
    ...(bytes && goes.length > 0
      ? [`- ${dir}, ${size(bytes.all)}:`, `  ${parts?.join(", ")}`]
      : []),
    ...links.map((link) => `- ${link}, the command (a link)`),
    ...some(folders, ({ dir, scope, added }) =>
      scope === "user"
        ? `- its agents and skills in Claude Code and OpenCode for all your projects (${added} files)`
        : `- what framevise added to ${dir} (${added} files and settings)`,
    ),
    ...(making.length > 0 ? [`It also stops what is being made now: ${making.join(", ")}.`] : []),
  ];
}

/** What stays, in lines; the films first. */
function stays(films: readonly string[], left: readonly Left[], app: Left[]): string[] {
  return [
    "What stays:",
    films.length > 0 ? "- your films, untouched:" : "- your films, wherever they are, untouched",
    ...some(films, (dir) => `  ${dir}`),
    ...some(left, ({ path, why }) => `- ${path} ${why}`),
    ...app.map(({ path, why }) => `- ${path} ${why}`),
  ];
}

/** The app, or the checkout, and how its user removes it: a program does not delete itself. */
function program({ ctx, apps }: Place): Left[] {
  const own = IN_APP.exec(ctx.source)?.[1];
  const found = [...new Set([...(own ? [own] : []), ...apps.filter((app) => existsSync(app))])];
  const data = join(ctx.home, "Library", "Application Support", "Framevise App");
  return [
    ...found.map((path) => ({
      path,
      why: "is the app: quit it and drag it to the Trash",
    })),
    ...(existsSync(data)
      ? [
          {
            path: data,
            why: "is the app's own folder, with notes you have not sent: delete it too",
          },
        ]
      : []),
    ...(ctx.built || own
      ? []
      : [{ path: ctx.source, why: "is the source this command runs from" }]),
    ...(ctx.built && !own ? [{ path: ctx.source, why: "is the program: delete the folder" }] : []),
  ];
}

/** Takes what framevise added out of each folder; the text of an edited file is kept there. */
async function clearFolders({ ctx }: Place, folders: readonly SetUp[]) {
  const failed: Left[] = [];
  const kept: Left[] = [];
  const { ask: _, ...quiet } = ctx;
  for (const { dir, scope, odd } of folders) {
    try {
      if (odd) throw new Refusal(`its .fv/install.json names ${odd}, which framevise never writes`);
      const done = await uninstall({ ...quiet, project: dir }, scope);
      for (const { path, copy } of done.kept)
        kept.push({
          path: join(dir, copy ?? path),
          why: `has your text of ${path}, which you edited`,
        });
    } catch (e) {
      const why = e instanceof Refusal ? `still has it: ${e.message}` : `still has it: ${text(e)}`;
      failed.push({ path: dir, why });
    }
  }
  return { failed, kept };
}

const FOR_A_PERSON =
  "Nothing was removed. All of framevise is removed only by a person, who types this in their own " +
  "terminal: framevise uninstall --everything";

export async function everything(place: Place, { yes }: Options): Promise<Answer> {
  const { ctx, home, print } = place;
  const found = await survey(place);
  const { links, folders, films } = found;
  const app = program(place);
  const plan = { engine: found.engine, links, folders, making: found.making };
  if (!found.engine?.goes.length && links.length + folders.length === 0) {
    const nothing = "There is nothing of framevise left to remove.";
    return {
      body: { ok: true, removed: [], films, stays: [...found.left, ...app] },
      text: [nothing, ...stays(films, found.left, app)],
    };
  }
  const shown = [...goes(found), ...stays(films, found.left, app)];
  const { ask } = ctx;
  if (!place.person || !(yes || ask)) {
    const message = place.person
      ? "Nothing was removed. With --yes it goes on without a question."
      : FOR_A_PERSON;
    return {
      body: {
        error: "refused",
        message,
        would_remove: plan,
        films,
        stays: [...found.left, ...app],
      },
      text: [...shown, message],
      exit: EXIT.refused,
    };
  }
  for (const line of shown) print(line);
  if (!yes && !(await ask?.("Remove it? [y/N] "))) {
    return { body: { ok: true, removed: [] }, text: ["Nothing was removed."] };
  }

  // First, since it may refuse, and then all is as it was.
  const release = found.engine ? await stopEngine(home) : () => {};
  let failed: Left[] = [];
  let kept: Left[] = [];
  const removed: string[] = [];
  let bytes = 0;
  try {
    ({ failed, kept } = await clearFolders(place, folders));
    removed.push(...folders.map(({ dir }) => dir).filter((d) => !failed.some((f) => f.path === d)));
    // Looked at again: the engine has written since, and a folder may have become another.
    const engine = engineFolder(home, knownFilms(home).films, ctx.home);
    // While a folder still has it, the list of folders stays for the next time.
    if (engine && failed.length === 0) {
      const not = removeEngineFolder(engine, release);
      const stuck = new Set(not.map(({ path }) => path));
      failed.push(...not);
      kept.push(...engine.left);
      removed.push(...engine.goes.filter((path) => !stuck.has(path)));
      bytes = engine.bytes.all;
    }
  } finally {
    release();
  }
  if (failed.length === 0) {
    for (const link of commandLinks(place).links) {
      unlinkSync(link);
      removed.push(link);
    }
  }
  const others = found.left.filter(({ path }) => !kept.some((one) => one.path === path));
  const left = [...failed, ...kept, ...others];
  const ended =
    failed.length > 0
      ? "Not all of framevise could be removed. Put right what is named here, then run this again."
      : `framevise is removed${bytes > 0 ? `, and ${size(bytes)} are free again` : ""}.`;
  return {
    body: { ok: failed.length === 0, removed, films, stays: [...left, ...app] },
    text: [ended, ...stays(films, left, app)],
    exit: failed.length > 0 ? EXIT.misses : EXIT.ok,
  };
}

/** Where a Mac keeps the app. */
export const appPlaces = (person: string): string[] =>
  ["/Applications", join(person, "Applications")].map((dir) => join(dir, "Framevise.app"));
