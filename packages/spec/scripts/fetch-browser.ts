/**
 * Fetches the browser that framevise draws with, for the tests of a machine that has none (CI): the
 * file and checksum that `framevise tools` installs, put where every engine home finds it.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { TOOLS } from "../src/index.ts";

const file = TOOLS.find(({ id }) => id === "browser")?.darwin?.fetch?.files[0];
if (!file) throw new Error("the list of tools names no browser");
const to = join(homedir(), ".cache/hyperframes/chrome/chrome-headless-shell", `mac_arm-${file.to}`);
if (!existsSync(to)) {
  const answer = await fetch(file.url);
  if (!answer.ok) throw new Error(`${file.url}: ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  const sum = `sha256-${createHash("sha256").update(bytes).digest("hex")}`;
  if (sum !== file.sum) throw new Error(`${file.url} is not the file it should be: ${sum}`);
  const zip = join(mkdtempSync(join(tmpdir(), "fv-browser-")), "browser.zip");
  writeFileSync(zip, bytes);
  mkdirSync(to, { recursive: true });
  execFileSync("ditto", ["-x", "-k", zip, to]);
}
console.log(to);
