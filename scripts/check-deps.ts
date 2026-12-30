/**
 * Checks the workspace dependency rules (docs/ARCHITECTURE.md, "Dependency rules").
 *
 *   1. spec imports nothing in the workspace.
 *   2. engine imports spec only; engine/src/client imports spec only and stays inside client/.
 *   3. cli imports spec, engine/client and hosts, never engine internals.
 *   4. desktop imports spec and engine/client.
 *   5. hosts imports spec only.
 *   6. nothing imports cli or desktop.
 *   8. GPL code lives only in workers/blender.
 *   9. Bun-only APIs appear only in the engine's three runtime adapter folders.
 *  10. scripts/pack/main.ts, the shipped program's entry, imports the engine's and the command's
 *      main.ts and nothing else: the one place where both meet stays without logic of its own.
 *
 * Rule 7 (Python workers are reached only as processes) has nothing to check until a worker exists.
 * Run: bun scripts/check-deps.ts [root]. Exit 0 when clean, 1 with one line per finding.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

/** What each package (or sub-area) may import from the workspace. Anything else is a finding. */
export const ALLOWED: Record<string, readonly string[]> = {
  spec: [],
  engine: ["@framevise/spec"],
  "engine/client": ["@framevise/spec"],
  cli: ["@framevise/spec", "@framevise/engine/client", "@framevise/hosts"],
  hosts: ["@framevise/spec"],
  desktop: ["@framevise/spec", "@framevise/engine/client"],
};

/** The only folders where `bun:*` modules and the `Bun` global may appear (each has a Node twin). */
export const BUN_ADAPTERS = [
  "packages/engine/src/journal/db/",
  "packages/engine/src/jobs/proc/",
  "packages/engine/src/api/transport/",
];

/** The entry of the one program that is shipped, and all it may import. */
const PROGRAM = "scripts/pack/main.ts";
const PROGRAM_IMPORTS = ["../../packages/engine/src/main.ts", "../../packages/cli/src/main.ts"];

const GPL_WORKER = "workers/blender";
const SOURCE = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;
const TEST = /\.test\.(ts|tsx|js|mjs)$/;

export interface Finding {
  rule: number;
  file: string;
  message: string;
}

/** Strips comments so a mention in prose is never read as an import. */
export function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** Every module specifier in a source file: static, re-export, side-effect, dynamic and require. */
export function importsOf(code: string): string[] {
  const src = stripComments(code);
  const found: string[] = [];
  const patterns = [
    /\b(?:import|export)\s[^"'`;]*?\sfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) for (const m of src.matchAll(re)) if (m[1]) found.push(m[1]);
  return found;
}

/** The area a file belongs to: `engine/client` for the client folder, else the package name. */
export function areaOf(relPath: string): string | undefined {
  const m = /^packages\/([^/]+)\//.exec(relPath);
  if (!m?.[1]) return undefined;
  if (relPath.startsWith("packages/engine/src/client/")) return "engine/client";
  return m[1];
}

/** The workspace package a specifier names (`@framevise/engine/client` stays whole). */
function workspaceTarget(spec: string): string | undefined {
  if (!spec.startsWith("@framevise/")) return undefined;
  const [scope, name, sub] = spec.split("/");
  return name === "engine" && sub === "client" ? `${scope}/${name}/client` : `${scope}/${name}`;
}

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e === "node_modules" || e === "dist" || e.startsWith(".")) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Checks one source file's imports and Bun usage. `relPath` is from the repo root, with `/`. */
export function checkFile(relPath: string, code: string): Finding[] {
  const findings: Finding[] = [];
  const area = areaOf(relPath);
  const isTest = TEST.test(relPath);
  const inAdapter = BUN_ADAPTERS.some((a) => relPath.startsWith(a));

  for (const spec of importsOf(code)) {
    if (spec.startsWith("bun:") && !inAdapter && !(isTest && spec === "bun:test")) {
      findings.push({
        rule: 9,
        file: relPath,
        message: `imports ${spec} outside a runtime adapter`,
      });
    }
    if (relPath === PROGRAM && !PROGRAM_IMPORTS.includes(spec)) {
      findings.push({ rule: 10, file: relPath, message: `may not import ${spec}` });
    }
    if (!area) continue;
    const target = workspaceTarget(spec);
    if (target) {
      if (!(ALLOWED[area] ?? []).includes(target)) {
        findings.push({
          rule: ruleFor(area),
          file: relPath,
          message: `${area} may not import ${spec}`,
        });
      }
    } else if (spec.startsWith(".")) {
      const to = resolve("/", dirname(relPath), spec).slice(1).split(sep).join("/");
      const home =
        area === "engine/client"
          ? "packages/engine/src/client/"
          : `packages/${relPath.split("/")[1]}/`;
      if (!to.startsWith(home)) {
        findings.push({
          rule: ruleFor(area),
          file: relPath,
          message: `relative import ${spec} leaves ${home.slice(0, -1)}`,
        });
      }
    }
  }
  if (!inAdapter && /(^|[^.\w$])Bun\./m.test(stripComments(code))) {
    findings.push({
      rule: 9,
      file: relPath,
      message: "uses the Bun global outside a runtime adapter",
    });
  }
  return findings;
}

function ruleFor(area: string): number {
  return { spec: 1, engine: 2, "engine/client": 2, cli: 3, desktop: 4, hosts: 5 }[area] ?? 6;
}

/** Declared workspace dependencies must be allowed too, so package.json can't drift from the code. */
export function checkManifest(pkg: string, manifest: { dependencies?: Record<string, string> }) {
  const findings: Finding[] = [];
  const allowed = new Set((ALLOWED[pkg] ?? []).map((t) => t.replace(/\/client$/, "")));
  for (const dep of Object.keys(manifest.dependencies ?? {})) {
    if (dep.startsWith("@framevise/") && !allowed.has(dep)) {
      findings.push({
        rule: ruleFor(pkg),
        file: `packages/${pkg}/package.json`,
        message: `${pkg} may not depend on ${dep}`,
      });
    }
  }
  return findings;
}

/** Rule 8: every package and worker is Apache-2.0 except workers/blender, which is GPL-3.0-or-later. */
export function checkLicence(relPath: string, licence: string | undefined): Finding[] {
  const want = relPath.startsWith(GPL_WORKER) ? "GPL-3.0-or-later" : "Apache-2.0";
  return licence === want
    ? []
    : [{ rule: 8, file: relPath, message: `licence is ${licence ?? "missing"}, expected ${want}` }];
}

export function checkRepo(root: string): Finding[] {
  const findings: Finding[] = [];
  const rel = (p: string) => relative(root, p).split(sep).join("/");

  for (const file of walk(join(root, "packages"))) {
    const r = rel(file);
    if (SOURCE.test(r)) findings.push(...checkFile(r, readFileSync(file, "utf8")));
    if (/^packages\/[^/]+\/package\.json$/.test(r)) {
      const manifest = JSON.parse(readFileSync(file, "utf8"));
      findings.push(...checkManifest(r.split("/")[1] ?? "", manifest));
      findings.push(...checkLicence(r, manifest.license));
    }
  }
  const program = join(root, PROGRAM);
  if (existsSync(program)) findings.push(...checkFile(PROGRAM, readFileSync(program, "utf8")));
  for (const file of walk(join(root, "workers"))) {
    const r = rel(file);
    if (!/^workers\/[^/]+\/pyproject\.toml$/.test(r)) continue;
    const m = /^license\s*=\s*"([^"]+)"/m.exec(readFileSync(file, "utf8"));
    findings.push(...checkLicence(r, m?.[1]));
  }
  return findings;
}

if (import.meta.main) {
  const root = resolve(process.argv[2] ?? ".");
  const findings = checkRepo(root);
  for (const f of findings) console.log(`✗ rule ${f.rule} · ${f.file}: ${f.message}`);
  console.log(
    findings.length === 0
      ? "✓ dependency rules: clean"
      : `✗ dependency rules: ${findings.length} finding(s)`,
  );
  process.exit(findings.length === 0 ? 0 : 1);
}
