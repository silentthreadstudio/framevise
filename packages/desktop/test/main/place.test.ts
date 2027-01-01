/**
 * The change of the two apps, with the real helper and small apps of their own: the new one opens, or
 * the old one is back. And what the next start makes of an update that was cut off. It needs a Mac.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STAGE } from "../../src/main/updates/bring.ts";
import { keep, readKept } from "../../src/main/updates/kept.ts";
import { arrive } from "../../src/main/updates/place.ts";

const SWIFT = join(import.meta.dirname, "../../src/main/updates/swap.swift");
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-place-")));
const swap = join(root, "framevise-swap");
const onMac = process.platform === "darwin";
const apps: string[] = [];

beforeAll(() => {
  if (onMac) execFileSync("xcrun", ["swiftc", "-o", swap, SWIFT]);
}, 120_000);
afterAll(() => {
  for (const app of apps) spawn(LSREGISTER, ["-u", app], { stdio: "ignore" });
  rmSync(root, { recursive: true, force: true });
});

let count = 0;
/**
 * An old and a new app. Each writes into `said` that it opened; the new one then does `fresh`, in which
 * `$FRAMEVISE_STAGE` is the stage.
 */
function mac(fresh: string) {
  const dir = join(root, String(++count));
  const folder = join(dir, "Applications");
  const app = join(folder, "Framevise.app");
  const stage = join(folder, `${STAGE}x${count}`);
  const said = join(dir, "said");
  const make = (at: string, version: string, body: string) => {
    mkdirSync(join(at, "Contents/MacOS"), { recursive: true });
    const main = `#!/bin/sh\necho ${version} "$@" >> "${said}"\n${body}\n`;
    writeFileSync(join(at, "Contents/MacOS/Framevise"), main, { mode: 0o755 });
    const id = `<key>CFBundleIdentifier</key><string>test.framevise.place${count}</string>`;
    const rest = `<key>CFBundleExecutable</key><string>Framevise</string><key>CFBundlePackageType</key>
      <string>APPL</string><key>CFBundleVersion</key><string>${version}</string>
      <key>LSUIElement</key><true/>`;
    writeFileSync(
      join(at, "Contents/Info.plist"),
      `<?xml version="1.0"?><plist version="1.0"><dict>${id}${rest}</dict></plist>`,
    );
  };
  make(app, "0.1.0", "");
  make(join(stage, "Framevise.app"), "0.2.0", fresh);
  apps.push(app);
  const has = () => /0\.\d\.0/.exec(readFileSync(join(app, "Contents/Info.plist"), "utf8"))?.[0];
  /** Runs the helper under a process that ends at once, as the app does, and waits for its end. */
  const change = async () => {
    const env = { ...process.env, FRAMEVISE_STAGE: stage };
    const words = '"$0" "$1" "$2" --with=this & sleep 0.3';
    execFileSync("/bin/sh", ["-c", words, swap, app, stage], { env, stdio: "ignore" });
    for (let i = 0; i < 400; i++) {
      await new Promise((next) => setTimeout(next, 50));
      const all = execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8" });
      if (!all.includes(`${swap} ${app}`)) return;
    }
  };
  const lines = () => (existsSync(said) ? readFileSync(said, "utf8").trim().split("\n") : []);
  return { folder, app, stage, kept: join(dir, "updates.json"), has, change, lines };
}

describe("the change", () => {
  test.skipIf(!onMac)("puts the new app in the place of the old one, and opens it", async () => {
    const { change, has, lines, folder } = mac('touch "$FRAMEVISE_STAGE/opened"; sleep 1');
    await change();
    expect(has()).toBe("0.2.0");
    expect(lines()).toEqual(["0.2.0 --with=this"]);
    expect(readdirSync(folder)).toEqual(["Framevise.app"]);
  });

  test.skipIf(!onMac)(
    "has the old one back, and open, where the new one ends before it opened",
    async () => {
      const { change, has, lines, stage } = mac("exit 1");
      await change();
      expect(has()).toBe("0.1.0");
      expect(lines()).toEqual(["0.2.0 --with=this", "0.1.0 --with=this"]);
      expect(readFileSync(join(stage, "failed"), "utf8")).toBe("opened");
    },
    30_000,
  );

  test.skipIf(!onMac)("opens the old one where they cannot change places", async () => {
    const { change, has, lines, stage } = mac("");
    rmSync(join(stage, "Framevise.app"), { recursive: true });
    await change();
    expect(has()).toBe("0.1.0");
    expect(lines()).toEqual(["0.1.0 --with=this"]);
    expect(readFileSync(join(stage, "failed"), "utf8")).toBe("place");
  });
});

describe("the next start", () => {
  const start = (version: string, { app, kept }: ReturnType<typeof mac>, working = false) =>
    arrive({ version, bundle: app, kept, working: () => working });
  const begun = () => {
    const one = mac("");
    keep(one.kept, { asked: 7, placing: { stage: one.stage, from: "0.1.0", to: "0.2.0" } });
    return one;
  };

  test("of the new app tells the helper once its page is there, and forgets the update", () => {
    const one = begun();
    const arrival = start("0.2.0", one, true);
    expect(existsSync(join(one.stage, "opened"))).toBe(false);
    if (arrival.is !== "new") throw new Error(arrival.is);
    arrival.opened();
    expect(existsSync(join(one.stage, "opened"))).toBe(true);
    expect(readKept(one.kept)).toEqual({ asked: 7, owes: true });
  });

  test("of the new app takes the old one away where the power was lost before the helper did", () => {
    const one = begun();
    const arrival = start("0.2.0", one);
    if (arrival.is !== "new") throw new Error(arrival.is);
    expect(existsSync(one.stage)).toBe(true);
    arrival.opened();
    expect(readdirSync(one.folder)).toEqual(["Framevise.app"]);
  });

  test("of the old app says why it is still the old one", () => {
    for (const [how, says] of [
      ["opened", "framevise 0.2 did not open on this Mac, so 0.1 is back."],
      ["place", "Your Mac did not let Framevise put 0.2 in its place."],
      [undefined, "The update was cut off. Try again."],
    ] as const) {
      const one = begun();
      if (how) writeFileSync(join(one.stage, "failed"), how);
      const arrival = start("0.1.0", one);
      expect(arrival.is === "old" && arrival.why).toStartWith(says);
      expect(readdirSync(one.folder)).toEqual(["Framevise.app"]);
      expect(start("0.1.0", one)).toEqual({ is: "usual" });
    }
  });

  test("of the old app, opened by hand while the helper is at work, gives way", () => {
    const one = begun();
    expect(start("0.1.0", one, true)).toEqual({ is: "early" });
    expect(existsSync(one.stage)).toBe(true);
  });

  test("takes away what a cut off download left, and nothing else", () => {
    const one = mac("");
    mkdirSync(join(one.folder, "Other.app"));
    symlinkSync(one.app, join(one.folder, "link"));
    expect(start("0.1.0", one)).toEqual({ is: "usual" });
    expect(readdirSync(one.folder).sort()).toEqual(["Framevise.app", "Other.app", "link"]);
  });
});
