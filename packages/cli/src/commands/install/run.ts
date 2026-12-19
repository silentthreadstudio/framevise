/**
 * install, `install --check`, update and uninstall (plan § 5.5, D30), over a `Context` so the tests
 * run them on temp folders. Every read of `.fv/install.json` goes through `validateInstall`, and of
 * a shipped `release.json` through `validateRelease`. Everything that can refuse is checked before
 * the first write; the record is written last.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type FileWrite, generate, type Profile } from "@framevise/hosts";
import {
  type Host,
  type InstalledHost,
  InstallProfile,
  InstallRecord,
  type InstallScope,
  validateInstall,
} from "@framevise/spec";
import { checkFloor, cliName, hostVersion, readRelease } from "./host.ts";
import { guard, type Layout, layout, Refusal, shown, toScope } from "./scope.ts";
import { type Ask, type Drift, drift, type Outcome, removeAt, sync } from "./sync.ts";

export interface Context {
  /** The project folder (project scope). */
  project: string;
  home: string;
  /** PATH (for the host, `framevise` and `fv`) and XDG_CONFIG_HOME. */
  env: NodeJS.ProcessEnv;
  /** Holds `agents/`, `skills/` and, once the release script ships one, `release.json`. */
  source: string;
  /** The framevise version recorded. */
  version: string;
  ask?: Ask;
}

type HostAnswers = NonNullable<InstallProfile["hosts"][Host]>;

/** The CLI permission rules a host plan always carries; dropped when the owner declines. */
const PERMISSIONS: Record<Host, string> = {
  claude: "/permissions/allow",
  opencode: "/permissions",
};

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

/** One host's plan for these answers, mapped onto the scope. */
function planFor(
  ctx: Context,
  lay: Layout,
  host: Host,
  cli: InstallProfile["cli"],
  answers: HostAnswers,
): FileWrite[] {
  const profile: Profile = {
    cli: { name: "framevise", fvLinked: cli === "fv" },
    stopHook: "stopHook" in answers ? answers.stopHook : false,
    ...(answers.model === undefined ? {} : { model: answers.model }),
  };
  const plan = generate(host, profile, ctx.source).filter(
    (w) => answers.permissions || w.kind !== "merge" || w.pointer !== PERMISSIONS[host],
  );
  return toScope(lay, host, plan);
}

export interface InstallOptions {
  host: Host;
  scope: InstallScope;
  answers: HostAnswers;
}

export async function install(ctx: Context, options: InstallOptions) {
  const { host, scope } = options;
  const lay = layout(scope, ctx.project, ctx.home, ctx.env);
  const release = readRelease(ctx.source);
  const record = readRecord(lay);
  const saved = readProfile(lay);
  const version = hostVersion(host, ctx.env, ctx.home);
  checkFloor(host, version, release);
  const cli = cliName(ctx.env, false).name;
  const profile: InstallProfile = {
    specVersion: 0,
    cli,
    hosts: { ...saved?.hosts, [host]: options.answers },
  };
  const out: Outcome = { changes: [], kept: [] };
  const plan = planFor(ctx, lay, host, cli, options.answers);
  const files = await sync(
    lay,
    host,
    record?.hosts[host],
    plan,
    { ask: ctx.ask, uninstalling: false },
    out,
  );
  writeJson(join(lay.fv, PROFILE), profile);
  writeRecord(lay, {
    specVersion: 0,
    framevise: ctx.version,
    scope,
    hosts: { ...record?.hosts, [host]: { version, ...files } },
  });
  return { ok: true, scope, host, version, cli, ...out };
}

export interface CheckOptions {
  /** Only this host; otherwise every recorded host. */
  host?: Host;
  scope: InstallScope;
  /** The answers for a host not installed yet. */
  answers: HostAnswers;
}

/** `install --check`: what differs from a fresh plan, by path; writes nothing. */
export function check(ctx: Context, options: CheckOptions): { ok: boolean; drift: Drift[] } {
  const lay = layout(options.scope, ctx.project, ctx.home, ctx.env);
  readRelease(ctx.source);
  const record = readRecord(lay);
  const saved = readProfile(lay);
  const hosts = options.host ? [options.host] : (Object.keys(record?.hosts ?? {}) as Host[]);
  const found = hosts.flatMap((host) => {
    const answers = saved?.hosts[host] ?? options.answers;
    const plan = planFor(ctx, lay, host, saved?.cli ?? "framevise", answers);
    return drift(lay, host, record?.hosts[host], plan);
  });
  return { ok: found.length === 0, drift: found };
}

/** Brings every recorded host up to this release with the saved answers (plan § 5.5). */
export async function update(ctx: Context, scope: InstallScope) {
  const lay = layout(scope, ctx.project, ctx.home, ctx.env);
  const release = readRelease(ctx.source);
  const record = readRecord(lay);
  const saved = readProfile(lay);
  if (!record || !saved) {
    throw new Refusal(`nothing is installed in ${lay.base}: run framevise install --host <host>`);
  }
  const hosts = Object.keys(record.hosts) as Host[];
  const versions = new Map<Host, string>();
  for (const host of hosts) {
    if (!saved.hosts[host])
      throw new Refusal(`${shown(lay, join(lay.fv, PROFILE))} has no answers for ${host}`);
    const version = hostVersion(host, ctx.env, ctx.home);
    checkFloor(host, version, release);
    versions.set(host, version);
  }
  const cli = cliName(ctx.env, true);
  const out: Outcome = { changes: [], kept: [] };
  const installed: Partial<Record<Host, InstalledHost>> = {};
  for (const host of hosts) {
    const plan = planFor(ctx, lay, host, cli.name, saved.hosts[host] as HostAnswers);
    const files = await sync(
      lay,
      host,
      record.hosts[host],
      plan,
      { ask: ctx.ask, uninstalling: false },
      out,
    );
    installed[host] = { version: versions.get(host) as string, ...files };
  }
  writeJson(join(lay.fv, PROFILE), { ...saved, cli: cli.name });
  writeRecord(lay, { ...record, framevise: ctx.version, hosts: installed });
  const notes = cli.removed
    ? [`removed ${cli.removed}: another fv is on the PATH, so framevise is called by its full name`]
    : [];
  return { ok: true, scope, cli: cli.name, notes, ...out };
}

/** Removes exactly what is recorded, for one host or all; an edited file only after asking. */
export async function uninstall(ctx: Context, scope: InstallScope, only?: Host) {
  const lay = layout(scope, ctx.project, ctx.home, ctx.env);
  readRelease(ctx.source);
  const record = readRecord(lay);
  const saved = readProfile(lay);
  const out: Outcome = { changes: [], kept: [] };
  if (!record) return { ok: true, scope, ...out };
  const hosts = (Object.keys(record.hosts) as Host[]).filter(
    (h) => only === undefined || h === only,
  );
  const left = { ...record.hosts };
  const answers = { ...saved?.hosts };
  for (const host of hosts) {
    await sync(lay, host, record.hosts[host], [], { ask: ctx.ask, uninstalling: true }, out);
    delete left[host];
    delete answers[host];
  }
  if (Object.keys(left).length === 0) {
    removeAt(join(lay.fv, PROFILE), lay.base);
    removeAt(join(lay.fv, RECORD), lay.base);
  } else {
    if (saved) writeJson(join(lay.fv, PROFILE), { ...saved, hosts: answers });
    writeRecord(lay, { ...record, hosts: left });
  }
  return { ok: true, scope, ...out };
}
