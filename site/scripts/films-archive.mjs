/**
 * The films travel to a build as one archive on a GitHub release of this repository: too heavy for
 * git, and nothing to pay for. The release is marked as no version of framevise.
 *
 *   node scripts/films-archive.mjs fetch   before a build on Vercel: brings them into films/
 *   node scripts/films-archive.mjs pack    on the owner's computer: writes the archive of the films
 *                                          that were checked, and prints what to put in ARCHIVE
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { wanted } from "../src/data/wanted.ts";

/** The archive a build uses. A new one gets a new name, so an old build stays as it was. */
const ARCHIVE = {
  release: "site-films-1",
  sha256: "b2c1ce6748f66e68c4c13cd5b16a54eca6a0cb7f4fd5cd414a9caf8f0011f0e0",
};

const FOLDER = fileURLToPath(new URL("../films/", import.meta.url));
const NAME = "films.tar";
const sum = (/** @type {Buffer} */ data) => createHash("sha256").update(data).digest("hex");

/** @param {string[]} args */
function tar(...args) {
  const { status, stderr } = spawnSync("tar", args, { encoding: "utf8" });
  if (status !== 0) throw new Error(`tar: ${stderr}`);
}

async function fetchFilms() {
  const missing = wanted(false).filter((name) => !existsSync(join(FOLDER, name)));
  if (missing.length === 0) return console.log("films: every checked film is there");
  if (!ARCHIVE.sha256) throw new Error("films: some are checked, and no archive of them is named");
  const url = `https://github.com/silentthreadstudio/framevise/releases/download/${ARCHIVE.release}/${NAME}`;
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`films: ${url} answered ${answer.status}`);
  const data = Buffer.from(await answer.arrayBuffer());
  if (sum(data) !== ARCHIVE.sha256) throw new Error(`films: ${url} is not the archive we made`);
  const file = join(tmpdir(), NAME);
  writeFileSync(file, data);
  mkdirSync(FOLDER, { recursive: true });
  tar("-xf", file, "-C", FOLDER);
  rmSync(file);
  console.log(`films: ${(data.length / 1e6).toFixed(0)} MB from ${ARCHIVE.release}`);
}

/** @param {string} out */
function packFilms(out) {
  const files = wanted(false);
  const missing = files.filter((name) => !existsSync(join(FOLDER, name)));
  if (files.length === 0)
    throw new Error("films: none is checked yet (showcase/<film>/credits.md)");
  if (missing.length > 0) throw new Error(`films: missing ${missing.join(", ")}`);
  // Only the checked ones: the release is public.
  tar("-cf", out, "-C", FOLDER, ...files);
  console.log(`${files.length} files in ${out}\nsha256: ${sum(readFileSync(out))}`);
}

if (process.argv[2] === "fetch") await fetchFilms();
else if (process.argv[2] === "pack") packFilms(process.argv[3] ?? NAME);
else throw new Error("say fetch or pack");
