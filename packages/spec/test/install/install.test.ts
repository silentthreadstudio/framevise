import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  InstallProfile,
  InstallRecord,
  jsonSchemas,
  MusicProvider,
  VoiceProvider,
  validateInstall,
} from "../../src/index.ts";

const FIXTURES = join(import.meta.dirname, "fixtures");
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
const fixtureNames = () =>
  ["valid", "invalid"].flatMap((kind) =>
    readdirSync(join(FIXTURES, kind)).map((f) => `${kind}/${f.replace(/\.json$/, "")}`),
  );
const found = (name: string) => validateInstall(fixture(name)).map((i) => [i.rule, i.path]);

/** The JSON Schema `bun run schema` writes, checked by an independent validator. */
const jsonSchema = new Ajv2020({ strict: true, allErrors: true }).compile(
  jsonSchemas()["install.v0.json"],
);

describe("valid install records", () => {
  test("a project install for both hosts, with merged entries, passes", () => {
    assert.deepEqual(validateInstall(fixture("valid/project")), []);
  });

  test("a user-scope install passes", () => {
    assert.deepEqual(validateInstall(fixture("valid/user-scope")), []);
  });
});

describe("invalid install records", () => {
  test("rejects a file with no hash", () => {
    assert.deepEqual(found("invalid/missing-hash"), [["shape", "/hosts/claude/files/0/sha256"]]);
  });

  test("rejects a sha256 that is not hex", () => {
    assert.deepEqual(found("invalid/sha256-not-hex"), [["shape", "/hosts/claude/files/0/sha256"]]);
  });

  test("rejects a sha256 of the wrong length", () => {
    assert.deepEqual(found("invalid/sha256-wrong-length"), [
      ["shape", "/hosts/claude/files/0/sha256"],
    ]);
  });

  test("rejects an absolute path", () => {
    assert.deepEqual(found("invalid/absolute-path"), [["shape", "/hosts/claude/files/0/path"]]);
  });

  test("rejects a path with a '..' segment", () => {
    assert.deepEqual(found("invalid/dotdot-path"), [["shape", "/hosts/claude/files/0/path"]]);
  });

  test("rejects a file path recorded twice for one host", () => {
    assert.deepEqual(found("invalid/duplicate-path"), [
      ["duplicate-path", "/hosts/claude/files/3/path"],
    ]);
  });

  test("rejects a merged entry recorded twice (same file and pointer)", () => {
    assert.deepEqual(found("invalid/duplicate-merged"), [
      ["duplicate-entry", "/hosts/opencode/merged/2"],
    ]);
  });

  test("rejects a file path recorded twice in different case (macOS disks ignore case)", () => {
    assert.deepEqual(found("invalid/duplicate-path-case"), [
      ["duplicate-path", "/hosts/claude/files/3/path"],
    ]);
  });

  test("rejects a file path recorded twice in NFC and NFD (APFS treats them as one file)", () => {
    assert.deepEqual(found("invalid/duplicate-path-nfd"), [
      ["duplicate-path", "/hosts/claude/files/1/path"],
    ]);
  });

  test("rejects a merged entry recorded twice with the file in different case", () => {
    const record = InstallRecord.parse(fixture("valid/project"));
    const merged = record.hosts.opencode?.merged;
    assert.ok(merged?.[0]);
    merged.push({ ...merged[0], file: "OpenCode.jsonc" });
    assert.deepEqual(
      validateInstall(record).map((i) => [i.rule, i.path]),
      [["duplicate-entry", "/hosts/opencode/merged/2"]],
    );
  });

  test("rejects a path that ends in /, which names a folder", () => {
    assert.deepEqual(found("invalid/folder-path"), [["shape", "/hosts/claude/files/0/path"]]);
  });

  test("rejects a merged file that ends in /", () => {
    const record = InstallRecord.parse(fixture("valid/project"));
    const entry = record.hosts.opencode?.merged[0];
    assert.ok(entry);
    entry.file = ".opencode/";
    assert.deepEqual(
      validateInstall(record).map((i) => [i.rule, i.path]),
      [["shape", "/hosts/opencode/merged/0/file"]],
    );
  });

  test("rejects a second spelling of a path ('.' segment), so one file has one entry", () => {
    assert.deepEqual(found("invalid/dot-segment-path"), [["shape", "/hosts/claude/files/0/path"]]);
  });

  test("a path error names the root folder, not the film", () => {
    const [issue] = validateInstall(fixture("invalid/absolute-path"));
    assert.equal(issue?.message, "must be relative to its root folder, not absolute");
  });

  test("the same path under two hosts is not a duplicate", () => {
    const record = InstallRecord.parse(fixture("valid/project"));
    const shared = record.hosts.claude?.files[0];
    assert.ok(shared);
    record.hosts.opencode?.files.push(shared);
    assert.deepEqual(validateInstall(record), []);
  });

  test("rejects a merged pointer that is not a JSON Pointer below the root", () => {
    for (const pointer of ["", "permissions/0", "/a~2b"]) {
      const record = InstallRecord.parse(fixture("valid/project"));
      const entry = record.hosts.opencode?.merged[0];
      assert.ok(entry);
      entry.pointer = pointer;
      assert.deepEqual(
        validateInstall(record).map((i) => [i.rule, i.path]),
        [["shape", "/hosts/opencode/merged/0/pointer"]],
        JSON.stringify(pointer),
      );
    }
  });
});

describe("user-scope host folders", () => {
  const withRoot = (root: unknown, created?: unknown) => ({
    specVersion: 0,
    framevise: "0.1.0",
    scope: "user",
    hosts: {
      opencode: {
        version: "2.6.4",
        files: [],
        merged: [],
        root,
        ...(created === undefined ? {} : { created }),
      },
    },
  });

  test("an absolute root and created folder pass", () => {
    const record = withRoot("/Users/a/.config/opencode", "/Users/a/.config");
    assert.deepEqual(validateInstall(record), []);
    assert.equal(jsonSchema(record), true);
  });

  test("refuses a relative root", () => {
    assert.deepEqual(found("invalid/relative-root"), [["shape", "/hosts/opencode/root"]]);
  });

  test("refuses a root that is not spelled once, in Zod and JSON Schema alike", () => {
    for (const root of ["/a/../b", "/a/./b", "/a//b", "/a/\nb", "/a/.."]) {
      const record = withRoot(root);
      assert.equal(validateInstall(record)[0]?.path, "/hosts/opencode/root", root);
      assert.equal(jsonSchema(record), false, root);
    }
    assert.equal(validateInstall(withRoot("/a", "rel"))[0]?.path, "/hosts/opencode/created");
  });
});

describe("install JSON Schema", () => {
  for (const name of fixtureNames()) {
    test(`${name}: JSON Schema and Zod agree`, () => {
      const json = fixture(name);
      assert.equal(jsonSchema(json), InstallRecord.safeParse(json).success);
    });
  }

  test("the valid records pass JSON Schema", () => {
    for (const name of ["valid/project", "valid/user-scope"]) {
      assert.ok(jsonSchema(fixture(name)), name);
    }
  });

  test("JSON Schema and Zod both refuse a __proto__ host key", () => {
    const record = fixture("valid/user-scope") as { hosts: { claude: unknown } };
    const bad = {
      ...record,
      hosts: JSON.parse(`{"__proto__": ${JSON.stringify(record.hosts.claude)}}`),
    };
    assert.equal(jsonSchema(bad), false, "JSON Schema");
    assert.equal(InstallRecord.safeParse(bad).success, false, "Zod");
  });
});

describe("install profile", () => {
  const profileSchema = new Ajv2020({ strict: true, allErrors: true }).compile(
    jsonSchemas()["profile.v0.json"],
  );
  /** Zod and the emitted JSON Schema must give the same answer for every profile. */
  const accepts = (profile: unknown) => {
    const zod = InstallProfile.safeParse(profile).success;
    assert.equal(
      profileSchema(profile),
      zod,
      `JSON Schema and Zod disagree on ${JSON.stringify(profile)}`,
    );
    return zod;
  };
  const withModels = (claude: string, opencode: string) => ({
    specVersion: 0,
    cli: "fv",
    hosts: {
      claude: { permissions: true, stopHook: false, model: claude },
      opencode: { permissions: false, model: opencode },
    },
  });

  test("a profile with one model per host passes", () => {
    assert.equal(accepts(withModels("sonnet", "anthropic/claude-sonnet-4-5#high")), true);
    assert.equal(accepts({ specVersion: 0, cli: "framevise", hosts: {} }), true);
  });

  test("a Claude model is an alias or a full claude- id", () => {
    for (const model of ["sonnet", "opus", "haiku", "inherit", "claude-opus-4-1", "claude-3.5-x"]) {
      assert.equal(accepts(withModels(model, "a/b")), true, model);
    }
    for (const model of [
      "anthropic/claude-sonnet-4-5",
      "gpt-5",
      "Sonnet",
      "claude-",
      "",
      "sonnet ",
    ]) {
      assert.equal(accepts(withModels(model, "a/b")), false, model);
    }
  });

  test("an OpenCode model is provider/model with an optional #variant", () => {
    for (const model of ["sonnet", "a/b#c#d", "/b", ""]) {
      assert.equal(accepts(withModels("opus", model)), false, model);
    }
  });

  test("refuses an unknown host, key or CLI name", () => {
    assert.equal(accepts({ specVersion: 0, cli: "framevise", hosts: { cursor: {} } }), false);
    assert.equal(accepts({ specVersion: 0, cli: "fvx", hosts: {} }), false);
    const extra = withModels("opus", "a/b");
    assert.equal(
      accepts({ ...extra, hosts: { opencode: { permissions: true, stopHook: true } } }),
      false,
    );
  });

  test("a profile without voice or music still passes", () => {
    const profile = withModels("opus", "a/b");
    assert.equal(Object.hasOwn(profile, "voice") || Object.hasOwn(profile, "music"), false);
    assert.equal(accepts(profile), true);
  });

  test("every voice and music provider passes and reaches the parsed profile", () => {
    for (const voice of VoiceProvider.options) {
      assert.equal(accepts({ ...withModels("opus", "a/b"), voice }), true, `voice ${voice}`);
    }
    for (const music of MusicProvider.options) {
      assert.equal(accepts({ ...withModels("opus", "a/b"), music }), true, `music ${music}`);
    }
    const parsed = InstallProfile.parse({
      ...withModels("opus", "a/b"),
      voice: "kokoro",
      music: "none",
    });
    assert.deepEqual([parsed.voice, parsed.music], ["kokoro", "none"]);
  });

  test("user, local and an unknown provider are refused for voice and music", () => {
    for (const provider of ["user", "local", "comfy-cloud", "gemini", "Kokoro", "", null]) {
      for (const choice of [{ voice: provider }, { music: provider }]) {
        assert.equal(
          accepts({ ...withModels("opus", "a/b"), ...choice }),
          false,
          JSON.stringify(choice),
        );
      }
    }
    // Kokoro voices; it is not a music choice.
    assert.equal(accepts({ ...withModels("opus", "a/b"), music: "kokoro" }), false);
  });
});
