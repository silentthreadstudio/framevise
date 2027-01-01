/**
 * Stands in for the HyperFrames CLI that stops drawing, or draws slowly:
 * `<dir> <how> render|snapshot ... --output <dir>`. It paints its pictures first, then says it is up
 * (`<dir>/up`, see `holdLooks`), and only then does `how`:
 *
 * - `stuck` / `once`: every time / the first time, in the chunk at film frame 4 (or in a snapshot),
 *   draws two pictures (one), then nothing, and sleeps, a sleeping "browser" in a group of its own
 *   beside it;
 * - `spin`: the same, but keeping a processor busy;
 * - `gone`: every time, draws two pictures (one the second time), lets three looks see them,
 *   removes them as a CLI that gives up does, and sleeps;
 * - `busy`: draws two pictures, lets three looks see them, removes them and ends as the CLI does
 *   for a page whose script never returns;
 * - `hint`: ends with the error and the hint in `<dir>/envelope`;
 * - `slow`: draws a picture after every four looks: more looks in all than the tests' limit holds.
 *
 * Captured frames go where the CLI puts them: in a folder below its temporary folder. Each pid it
 * starts is noted in `<dir>/pids`. It ends by itself should a test fail to stop it.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const [dir = "", how = "", command = "", ...args] = process.argv.slice(2);
const flag = (name: string) => args[args.indexOf(name) + 1] ?? "";
const out = flag("--output");
const fps = Number(flag("--fps"));
const snapshot = command === "snapshot";
const start = snapshot ? 0 : Math.round(Number(flag("--start")) * fps);
const count = snapshot
  ? flag("--at").split(",").length
  : Math.round(Number(flag("--end")) * fps) - start;
const name = (k: number) => `frame_${String(k).padStart(6, "0")}.png`;

const note = (pid: number | undefined) => appendFileSync(join(dir, "pids"), `${pid}\n`);
note(process.pid);

const painted = mkdtempSync(join(dir, "painted-"));
const ffmpeg = spawnSync("ffmpeg", [
  ...["-v", "error", "-f", "lavfi", "-i", "testsrc2=r=30:s=16x16"],
  ...["-frames:v", String(count), "-start_number", "1", join(painted, "frame_%06d.png")],
]);
if (ffmpeg.status !== 0) throw new Error(`stuck-hyperframes: ${ffmpeg.stderr}`);

const up = () => writeFileSync(join(dir, "up"), `${process.pid}\n`);
const captured = join(process.env.TMPDIR ?? "", "hf-render-stand-in", "captured-frames");
mkdirSync(captured, { recursive: true });
mkdirSync(out, { recursive: true });
const picture = (k: number, into: string) =>
  copyFileSync(join(painted, name(k)), join(into, name(k)));

// Beside where it draws, which is the same for both tries of a chunk or a snapshot.
const again = join(out, "..", "again");
const first = !existsSync(again);
/** Lets `n` looks learn (see `holdLooks`), and waits until they have. */
const allow = join(dir, "allow");
const looked = async (n: number) => {
  writeFileSync(allow, String(n));
  while (readFileSync(allow, "utf8").trim() !== "0") await new Promise((r) => setTimeout(r, 20));
};
rmSync(allow, { force: true });

if (how === "hint") {
  process.stdout.write(readFileSync(join(dir, "envelope"), "utf8"));
  process.exit(1);
}
if ((how === "gone" || how === "busy") && start === 4) {
  writeFileSync(again, "");
  picture(1, captured);
  if (first || how === "busy") picture(2, captured);
  writeFileSync(allow, "0");
  up();
  await looked(3);
  rmSync(captured, { recursive: true });
  if (how === "busy") {
    const hint =
      "[Render] The composition's script kept the page busy for 45000ms (while preparing the frame).";
    const error = { code: "runtime_error", message: "Render failed", hint };
    process.stdout.write(`${JSON.stringify({ ok: false, error })}\n`);
    process.exit(1);
  }
  rmSync(allow);
  await new Promise((done) => setTimeout(done, 120_000));
  process.exit(1);
}

const stops = (snapshot || start === 4) && (how === "stuck" || how === "spin" || first);
if ((how === "stuck" || how === "spin" || how === "once") && stops) {
  writeFileSync(again, "");
  const browser = spawn("sleep", ["120"], { detached: true, stdio: "ignore" });
  note(browser.pid);
  // Asked to stop, as a cancel does, the CLI closes its browser.
  process.on("SIGTERM", () => {
    browser.kill("SIGKILL");
    process.exit(143);
  });
  if (snapshot) picture(1, out);
  else {
    picture(1, captured);
    picture(2, captured);
    // Half a picture, under a name the chunk does not have: the next try must not find it.
    writeFileSync(join(out, name(99)), "half");
  }
  up();
  if (how === "spin") {
    const until = Date.now() + 120_000;
    while (Date.now() < until);
  } else await new Promise((done) => setTimeout(done, 120_000));
  process.exit(1);
}

if (how === "slow") writeFileSync(allow, "0");
up();
if (how === "slow") {
  for (let k = 1; k <= count; k++) {
    await looked(4);
    picture(k, snapshot ? out : captured);
  }
}
for (let k = 1; k <= count; k++) picture(k, out);
if (snapshot) {
  const frames = Array.from({ length: count }, (_, i) => ({
    path: join(out, name(i + 1)),
    elements: [],
  }));
  writeFileSync(flag("--elements"), JSON.stringify({ frames }));
}
