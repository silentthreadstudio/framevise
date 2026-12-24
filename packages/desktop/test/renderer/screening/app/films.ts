/**
 * Private fixture films in a throwaway home, one per gate the screening room opens.
 * Usage: bun films.ts <step> <root>
 */
import { copyFileSync, mkdirSync, statSync, truncateSync, writeFileSync } from "node:fs";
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
/** Each film has one stage, the gate it is for. */
const FILMS = { "beat-film": "beat", "cut-film": "animatic", "last-film": "film" } as const;
const EXPECTS = { beat: ["beats/"], animatic: ["film/animatic/"], film: [] };
// A film step that lists no file is an imported film's: the app finds its renders by their names.
const definition = (id: "beat" | "animatic" | "film") => ({
  mode: id === "film" ? ("lab" as const) : ("film" as const),
  stages: [
    { id, agent: "a", skill: "s", refs: [], expects: EXPECTS[id], allowedJobs: [], gate: id },
  ],
});
const SIZES = { "16x9": { w: 1920, h: 1080 }, "9x16": { w: 1080, h: 1920 } } as const;
const SMALL = { "16x9": { w: 640, h: 360 }, "9x16": { w: 360, h: 640 } } as const;
const FORMATS = ["16x9", "9x16"] as const;
export const FRAMES = 600;

if (step === "make") {
  for (const id of Object.keys(FILMS)) {
    writeFileSync(at(id, "film.json"), JSON.stringify(beatFilm(id)));
  }
  writeBeats(dir("cut-film"), FORMATS);
  for (const format of FORMATS) {
    video(at("beat-film", `beats/b1-open/renders/b1-open-${format}.mp4`), {
      ...SIZES[format],
      frames: FRAMES,
    });
    for (const [take, tone] of [
      ["paper", 330],
      ["ledger", 550],
    ] as const) {
      video(at("cut-film", `film/animatic/${take}-${format}.mp4`), {
        ...SMALL[format],
        frames: 150,
        tone,
      });
    }
  }
  writeFileSync(at("beat-film", "beats/b1-open/beat.json"), "{}");
  video(at("last-film", "film/renders/last-film-16x9.mp4"), {
    ...SMALL["16x9"],
    frames: 90,
  });
  writeRegistry(
    Object.entries(FILMS).map(([id, gate]) => ({ dir: dir(id), definition: definition(gate) })),
    home,
  );
  // framevise itself makes no take per option: these are recorded so the picker can be driven.
  recordMade(
    home,
    "cut-film",
    dir("cut-film"),
    ["paper", "ledger"].flatMap((take) => FORMATS.map((f) => `film/animatic/${take}-${f}.mp4`)),
  );
  recordMade(
    home,
    "beat-film",
    dir("beat-film"),
    FORMATS.map((f) => `beats/b1-open/renders/b1-open-${f}.mp4`),
  );
  process.exit(0);
}

const vertical = join(dir("last-film"), "film/renders/last-film-9x16.mp4");
if (step === "gates") {
  const engine = await connect({ home });
  for (const [film, stage] of Object.entries(FILMS)) {
    const options =
      stage === "animatic"
        ? [
            { id: "paper", line: "The slower read, with the pause before the bell." },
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
// The film gate's second format arrives, half written first.
if (step === "vertical-cut") {
  video(at("last-film", "film/renders/last-film-9x16.mp4"), { ...SMALL["9x16"], frames: 90 });
  copyFileSync(vertical, join(root, "vertical.whole"));
  truncateSync(vertical, Math.floor(statSync(vertical).size / 2));
}
if (step === "vertical-whole") copyFileSync(join(root, "vertical.whole"), vertical);
// The same film at another rate and with no sound: not what film.json says.
if (step === "vertical-wrong") {
  video(vertical, { ...SMALL["9x16"], fps: 25, frames: 75, tone: 0 });
}
process.exit(0);
