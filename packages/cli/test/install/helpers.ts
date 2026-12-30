/**
 * A temp rig for the installer: a project, a HOME, a bin folder with fake `claude`, `opencode` and
 * `framevise`, and a copy of the repo's source that a test may change. Nothing touches the real
 * HOME, ~/.claude or ~/.config/opencode.
 */
import { execFile } from "node:child_process";
import {
  chmodSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Context } from "../../src/commands/install/run.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");

export interface Rig {
  root: string;
  project: string;
  home: string;
  /** Holds the fake hosts and `framevise`; the `fv` link lands here. */
  bin: string;
  /** A copy of `agents/`, `skills/` and `steps/`. */
  source: string;
  ctx: Context;
}

/** An executable shell script. */
export function script(file: string, body: string): void {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

/** Sets what the fake host prints for `--version`. */
export function hostAt(rig: Rig, host: "claude" | "opencode", version: string): void {
  script(join(rig.bin, host), `echo "${version}"`);
}

export async function withRig(fn: (rig: Rig) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "fv-install-"));
  const rig: Rig = {
    root,
    project: join(root, "project"),
    home: join(root, "home"),
    bin: join(root, "bin"),
    source: join(root, "source"),
    ctx: undefined as unknown as Context,
  };
  for (const dir of [rig.project, rig.home, rig.bin]) mkdirSync(dir);
  for (const dir of ["agents", "skills", "steps"])
    cpSync(join(REPO, dir), join(rig.source, dir), { recursive: true });
  hostAt(rig, "claude", "2.1.353 (Claude Code)");
  hostAt(rig, "opencode", "v2.6.4");
  script(join(rig.bin, "framevise"), "exit 0");
  rig.ctx = {
    project: rig.project,
    home: rig.home,
    env: { PATH: rig.bin, HOME: rig.home },
    source: rig.source,
    version: "0.1.0",
  };
  try {
    await fn(rig);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Every file and link under `dir` with its content, so two snapshots compare a whole tree. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      const path = rel ? `${rel}/${name}` : name;
      const stat = lstatSync(join(dir, path));
      if (stat.isSymbolicLink()) out[path] = `-> ${readlinkSync(join(dir, path))}`;
      else if (stat.isDirectory()) {
        out[`${path}/`] = "";
        walk(path);
      } else out[path] = readFileSync(join(dir, path), "utf8");
    }
  };
  walk("");
  return out;
}

/** HOME as framevise sees it: Bun, when it runs the command, keeps its own cache in `~/Library`. */
export const homeOf = (rig: Rig) =>
  Object.fromEntries(Object.entries(snapshot(rig.home)).filter(([k]) => !k.startsWith("Library/")));

export const read = (file: string) => readFileSync(file, "utf8");
export const readJson = (file: string): unknown => JSON.parse(read(file));

export interface Run {
  code: number;
  json: unknown;
  stdout: string;
}

/** Runs the real `framevise` binary in the rig's project, with the rig's HOME and PATH only. */
export function framevise(rig: Rig, args: string[]): Promise<Run> {
  const env = { HOME: rig.home, PATH: [rig.bin].join(delimiter) };
  return new Promise((resolve) => {
    execFile(process.execPath, [MAIN, ...args], { cwd: rig.project, env }, (error, stdout) => {
      const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
      let json: unknown;
      try {
        json = JSON.parse(stdout);
      } catch {
        json = undefined;
      }
      resolve({ code, json, stdout });
    });
  });
}
