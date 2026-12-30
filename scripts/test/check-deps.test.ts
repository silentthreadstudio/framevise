import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkFile, checkLicence, checkManifest, checkRepo, importsOf } from "../check-deps.ts";

const rules = (path: string, code: string) => checkFile(path, code).map((f) => f.rule);

describe("importsOf", () => {
  test("reads static, re-export, side-effect, dynamic and require specifiers", () => {
    const code = [
      'import { a } from "x1";',
      'import type { B } from "x2";',
      'export * from "x3";',
      'import "x4";',
      'const m = await import("x5");',
      'const r = require("x6");',
    ].join("\n");
    expect(importsOf(code)).toEqual(["x1", "x2", "x3", "x4", "x5", "x6"]);
  });

  test("ignores imports mentioned in comments", () => {
    expect(importsOf('// import { a } from "nope";\n/* import "nope2" */')).toEqual([]);
  });
});

describe("workspace rules", () => {
  test("spec imports nothing in the workspace (rule 1)", () => {
    expect(rules("packages/spec/src/a.ts", 'import "@framevise/engine";')).toEqual([1]);
  });

  test("engine may import spec (rule 2)", () => {
    expect(rules("packages/engine/src/jobs/a.ts", 'import "@framevise/spec";')).toEqual([]);
  });

  test("engine/client stays inside client/ (rule 2)", () => {
    expect(rules("packages/engine/src/client/a.ts", 'import "../journal/db.ts";')).toEqual([2]);
    expect(rules("packages/engine/src/client/a.ts", 'import "./b.ts";')).toEqual([]);
  });

  test("cli uses engine/client, never engine internals (rule 3)", () => {
    expect(rules("packages/cli/src/a.ts", 'import "@framevise/engine/client";')).toEqual([]);
    expect(rules("packages/cli/src/a.ts", 'import "@framevise/engine";')).toEqual([3]);
    expect(
      rules("packages/cli/src/a.ts", 'import type { J } from "@framevise/engine/journal";'),
    ).toEqual([3]);
  });

  test("desktop may not import hosts (rule 4)", () => {
    expect(rules("packages/desktop/src/a.ts", 'import "@framevise/hosts";')).toEqual([4]);
  });

  test("hosts imports spec only (rule 5)", () => {
    expect(rules("packages/hosts/src/a.ts", 'import "@framevise/engine/client";')).toEqual([5]);
  });

  test("nothing imports cli or desktop (rule 6)", () => {
    expect(rules("packages/hosts/src/a.ts", 'import "@framevise/cli";')).toEqual([5]);
    expect(rules("packages/engine/src/a.ts", 'import "@framevise/desktop";')).toEqual([2]);
  });

  test("a relative import may not reach into another package", () => {
    expect(rules("packages/cli/src/a.ts", 'import "../../engine/src/x.ts";')).toEqual([3]);
  });

  test("declared dependencies follow the same rules", () => {
    expect(
      checkManifest("hosts", { dependencies: { "@framevise/engine": "workspace:*" } }),
    ).toHaveLength(1);
    expect(
      checkManifest("cli", { dependencies: { "@framevise/engine": "workspace:*" } }),
    ).toHaveLength(0);
  });
});

describe("Bun-only APIs (rule 9)", () => {
  test("allowed in a runtime adapter folder", () => {
    expect(
      rules("packages/engine/src/journal/db/bun.ts", 'import { Database } from "bun:sqlite";'),
    ).toEqual([]);
    expect(rules("packages/engine/src/jobs/proc/bun.ts", "Bun.spawn(['x']);")).toEqual([]);
  });

  test("refused elsewhere, as an import or as the global", () => {
    expect(rules("packages/engine/src/process/a.ts", 'import "bun:sqlite";')).toEqual([9]);
    expect(rules("packages/cli/src/a.ts", "const f = Bun.file('x');")).toEqual([9]);
  });

  test("bun:test is allowed in test files only", () => {
    expect(rules("packages/spec/src/a.test.ts", 'import { test } from "bun:test";')).toEqual([]);
    expect(rules("packages/spec/src/a.ts", 'import { test } from "bun:test";')).toEqual([9]);
  });
});

describe("the shipped program's entry (rule 10)", () => {
  test("imports the engine's and the command's main.ts, and nothing else", () => {
    const entry = (path: string) => rules("scripts/pack/main.ts", `await import("${path}");`);
    expect(entry("../../packages/engine/src/main.ts")).toEqual([]);
    expect(entry("../../packages/cli/src/main.ts")).toEqual([]);
    expect(entry("../../packages/engine/src/api/index.ts")).toEqual([10]);
    expect(entry("node:fs")).toEqual([10]);
  });
});

describe("licences (rule 8)", () => {
  test("GPL only in workers/blender", () => {
    expect(checkLicence("workers/blender/pyproject.toml", "GPL-3.0-or-later")).toEqual([]);
    expect(checkLicence("workers/audio/pyproject.toml", "GPL-3.0-or-later")).toHaveLength(1);
    expect(checkLicence("packages/spec/package.json", "Apache-2.0")).toEqual([]);
    expect(checkLicence("packages/spec/package.json", undefined)).toHaveLength(1);
  });
});

describe("checkRepo", () => {
  test("finds a violation in a real tree and passes a clean one", () => {
    const root = mkdtempSync(join(tmpdir(), "fv-deps-"));
    const put = (path: string, text: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    try {
      put("packages/hosts/package.json", JSON.stringify({ license: "Apache-2.0" }));
      put("packages/hosts/src/index.ts", 'import "@framevise/spec";\n');
      put("workers/blender/pyproject.toml", 'license = "GPL-3.0-or-later"\n');
      expect(checkRepo(root)).toEqual([]);

      put("packages/hosts/src/bad.ts", 'import "@framevise/engine";\n');
      expect(checkRepo(root).map((f) => f.rule)).toEqual([5]);

      put("scripts/pack/main.ts", 'import "../check-deps.ts";\n');
      expect(checkRepo(root).map((f) => f.rule)).toEqual([5, 10]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
