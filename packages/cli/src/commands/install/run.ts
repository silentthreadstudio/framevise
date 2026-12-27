/**
 * install, `install --check`, update and uninstall (plan § 5.5, D30), over a `Context` so the tests
 * run them on temp folders. Every read of `.fv/install.json` goes through `validateInstall`, and of
 * a shipped `release.json` through `validateRelease`. Everything that can refuse is checked before
 * the first write; the record is written last.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { allowRulesWaitOnTrust, type FileWrite, generate, type Profile } from "@framevise/hosts";
import {
  type Host,
  type InstalledHost,
  InstallProfile,
  InstallRecord,
  type InstallScope,
  validateInstall,
} from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import {
  type Cli,
  checkFloor,
  hostVersion,
  linkCli,
  NAMES,
  pathFix,
  probeCli,
  readRelease,
} from "./host.ts";
import { firstMissing, guard, type Layout, layout, pin, Refusal, shown, toScope } from "./scope.ts";
import {
  type Ask,
  apply,
  type Drift,
  drift,
  type Outcome,
  type Prepared,
  pendingOf,
  prepare,
  removeAt,
} from "./sync.ts";

export interface Context {
  /** The project folder (project scope). */
  project: string;
  home: string;
  /** PATH (for the host, `framevise` and `fv`), XDG_CONFIG_HOME and CLAUDE_CONFIG_DIR. */
  env: NodeJS.ProcessEnv;
  /** Holds `agents/`, `skills/`, `steps/` and, once the release script ships one, `release.json`. */
  source: string;
  /** The framevise version recorded. */
  version: string;
  ask?: Ask;
}

type HostAnswers = NonNullable<InstallProfile["hosts"][Host]>;

/** The saved settings every host renders with, beside its own answers. */
type Shared = Pick<InstallProfile, "voice" | "music">;

/**
 * The name every generated rule, permission and hook calls, recorded in `.fv/profile.json` and
 * returned: always `framevise`. The `fv` alias, when linked, is only allowed beside it (D15).
 */
const CLI = "framevise";

/**
 * What install tells the owner about a host's setup: only that Claude Code holds the allow rules
 * until the folder is trusted, when it does (the same test as the Claude loop rule).
 */
function notesFor(host: Host, scope: InstallScope, answers: HostAnswers): string[] {
  if (host !== "claude" || !allowRulesWaitOnTrust({ permissions: answers.permissions, scope })) {
    return [];
  }
  return [
    "Claude Code ignores this project's allow rules until you trust the folder: " +
      `every ${CLI} call asks for permission until then`,
  ];
}

const DIRECTOR = "fv-director";

const RECORD = "install.json";
const PROFILE = "profile.json";

function readJson(lay: Layout, name: string): unknown {
  const file = join(lay.fv, name);
  guard(lay.base, `.fv/${name}`);
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Refusal(`${shown(lay, file)} is not valid JSON`);
  }
}

function readRecord(lay: Layout): InstallRecord | undefined {
  const json = readJson(lay, RECORD);
  if (json === undefined) return undefined;
  const issues = validateInstall(json);
  if (issues.length > 0) {
    const list = issues.map((i) => `${i.path} ${i.message}`).join("; ");
    throw new Refusal(`${shown(lay, join(lay.fv, RECORD))}: ${list}`);
  }
  const record = InstallRecord.parse(json);
  if (record.scope !== lay.scope) {
    throw new Refusal(`${shown(lay, join(lay.fv, RECORD))} records a ${record.scope} install`);
  }
  return record;
}

function readProfile(lay: Layout): InstallProfile | undefined {
  const json = readJson(lay, PROFILE);
  if (json === undefined) return undefined;
  const parsed = InstallProfile.safeParse(json);
  if (!parsed.success) {
    throw new Refusal(`${shown(lay, join(lay.fv, PROFILE))}: ${parsed.error.issues[0]?.message}`);
  }
  return parsed.data;
}

function writeJson(file: string, value: unknown): void {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (existsSync(file) && readFileSync(file, "utf8") === text) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function writeRecord(lay: Layout, record: InstallRecord): void {
  const issues = validateInstall(record);
  if (issues.length > 0) {
    throw new Error(
      `the new install record is invalid: ${issues.map((i) => i.message).join("; ")}`,
    );
  }
  writeJson(join(lay.fv, RECORD), record);
}

/** One host's plan for these answers, mapped onto the scope; `alias` is the name the PATH answers. */
function planFor(
  ctx: Context,
  lay: Layout,
  host: Host,
  alias: Cli["name"],
  answers: HostAnswers,
  shared: Shared | undefined,
  steps: boolean,
): FileWrite[] {
  const profile: Profile = {
    cli: { name: CLI, fvLinked: alias === "fv" },
    permissions: answers.permissions,
    scope: lay.scope,
    stopHook: "stopHook" in answers ? answers.stopHook : false,
    ...(answers.model === undefined ? {} : { model: answers.model }),
    ...(shared?.voice === undefined ? {} : { voice: shared.voice }),
    ...(shared?.music === undefined ? {} : { music: shared.music }),
  };
  return toScope(lay, host, generate(host, profile, sourceOf(ctx, steps)));
}

/** The source of the agents and skills for the six steps, below `Context.source`. */
const STEPS = "steps";

/** A skill only that source has: a record that lists it was installed with `--new`. */
const ONLY_IN_STEPS = "fv-intent";

/** The root to plan from: update and `--check` stay with what the record says was installed. */
function sourceOf(ctx: Context, steps: boolean): string {
  return steps ? join(ctx.source, STEPS) : ctx.source;
}

const hasSteps = (recorded: InstalledHost | undefined) =>
  recorded?.files.some((f) => f.asset === ONLY_IN_STEPS) === true;

/** The answers given as flags; a flag not given keeps the saved answer. */
export interface Given {
  /** False with `--no-permissions`, true with `--permissions`. */
  permissions?: boolean;
  /** True with `--stop-hook`, false with `--no-stop-hook` (Claude Code only). */
  stopHook?: boolean;
  /** The model with `--model`; null with `--no-model`, which drops the saved one. */
  model?: string | null;
}

/** The flags over the saved answers, over the defaults (permissions granted, no Stop hook). */
function answersFor(host: Host, saved: HostAnswers | undefined, given: Given): HostAnswers {
  const permissions = given.permissions ?? saved?.permissions ?? true;
  const model = given.model === null ? undefined : (given.model ?? saved?.model);
  const withModel = model === undefined ? {} : { model };
  if (host === "opencode") return { permissions, ...withModel };
  const stopHook = given.stopHook ?? (saved && "stopHook" in saved ? saved.stopHook : false);
  return { permissions, stopHook, ...withModel };
}

/**
 * Plans each host for the alias the PATH answers and prepares it (every refusal); then links the
 * alias. Should the link answer differently (an `fv` appeared meanwhile), the hosts are planned
 * and prepared again for it.
 */
function prepareAndLink(
  ctx: Context,
  lay: Layout,
  hosts: [Host, InstalledHost | undefined, HostAnswers][],
  shared: Shared | undefined,
  unshadow: boolean,
  steps: (recorded: InstalledHost | undefined) => boolean = hasSteps,
): { cli: Cli; prepared: Prepared[] } {
  const prepareFor = (name: Cli["name"]) =>
    hosts.map(([host, recorded, answers]) =>
      prepare(lay, host, recorded, planFor(ctx, lay, host, name, answers, shared, steps(recorded))),
    );
  const probed = probeCli(ctx.env);
  const prepared = prepareFor(probed);
  const cli = linkCli(ctx.env, unshadow);
  return { cli, prepared: cli.name === probed ? prepared : prepareFor(cli.name) };
}

/**
 * What a user-scope record keeps about a host's folder: where it is (`root`), and the outermost
 * folder the install creates on the way to it (`created`), both decided before the first write.
 */
function folders(
  lay: Layout,
  host: Host,
  recorded: InstalledHost | undefined,
): Pick<InstalledHost, "root" | "created"> {
  if (lay.scope === "project") return {};
  const root = lay.root(host);
  const created = recorded ? recorded.created : firstMissing(root);
  return { root, ...(created === undefined ? {} : { created }) };
}

export interface InstallOptions {
  host: Host;
  scope: InstallScope;
  answers: Given;
  /** With `--new`: the agents and skills for the six steps, and the Director as who answers. */
  steps?: boolean;
}

export async function install(ctx: Context, options: InstallOptions) {
  const { host, scope } = options;
  const unpinned = layout(scope, ctx.project, ctx.home, ctx.env);
  const release = readRelease(ctx.source);
  const record = readRecord(unpinned);
  const lay = pin(unpinned, record);
  const saved = readProfile(lay);
  const version = hostVersion(host, ctx.env, ctx.home);
  checkFloor(host, version, release);
  const answers = answersFor(host, saved?.hosts[host], options.answers);
  const where = folders(lay, host, record?.hosts[host]);
  const hosts: [Host, InstalledHost | undefined, HostAnswers][] = [
    [host, record?.hosts[host], answers],
  ];
  const { prepared } = prepareAndLink(ctx, lay, hosts, saved, false, () => options.steps === true);
  const out: Outcome = { changes: [], kept: [] };
  const files = await apply(prepared[0] as Prepared, { ask: ctx.ask, uninstalling: false }, out);
  const profile: InstallProfile = {
    ...saved,
    specVersion: 0,
    cli: CLI,
    hosts: { ...saved?.hosts, [host]: answers },
  };
  writeJson(join(lay.fv, PROFILE), profile);
  writeRecord(lay, {
    specVersion: 0,
    framevise: ctx.version,
    scope,
    hosts: { ...record?.hosts, [host]: { version, ...files, ...where } },
  });
  const fix = pathFix(ctx.env, ctx.home, ctx.source);
  const notes = notesFor(host, scope, answers);
  if (fix !== undefined) {
    notes.push(`${CLI} is not on the PATH, so ${NAMES[host]} cannot run it: run the PATH command`);
  }
  // The user has another agent, which stays: the next step names the one that makes films.
  const other = out.kept.some((k) => k.pointer !== undefined);
  const open = other
    ? `in ${quoted(ctx.project)} run ${host} --agent ${DIRECTOR} and tell it your idea`
    : `open ${NAMES[host]} in ${quoted(ctx.project)} and tell it your idea`;
  return {
    ok: true,
    scope,
    host,
    host_version: version,
    cli: CLI,
    notes,
    ...out,
    ...(fix === undefined ? {} : { path_fix: fix }),
    next: fix === undefined ? open : `run the PATH command, then from that terminal ${open}`,
  };
}

export interface CheckOptions {
  /** Only this host; otherwise every recorded host. */
  host?: Host;
  scope: InstallScope;
  /** Flags over the saved answers, as install would take them. */
  answers: Given;
  /** With `--new`; without it, what the record says was installed. */
  steps?: boolean;
}

/**
 * `install --check`: what differs from a fresh plan, by path; writes nothing. Whether `fv` is
 * allowed follows the PATH, as a fresh install would decide it.
 */
export function check(ctx: Context, options: CheckOptions): { ok: boolean; drift: Drift[] } {
  const unpinned = layout(options.scope, ctx.project, ctx.home, ctx.env);
  readRelease(ctx.source);
  const record = readRecord(unpinned);
  const lay = pin(unpinned, record);
  const saved = readProfile(lay);
  const hosts = options.host ? [options.host] : (Object.keys(record?.hosts ?? {}) as Host[]);
  const found = hosts.flatMap((host) => {
    const answers = answersFor(host, saved?.hosts[host], options.answers);
    const recorded = record?.hosts[host];
    const steps = options.steps ?? hasSteps(recorded);
    const plan = planFor(ctx, lay, host, probeCli(ctx.env), answers, saved, steps);
    return drift(lay, host, recorded, plan);
  });
  return { ok: found.length === 0, drift: found };
}

/** Brings every recorded host up to this release with the saved answers (plan § 5.5). */
export async function update(ctx: Context, scope: InstallScope) {
  const unpinned = layout(scope, ctx.project, ctx.home, ctx.env);
  const release = readRelease(ctx.source);
  const record = readRecord(unpinned);
  const lay = pin(unpinned, record);
  const saved = readProfile(lay);
  if (!record || !saved) {
    throw new Refusal(`nothing is installed in ${lay.base}: run framevise install --host <host>`);
  }
  const hosts: [Host, InstalledHost | undefined, HostAnswers][] = [];
  const versions = new Map<Host, string>();
  for (const host of Object.keys(record.hosts) as Host[]) {
    const answers = saved.hosts[host];
    if (!answers) {
      throw new Refusal(`${shown(lay, join(lay.fv, PROFILE))} has no answers for ${host}`);
    }
    const version = hostVersion(host, ctx.env, ctx.home);
    checkFloor(host, version, release);
    versions.set(host, version);
    hosts.push([host, record.hosts[host], answers]);
  }
  const { cli, prepared } = prepareAndLink(ctx, lay, hosts, saved, true);
  const out: Outcome = { changes: [], kept: [] };
  const installed: Partial<Record<Host, InstalledHost>> = {};
  for (const one of prepared) {
    const files = await apply(one, { ask: ctx.ask, uninstalling: false }, out);
    const { root, created } = record.hosts[one.host] ?? {};
    installed[one.host] = {
      version: versions.get(one.host) as string,
      ...files,
      ...(root === undefined ? {} : { root }),
      ...(created === undefined ? {} : { created }),
    };
  }
  writeJson(join(lay.fv, PROFILE), { ...saved, cli: CLI });
  writeRecord(lay, { ...record, framevise: ctx.version, hosts: installed });
  const notes = cli.removed
    ? [`removed ${cli.removed}: another fv is on the PATH, so framevise is called by its full name`]
    : [];
  return { ok: true, scope, cli: CLI, notes, ...out };
}

/** Removes exactly what is recorded, for one host or all; an edited file only after asking. */
export async function uninstall(ctx: Context, scope: InstallScope, only?: Host) {
  const unpinned = layout(scope, ctx.project, ctx.home, ctx.env);
  readRelease(ctx.source);
  const record = readRecord(unpinned);
  const lay = pin(unpinned, record);
  const saved = readProfile(lay);
  const out: Outcome = { changes: [], kept: [] };
  if (!record) return { ok: true, scope, ...out };
  const hosts = (Object.keys(record.hosts) as Host[]).filter(
    (h) => only === undefined || h === only,
  );
  const prepared = hosts.map((host) => prepare(lay, host, record.hosts[host], []));
  // Nothing of it was recorded where the user's own file of the same name stayed.
  const waiting = hosts.flatMap((host) => pendingOf(lay, host));
  const left = { ...record.hosts };
  const answers = { ...saved?.hosts };
  for (const one of prepared) {
    await apply(one, { ask: ctx.ask, uninstalling: true }, out);
    delete left[one.host];
    delete answers[one.host];
  }
  for (const file of waiting) removeAt(file, lay.base);
  if (Object.keys(left).length === 0) {
    removeAt(join(lay.fv, PROFILE), lay.base);
    removeAt(join(lay.fv, RECORD), lay.base);
  } else {
    if (saved) writeJson(join(lay.fv, PROFILE), { ...saved, hosts: answers });
    writeRecord(lay, { ...record, hosts: left });
  }
  return { ok: true, scope, ...out };
}
