/**
 * Films with one good video and one that cannot be decoded: in the other format, the other take and
 * the other beat. Usage: bun broken.ts <step> <root>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { connect, writeRegistry } from "@framevise/engine/client";
import { beatFilm, recordMade, writeBeats } from "./made.ts";
import { video } from "./video.ts";

const [step = "", root = ""] = process.argv.slice(2);
const home = join(root, "home");
const dir = (film: string) => join(root, "films", film);
const at = (film: string, path: string) => {
  const full = join(dir(film), path);
  mkdirSync(dirname(full), { recursive: true });
  return full;
};

const FILMS = { "one-format": "film", "one-take": "animatic", "one-beat": "beat" } as const;
const EXPECTS = { beat: ["beats/"], animatic: ["film/animatic/"], film: ["film/renders/"] };

if (step === "make") {
  const film = beatFilm("one-format");
  const wide = { "16x9": film.formats["16x9"] };
  writeFileSync(at("one-format", "film.json"), JSON.stringify(film));
  for (const id of ["one-take", "one-beat"]) {
    writeFileSync(at(id, "film.json"), JSON.stringify({ ...film, id, formats: wide }));
  }
  writeBeats(dir("one-take"), ["16x9"]);
  const good = (path: string) => video(path, { w: 640, h: 360, frames: 90 });
  const bad = (path: string) => writeFileSync(path, Buffer.alloc(200_000, 7));
  good(at("one-format", "film/renders/one-format-16x9.mp4"));
  bad(at("one-format", "film/renders/one-format-9x16.mp4"));
  // The take that opens first is the good one.
  good(at("one-take", "film/animatic/ledger-16x9.mp4"));
  bad(at("one-take", "film/animatic/paper-16x9.mp4"));
  good(at("one-beat", "beats/b1-open/renders/b1-open-16x9.mp4"));
  bad(at("one-beat", "beats/b2-turn/renders/b2-turn-16x9.mp4"));
  for (const beat of ["b1-open", "b2-turn"])
    writeFileSync(at("one-beat", `beats/${beat}/beat.json`), "{}");
  writeRegistry(
    Object.entries(FILMS).map(([id, gate]) => ({
      dir: dir(id),
      definition: {
        mode: "film" as const,
        stages: [
          {
            id: gate,
            agent: "a",
            skill: "s",
            refs: [],
            expects: EXPECTS[gate],
            allowedJobs: [],
            gate,
          },
        ],
      },
    })),
    home,
  );
  // The undecodable files are recorded too: the app, not the engine, is what these films try.
  recordMade(home, "one-format", dir("one-format"), [
    "film/renders/one-format-16x9.mp4",
    "film/renders/one-format-9x16.mp4",
  ]);
  recordMade(home, "one-take", dir("one-take"), [
    "film/animatic/ledger-16x9.mp4",
    "film/animatic/paper-16x9.mp4",
  ]);
  recordMade(home, "one-beat", dir("one-beat"), [
    "beats/b1-open/renders/b1-open-16x9.mp4",
    "beats/b2-turn/renders/b2-turn-16x9.mp4",
  ]);
  process.exit(0);
}
if (step === "gates") {
  const engine = await connect({ home });
  for (const [film, stage] of Object.entries(FILMS)) {
    const options =
      stage === "animatic"
        ? [
            { id: "paper", line: "The slower read." },
            { id: "ledger", line: "The quicker read." },
          ]
        : undefined;
    const sub = await engine.submit({
      film: dir(film),
      step: stage,
      ...(options ? { options } : {}),
    });
    if (!sub.ok) throw new Error(JSON.stringify(sub));
    await engine.gateOpen({ film: dir(film), stage });
  }
}
process.exit(0);
