/**
 * A new version on its way to the app's side: small apps of their own, signed as ours is, from a server
 * in this process. Whatever is wrong with one, the app that runs is not touched. It needs a Mac.
 */
import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Bring, bring, replaceable, Trouble, unstage } from "../../src/main/updates/bring.ts";
import { GITHUB, zipOf } from "../../src/main/updates/release.ts";

const root = mkdtempSync(join(tmpdir(), "fv-bring-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const onMac = process.platform === "darwin";

interface Made {
  version?: string;
  id?: string;
  /** What its program and its main part do. */
  program?: string;
  main?: string;
  oldest?: string;
}

/** An app at `app`, signed ad hoc. */
function make(app: string, made: Made = {}) {
  const { version = "0.2.0", id = "test.framevise", oldest = "13.0" } = made;
  const { program = `echo '{"version":"${version}"}'`, main = "printf runs" } = made;
  const script = (path: string, body: string) => {
    mkdirSync(join(app, path, ".."), { recursive: true });
    writeFileSync(join(app, path), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  };
  script("Contents/MacOS/Framevise", main);
  script("Contents/Resources/framevise/bin/framevise", program);
  const values = {
    ...{ CFBundleIdentifier: id, CFBundleExecutable: "Framevise", CFBundlePackageType: "APPL" },
    ...{ CFBundleShortVersionString: version, LSMinimumSystemVersion: oldest },
  };
  const keys = Object.entries(values).map(([k, v]) => `<key>${k}</key><string>${v}</string>`);
  const plist = `<?xml version="1.0"?><plist version="1.0"><dict>${keys.join("")}</dict></plist>`;
  writeFileSync(join(app, "Contents/Info.plist"), plist);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "ignore" });
}

let count = 0;
/** The app that runs, and a release of `made` served beside it. */
function mac(made: Made = {}, more: { sums?: string; zip?(whole: Buffer): Buffer } = {}) {
  const dir = join(root, String(++count));
  const apps = join(dir, "Applications");
  const bundle = join(apps, "Framevise.app");
  make(bundle, { version: "0.1.0" });
  const fresh = join(dir, "built/Framevise.app");
  make(fresh, made);
  const zip = join(dir, "app.zip");
  execFileSync("ditto", ["-ck", "--sequesterRsrc", "--keepParent", fresh, zip]);
  const whole = readFileSync(zip);
  const sum = createHash("sha256").update(whole).digest("hex");
  const sums = more.sums ?? `${"0".repeat(64)}  install.sh\n${sum}  ${zipOf("0.2.0")}\n`;
  const sent = more.zip?.(whole) ?? whole;
  const told: string[] = [];
  const stop = new AbortController();
  let stage: string | undefined;
  const options: Bring = {
    ...{
      version: "0.2.0",
      from: "0.1.0",
      system: "15.5",
      bundle,
      source: GITHUB,
      signal: stop.signal,
    },
    fetch: async (url) =>
      url.endsWith("SHA256SUMS")
        ? new Response(sums)
        : new Response(new Uint8Array(sent), {
            headers: { "content-length": String(whole.length) },
          }),
    staged: (at) => {
      stage = at;
    },
    tell: (how) => void told.push(how.stage),
  };
  const before = execFileSync("codesign", ["-dv", bundle], { stdio: "pipe" });
  const same = () =>
    execFileSync("codesign", ["-dv", bundle], { stdio: "pipe" }).equals(before) &&
    readFileSync(join(bundle, "Contents/Info.plist"), "utf8").includes("0.1.0");
  return { options, apps, bundle, told, stop, same, stage: () => stage };
}

const why = (options: Bring) =>
  bring(options).then(
    () => "came",
    (error: unknown) => (error instanceof Trouble ? error.message : `not said: ${error}`),
  );

test.skipIf(!onMac)("a whole one lies beside the app, which is as it was", async () => {
  const { options, apps, told, same, stage } = mac();
  const { app, stage: at } = await bring(options);
  expect(at).toBe(stage() ?? "");
  expect(readFileSync(join(app, "Contents/Info.plist"), "utf8")).toContain("0.2.0");
  expect(readdirSync(at)).toEqual(["Framevise.app"]);
  expect([told[0], told.at(-1)]).toEqual(["fetching", "checking"]);
  expect(same()).toBe(true);
  unstage(at);
  expect(readdirSync(apps)).toEqual(["Framevise.app"]);
});

test.skipIf(!onMac)("one that is not the release's, or not whole, does not pass", async () => {
  const sums = `${"1".repeat(64)}  ${zipOf("0.2.0")}\n`;
  const other = "What arrived is not the file of the release";
  const cases: [string, ReturnType<typeof mac>][] = [
    [other, mac({}, { sums })],
    [other, mac({}, { sums: sums + sums })],
    [other, mac({}, { sums: "<html>Not found</html>" })],
    [other, mac({}, { zip: (whole) => Buffer.from(whole).fill(7, 40, 60) })],
    ["The download broke off", mac({}, { zip: (whole) => whole.subarray(0, 900) })],
    [other, mac({ id: "test.another" })],
    [other, mac({ version: "0.3.0" })],
    ["does not start on this Mac", mac({ program: "exit 1" })],
    ["does not start on this Mac", mac({ program: `echo '{"version":"0.1.0"}'` })],
    ["does not start on this Mac", mac({ main: "exit 1" })],
    ["needs macOS 15.10 or later", mac({ oldest: "15.10" })],
  ];
  for (const [says, { options, same }] of cases) {
    expect(await why(options)).toContain(says);
    expect(same()).toBe(true);
  }
});

test.skipIf(!onMac)("one that was changed after it was signed does not pass", async () => {
  const { options, bundle } = mac();
  // The sum is right: the release itself holds a changed app.
  const dir = join(root, "changed");
  const app = join(dir, "Framevise.app");
  make(app);
  writeFileSync(join(app, "Contents/Resources/framevise/bin/framevise"), "#!/bin/sh\necho 1\n");
  execFileSync("ditto", ["-ck", "--keepParent", app, join(dir, "app.zip")]);
  const zip = readFileSync(join(dir, "app.zip"));
  const sum = createHash("sha256").update(zip).digest("hex");
  options.fetch = async (url) =>
    new Response(url.endsWith("SHA256SUMS") ? `${sum}  ${zipOf("0.2.0")}\n` : new Uint8Array(zip));
  expect(await why(options)).toContain("is not whole");
  expect(readFileSync(join(bundle, "Contents/Info.plist"), "utf8")).toContain("0.1.0");
});

test.skipIf(!onMac)("one that goes silent is given up, and one he stops is stopped", async () => {
  const silent = mac();
  const never = (_url: string, { signal }: { signal: AbortSignal }) =>
    new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal)));
  silent.options.fetch = (url, init) =>
    url.endsWith("SHA256SUMS")
      ? Promise.resolve(new Response(`${"1".repeat(64)}  ${zipOf("0.2.0")}\n`))
      : never(url, init);
  expect(await why({ ...silent.options, silentMs: 50 })).toContain("The download broke off");

  const stopped = mac();
  stopped.stop.abort();
  expect(await why(stopped.options)).toStartWith("not said");
  expect(stopped.same()).toBe(true);
});

test("a folder or an app that is somebody else's is not replaced", () => {
  const no = (path: string) => (at: unknown) => {
    if (at === path) throw new Error("EACCES");
  };
  expect(replaceable("/Applications/Framevise.app", () => {})).toBe(true);
  expect(replaceable("/Applications/Framevise.app", no("/Applications") as never)).toBe(false);
  expect(
    replaceable("/Applications/Framevise.app", no("/Applications/Framevise.app") as never),
  ).toBe(false);
});
