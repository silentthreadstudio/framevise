/**
 * Private fixture films in a throwaway home, changed step by step by a stand-in owner.
 * Usage: bun films.ts <step> <root>
 */
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { connect, writeRegistry } from "@framevise/engine/client";
import { png } from "./png.ts";

const [step = "", root = ""] = process.argv.slice(2);
const home = join(root, "home");
const dir = (film: string) => join(root, "films", film);
const put = (film: string, path: string, data: string | Uint8Array) =>
  writeFileSync(join(dir(film), path), data);
const stage = (id: string, expects: string[]) => ({
  id,
  agent: "a",
  skill: "s",
  refs: [],
  expects,
  allowedJobs: ["hyperframes"],
  gate: id,
});
const definition = {
  mode: "film" as const,
  stages: [
    stage("research", ["research/"]),
    stage("concept", ["concepts.md"]),
    stage("look", ["stylesheet.md"]),
    stage("styleframes", ["styleframes/plan.json", "styleframes/quay/"]),
  ],
};
const FILMS = ["concept-film", "bin-film", "still-film", "cut-film", "hum-film"];

if (step === "make") {
  const fixture = "../../../../../spec/test/fixtures/valid/beat-film/film.json";
  const film = JSON.parse(readFileSync(join(import.meta.dirname, fixture), "utf8"));
  for (const id of FILMS) {
    mkdirSync(join(dir(id), "research"), { recursive: true });
    mkdirSync(join(dir(id), "styleframes/quay"), { recursive: true });
    writeFileSync(join(dir(id), "film.json"), JSON.stringify({ ...film, id }));
    put(id, "research/subject.md", "A tide clock.\n");
    put(id, "concepts.md", "# Concepts\n");
    put(id, "stylesheet.md", "# Look\n");
  }
  writeRegistry(
    FILMS.map((id) => ({ dir: dir(id), definition })),
    home,
  );
  process.exit(0);
}

const engine = await connect({ home });
async function open(film: string, id: string, lines?: string[]) {
  const options = lines?.map((line, i) => ({ id: i ? "ledger" : "paper", line }));
  const sub = await engine.submit({ film: dir(film), step: id, ...(options ? { options } : {}) });
  if (!sub.ok) throw new Error(JSON.stringify(sub));
  return engine.gateOpen({ film: dir(film), stage: id });
}
const decide = (gate_id: string, verdict: "approve" | "changes") =>
  engine.gateDecide({ gate_id, verdict, note: "stand-in" });

if (step === "gates") {
  await open("concept-film", "research");
  await decide("concept-film.research", "approve");
  await open("concept-film", "concept", ["Cut paper layers", "The tide table"]);

  put("bin-film", "research/levels.bin", new Uint8Array(2048));
  await open("bin-film", "research");

  for (const id of ["research", "concept", "look"]) {
    await open("still-film", id);
    await decide(`still-film.${id}`, "approve");
  }
  const moment = { id: "quay", beat: "b1-open", t: 0.5, why: "The quay before anyone arrives." };
  put("still-film", "styleframes/plan.json", JSON.stringify({ moments: [moment] }));
  put("still-film", "styleframes/quay/16x9.png", png(320, 180, [20, 60, 90]));
  put("still-film", "styleframes/quay/9x16.png", png(180, 320, [90, 60, 20]));
  await open("still-film", "styleframes");

  // A whole video, and one with its first third.
  const video = join(dir("cut-film"), "research/quay.mp4");
  const source = ["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=4"];
  const codec = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...source, ...codec, video]);
  await open("cut-film", "research");

  // Sound that states no length, so it plays and cannot be checked: 40 silent MPEG frames.
  const frame = new Uint8Array(417);
  frame.set([0xff, 0xfb, 0x90, 0x64]);
  put("hum-film", "research/hum.mp3", Buffer.concat(Array(40).fill(frame)));
  await open("hum-film", "research");
}

// Connecting starts an engine where none runs.
if (step === "start") process.exit(0);

// Round two of the concept: other work under the same ids.
if (step === "concept-again") {
  await decide("concept-film.concept", "changes");
  put("concept-film", "concepts.md", "# Concepts, round two\n");
  await open("concept-film", "concept", ["Photoreal CGI ocean", "The tide table"]);
}
if (step === "bin-again") {
  await decide("bin-film.research", "changes");
  put("bin-film", "research/levels.bin", new Uint8Array(4096));
  await open("bin-film", "research");
}
const still = join(dir("still-film"), "styleframes/quay/16x9.png");
if (step === "cut-still") {
  writeFileSync(join(root, "still.whole"), readFileSync(still));
  truncateSync(still, Math.floor(statSync(still).size * 0.3));
}
if (step === "whole-still") renameSync(join(root, "still.whole"), still);
if (step === "cut-video") {
  const video = join(dir("cut-film"), "research/quay.mp4");
  truncateSync(video, Math.floor(statSync(video).size / 3));
}
process.exit(0);
