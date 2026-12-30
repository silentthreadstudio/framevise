/**
 * The install command, `scripts/pack/install.sh`, from a server of this test into folders of its
 * own: a small signed app stands for Framevise. It never reaches the real Applications.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { execFile, execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sums } from "../pack/release.ts";

const SCRIPT = join(import.meta.dirname, "../pack/install.sh");
const INSIDE = "Contents/Resources/framevise/bin/framevise";
// Only a Mac has what it is made of.
const onMac = test.skipIf(process.platform !== "darwin");

const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-command-")));
const served = join(root, "served");
let home: string;
let apps: string;
let fakes: string;
let zip: string;
/** Ends the download of the app after this many bytes. */
let cutAt: number | undefined;

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const file = join(served, new URL(request.url).pathname);
    if (!existsSync(file)) return new Response("no", { status: 404 });
    const bytes = readFileSync(file);
    const part = cutAt !== undefined && file.endsWith(".zip") ? bytes.subarray(0, cutAt) : bytes;
    return new Response(part);
  },
});

function put(file: string, text: string, mode = 0o644): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
}

/** Puts a release of `version` on the server. */
function serve(version: string): void {
  if (process.platform !== "darwin") return;
  const app = join(root, "make", "Framevise.app");
  rmSync(join(root, "make"), { recursive: true, force: true });
  rmSync(served, { recursive: true, force: true });
  mkdirSync(served);
  const keys = { CFBundleShortVersionString: version, CFBundleExecutable: "Framevise" };
  const plist = Object.entries(keys).map(([k, v]) => `<key>${k}</key><string>${v}</string>`);
  put(
    join(app, "Contents/Info.plist"),
    `<?xml version="1.0"?><plist version="1.0"><dict>${plist.join("")}<key>CFBundleIdentifier</key><string>test.framevise</string></dict></plist>`,
  );
  put(join(app, "Contents/MacOS/Framevise"), "#!/bin/sh\n", 0o755);
  put(join(app, INSIDE), `#!/bin/sh\necho ${version}\n`, 0o755);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "ignore" });
  zip = join(served, `Framevise-${version}-arm64-mac.zip`);
  execFileSync("ditto", ["-ck", "--keepParent", app, zip]);
  writeFileSync(join(served, "SHA256SUMS"), sums(served));
}

interface Run {
  code: number;
  said: string;
}

function install(script = SCRIPT, more: Record<string, string> = {}): Promise<Run> {
  const env = {
    HOME: home,
    PATH: `${fakes}:/usr/bin:/bin:/usr/sbin:/sbin`,
    TMPDIR: join(root, "tmp"),
    FRAMEVISE_RELEASE: `http://127.0.0.1:${server.port}`,
    FRAMEVISE_APPS: apps,
    FRAMEVISE_BIN: join(home, ".local/bin"),
    FRAMEVISE_OPEN: "no",
    ...more,
  };
  return new Promise((resolve) => {
    execFile("/bin/sh", [script], { env, cwd: root }, (error, stdout, stderr) => {
      const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
      resolve({ code, said: stdout + stderr });
    });
  });
}

const link = () => join(home, ".local/bin/framevise");
const version = () => execFileSync(link(), { encoding: "utf8" }).trim();
const left = () => [readdirSync(apps), readdirSync(join(root, "tmp"))];

beforeAll(() => serve("0.1.0"));
beforeEach(() => {
  cutAt = undefined;
  const one = mkdtempSync(join(root, "mac-"));
  [home, apps, fakes] = ["home", "apps", "fakes"].map((name) => join(one, name)) as [
    string,
    string,
    string,
  ];
  for (const dir of [home, apps, fakes]) mkdirSync(dir);
  mkdirSync(join(root, "tmp"), { recursive: true });
});
afterAll(() => {
  server.stop(true);
  rmSync(root, { recursive: true, force: true });
});

onMac(
  "it puts the app and the command in place, and the second time brings the update",
  async () => {
    const first = await install();
    expect(first).toMatchObject({ code: 0 });
    expect(first.said).toContain("Framevise 0.1.0 is installed.");
    expect(first.said).toContain(".local/bin:$PATH");
    expect(readlinkSync(link())).toBe(join(apps, "Framevise.app", INSIDE));
    expect(version()).toBe("0.1.0");

    serve("0.1.1");
    try {
      const second = await install(SCRIPT, {
        PATH: `${join(home, ".local/bin")}:/usr/bin:/bin:/usr/sbin:/sbin`,
      });
      expect(second.said).toContain("Framevise was 0.1.0 and is 0.1.1 now.");
      expect(second.said).not.toContain("does not look there");
      expect(version()).toBe("0.1.1");
      expect(left()).toEqual([["Framevise.app"], []]);
    } finally {
      serve("0.1.0");
    }
  },
);

/** Runs with an app of before in its place, and expects all to be as it was. */
async function changesNothing(run: () => Promise<Run>, says: RegExp): Promise<void> {
  put(join(apps, "Framevise.app/mine"), "before");
  const result = await run();
  expect(result.code).not.toBe(0);
  expect(result.said).toMatch(says);
  expect(left()).toEqual([["Framevise.app"], []]);
  expect(readFileSync(join(apps, "Framevise.app/mine"), "utf8")).toBe("before");
  expect(readdirSync(home)).toEqual([]);
}

onMac("a file with another sum changes nothing", async () => {
  const good = readFileSync(zip);
  writeFileSync(zip, Buffer.concat([good, Buffer.from("x")]));
  await changesNothing(install, /its sum is another one\. Nothing was changed/);
  writeFileSync(zip, good);
});

onMac("a download that ends too early, or is not there, changes nothing", async () => {
  cutAt = 100;
  await changesNothing(install, /its sum is another one/);
  await changesNothing(
    () => install(SCRIPT, { FRAMEVISE_RELEASE: `http://127.0.0.1:${server.port}/none` }),
    /could not be fetched/,
  );
});

onMac("a plain http address elsewhere is refused", () =>
  changesNothing(
    () => install(SCRIPT, { FRAMEVISE_RELEASE: "http://example.invalid" }),
    /could not be fetched/,
  ),
);

onMac("an app whose files were changed after it was signed changes nothing", async () => {
  const [good, list] = [readFileSync(zip), readFileSync(join(served, "SHA256SUMS"))];
  const app = join(root, "make/Framevise.app");
  put(join(app, INSIDE), "#!/bin/sh\necho other\n", 0o755);
  rmSync(zip);
  execFileSync("ditto", ["-ck", "--keepParent", app, zip]);
  rmSync(join(served, "SHA256SUMS"));
  writeFileSync(join(served, "SHA256SUMS"), sums(served));
  await changesNothing(install, /is not whole/);
  writeFileSync(zip, good);
  writeFileSync(join(served, "SHA256SUMS"), list);
});

const fake = (name: string, body: string) => put(join(fakes, name), `#!/bin/sh\n${body}\n`, 0o755);

onMac("a Mac it cannot run on, an open app and sudo are told, and nothing changes", async () => {
  fake("sysctl", "exit 1");
  await changesNothing(install, /needs a Mac with an Apple chip/);
  rmSync(join(fakes, "sysctl"));
  fake("sw_vers", "echo 12.7.6");
  await changesNothing(install, /needs macOS 13 or later, and this Mac has 12\.7\.6/);
  rmSync(join(fakes, "sw_vers"));
  fake("ps", `echo "${apps}/Framevise.app/Contents/MacOS/Framevise"`);
  await changesNothing(install, /Framevise is open\. Quit it/);
  rmSync(join(fakes, "ps"));
  fake("id", "echo 0");
  await changesNothing(install, /without sudo/);
});

onMac("when the new app cannot be put in place, the old one goes back", () => {
  // The second move is the one of the new app; the third puts the old one back.
  const count = join(fakes, "count");
  fake(
    "mv",
    `echo x >> "${count}"; [ "$(wc -l < "${count}")" -eq 2 ] && exit 1; exec /bin/mv "$@"`,
  );
  return changesNothing(install, /could not be put into/);
});

onMac("a script that arrived in part does nothing", async () => {
  const part = join(root, "part.sh");
  const whole = readFileSync(SCRIPT, "utf8");
  writeFileSync(part, whole.slice(0, whole.lastIndexOf("\nmain")));
  expect(await install(part)).toEqual({ code: 0, said: "" });
  expect(left()).toEqual([[], []]);
});

onMac("at the end it opens the app it put in place", async () => {
  fake("open", `echo "opened $1"`);
  const run = await install(SCRIPT, { FRAMEVISE_OPEN: "" });
  expect(run.said).toContain(`opened ${apps}/Framevise.app`);
});

onMac("another program of that name stays, and is named", async () => {
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  put(join(home, "own"), "his own");
  symlinkSync(join(home, "own"), link());
  const run = await install();
  expect(run.code).toBe(0);
  expect(run.said).toContain("is another program, and was left alone");
  expect(lstatSync(link()).isSymbolicLink()).toBe(true);
  expect(readFileSync(link(), "utf8")).toBe("his own");
});
