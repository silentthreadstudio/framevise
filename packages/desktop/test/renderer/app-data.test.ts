/** The app's own data folder, on real folders that hold the engine's files and the app's. */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeOwnData } from "../../src/main/app-data.ts";

const root = mkdtempSync(join(tmpdir(), "fv-data-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const ENGINE = ["journal.sqlite", "films.json", "page.token", "engine.lock", "secrets.env"];
let made = 0;

/** An Application Support where the engine's folder is also the app's old one. */
function support() {
  const appData = join(root, String(++made));
  const old = join(appData, "Framevise");
  mkdirSync(join(old, "Local Storage/leveldb"), { recursive: true });
  mkdirSync(join(old, "Cache"));
  for (const name of [...ENGINE, "Cache/entry", "Preferences"])
    writeFileSync(join(old, name), name);
  writeFileSync(join(old, "Local Storage/leveldb/000003.log"), "an unsent note");
  return { appData, old, own: join(appData, "Framevise App") };
}

/** Every path under `dir` with what it holds. */
function tree(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .sort()
    .map((path) => {
      const full = join(dir, path);
      return lstatSync(full).isFile() ? `${path}=${readFileSync(full, "utf8")}` : path;
    });
}

/** Runs the move and answers the folder the app then uses. */
function move(appData: string, { switched = false, userData = join(appData, "Framevise") } = {}) {
  let used = userData;
  takeOwnData({
    getName: () => "Framevise",
    getPath: (name: string) => (name === "appData" ? appData : used),
    setPath: (_: string, path: string) => {
      used = path;
    },
    commandLine: { hasSwitch: () => switched } as never,
  });
  return used;
}

describe("the app's data folder", () => {
  test("takes Local Storage by name and leaves the engine's folder as it was", () => {
    const { appData, old, own } = support();
    const before = tree(old);
    expect(move(appData)).toBe(own);
    expect(tree(old)).toEqual(before);
    expect(tree(own)).toEqual([
      "Local Storage",
      "Local Storage/leveldb",
      "Local Storage/leveldb/000003.log=an unsent note",
    ]);
  });

  test("never replaces the store the new folder already has", () => {
    const { appData, old, own } = support();
    move(appData);
    writeFileSync(join(old, "Local Storage/leveldb/000003.log"), "written by an older app");
    expect(move(appData)).toBe(own);
    expect(readFileSync(join(own, "Local Storage/leveldb/000003.log"), "utf8")).toBe(
      "an unsent note",
    );
  });

  test("makes the folder where there is nothing to take", () => {
    const appData = join(root, "fresh");
    mkdirSync(appData);
    expect(move(appData)).toBe(join(appData, "Framevise App"));
    expect(readdirSync(appData)).toEqual(["Framevise App"]);
  });

  test("leaves a folder that was asked for", () => {
    const { appData } = support();
    const asked = join(root, "asked");
    expect(move(appData, { userData: asked })).toBe(asked);
    expect(move(appData, { switched: true })).toBe(join(appData, "Framevise"));
    expect(readdirSync(appData)).toEqual(["Framevise"]);
  });

  test.skipIf(process.getuid?.() === 0)("trusts no copy that was cut off", () => {
    const { appData, old, own } = support();
    const second = join(old, "Local Storage/leveldb/CURRENT");
    writeFileSync(second, "x");
    chmodSync(second, 0o000);
    expect(move(appData)).toBe(old);
    expect(readdirSync(own)).toEqual([]);
    // What an app killed in the middle of a copy left.
    mkdirSync(join(own, `Local Storage.partial-${spawnSync("true").pid}`));
    chmodSync(second, 0o600);
    expect(move(appData)).toBe(own);
    expect(readFileSync(join(own, "Local Storage/leveldb/CURRENT"), "utf8")).toBe("x");
    expect(readdirSync(own)).toEqual(["Local Storage"]);
  });

  test("removes no other name, no copy still being written and nothing in the old folder", () => {
    const { appData, old, own } = support();
    const gone = spawnSync("true").pid;
    const kept = [`Local Storage.partial-${process.ppid}`, "Local Storage.partial-x", "notes"];
    for (const name of kept) mkdirSync(join(own, name), { recursive: true });
    mkdirSync(join(old, `Local Storage.partial-${gone}`));
    expect(move(appData)).toBe(own);
    expect(readdirSync(own).sort()).toEqual(["Local Storage", ...kept].sort());
    expect(readdirSync(old)).toContain(`Local Storage.partial-${gone}`);
  });

  test.skipIf(process.getuid?.() === 0)(
    "stays where it was when its folder cannot be written",
    () => {
      for (const taken of [false, true]) {
        const { appData, old, own } = support();
        if (taken) move(appData);
        else mkdirSync(own);
        chmodSync(own, 0o500);
        try {
          expect(move(appData)).toBe(old);
        } finally {
          chmodSync(own, 0o700);
        }
      }
    },
  );

  test("follows no link standing where its folder or store goes", () => {
    for (const at of ["", "Local Storage"]) {
      const { appData, old, own } = support();
      const elsewhere = join(appData, "elsewhere");
      mkdirSync(elsewhere);
      if (at) mkdirSync(own);
      symlinkSync(elsewhere, join(own, at));
      expect(move(appData)).toBe(old);
      expect(readdirSync(elsewhere)).toEqual([]);
    }
  });

  test("copies no link found inside the store", () => {
    const { appData, old, own } = support();
    symlinkSync(join(old, "secrets.env"), join(old, "Local Storage/leveldb/link"));
    move(appData);
    expect(readdirSync(join(own, "Local Storage/leveldb"))).toEqual(["000003.log"]);
  });

  test("stays beside an app of the old kind that is open, and moves once it is gone", () => {
    const { appData, old, own } = support();
    const lock = join(old, "SingletonLock");
    symlinkSync(`this-mac-${process.ppid}`, lock);
    expect(move(appData)).toBe(old);
    expect(readdirSync(appData)).toEqual(["Framevise"]);
    rmSync(lock);
    symlinkSync(`this-mac-${spawnSync("true").pid}`, lock);
    expect(move(appData)).toBe(own);
  });
});
