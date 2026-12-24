/** Made-up films for the layout checks. Usage: bun layout-films.ts <root> */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, writeRegistry } from "@framevise/engine/client";
import { png } from "./png.ts";

const root = process.argv[2] ?? "";
const home = join(root, "home");
const dir = (film: string) => join(root, "films", film);
const put = (film: string, path: string, data: string | Uint8Array) => {
  mkdirSync(join(dir(film), path, ".."), { recursive: true });
  writeFileSync(join(dir(film), path), data);
};
const stage = (id: string, expects: string[]) => ({
  id,
  agent: "a",
  skill: "s",
  refs: [],
  expects,
  allowedJobs: ["hyperframes"],
  gate: id,
});
const definition = (concept: string[]) => ({
  mode: "film" as const,
  stages: [
    stage("research", ["research/"]),
    stage("concept", concept),
    stage("look", ["stylesheet.md"]),
    stage("styleframes", ["styleframes/plan.json", "styleframes/quay/", "styleframes/bell/"]),
  ],
});
const fixture = "../../../../../spec/test/fixtures/valid/beat-film/film.json";
const film = JSON.parse(readFileSync(join(import.meta.dirname, fixture), "utf8"));

const IDEAS = ["warm-thread", "last-lantern", "two-windows", "salt-wind", "low-tide"];
const idea = (id: string) => ({
  id,
  sentence: `The sentence of ${id.replace("-", " ")}.`,
  feeling: "Tenderness",
  carrier: "One line.",
  tension: "t",
  grammar: "g",
  music: "m",
  material: [],
  technique: "t",
  medium: "m",
  bar: "b",
  limits: "l",
  drivenBy: "d",
  critic: { by: "critic", failed: [] },
});
const FILMS: Record<string, number> = { three: 3, five: 5, stills: 3, papers: 3 };

for (const [id, count] of Object.entries(FILMS)) {
  mkdirSync(dir(id), { recursive: true });
  writeFileSync(join(dir(id), "film.json"), JSON.stringify({ ...film, id }));
  put(id, "research/inspiration.md", "# References\n\nA long shadow.\n");
  put(id, "research/audience.md", "# Who watches\n\nPeople who walk.\n");
  put(id, "research/subject.md", "# The subject\n\nA tide clock.\n");
  put(id, "concepts.md", "# Concepts\n");
  put(id, "concept.json", JSON.stringify({ options: IDEAS.slice(0, count).map(idea) }));
  put(id, "stylesheet.md", "# Look\n");
}
// One idea has a wide still, one an upright sketch, and the third has no picture.
mkdirSync(join(dir("three"), "sketches"), { recursive: true });
execFileSync("ffmpeg", [
  ...["-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0x505050:s=360x450:r=30:d=3"],
  ...["-c:v", "libx264", "-pix_fmt", "yuv420p"],
  join(dir("three"), "sketches/last-lantern.mp4"),
]);
put(
  "papers",
  "research/subject.md",
  "# The subject\n\nA tide clock.\n\n| Stone | Where it stands | State |\n|---|:--|--:|\n| First | by the pans | upright |\n| Second | past the toll house | fallen \\| moss |\n",
);
// A film that tries to turn a link round, beside honest Hebrew and Arabic.
put(
  "papers",
  "research/audience.md",
  "# Who watches\n\nPeople who walk.\n\n\u202ehttps://evil.example/#/moc.elppa//:sptth\n\n### \u05e9\u05dc\u05d5\u05dd \u0645\u0631\u062d\u0628\u0627 https://example.org/a/b\n\n[\u202eelppa](https://example.org/c?d=1)\n",
);
put("papers", "research/photo.png", png(640, 360, [60, 60, 60]));
put("three", "sketches/warm-thread.png", png(320, 180, [20, 60, 90]));
writeRegistry(
  Object.keys(FILMS).map((id) => ({
    dir: dir(id),
    definition: definition(
      id === "three"
        ? ["concepts.md", "concept.json", "sketches/"]
        : ["concepts.md", "concept.json"],
    ),
  })),
  home,
);

const engine = await connect({ home });
async function open(id: string, step: string) {
  const options =
    step === "concept"
      ? IDEAS.slice(0, FILMS[id]).map((option) => ({ id: option, line: idea(option).sentence }))
      : undefined;
  const sent = await engine.submit({ film: dir(id), step, ...(options ? { options } : {}) });
  if (!sent.ok) throw new Error(`${id} ${step}: ${JSON.stringify(sent)}`);
  await engine.gateOpen({ film: dir(id), stage: step });
}
const approve = (gate_id: string, pick?: string) =>
  engine.gateDecide({ gate_id, verdict: "approve", note: "Go.", ...(pick ? { pick } : {}) });

await open("papers", "research");
for (const id of ["three", "five", "stills"]) {
  await open(id, "research");
  await approve(`${id}.research`);
  await open(id, "concept");
}
await approve("stills.concept", "warm-thread");
await open("stills", "look");
await approve("stills.look");
const moment = (id: string, why: string) => ({ id, beat: "b1-open", t: 0.5, why });
put(
  "stills",
  "styleframes/plan.json",
  JSON.stringify({ moments: [moment("quay", "The quay."), moment("bell", "The bell.")] }),
);
for (const id of ["quay", "bell"]) {
  put("stills", `styleframes/${id}/16x9.png`, png(320, 180, [20, 60, 90]));
  put("stills", `styleframes/${id}/9x16.png`, png(180, 320, [90, 60, 20]));
}
await open("stills", "styleframes");
// Stills in real numbers: 1, 8 and 30 pictures, in one format and in two.
const wide = png(1920, 1080, [20, 60, 90]);
const tall = png(1080, 1920, [90, 60, 20]);
for (const count of [1, 8, 30]) {
  for (const formats of [["16x9"], ["16x9", "9x16"]]) {
    const id = `many-${count}-${formats.length}`;
    const ids = Array.from({ length: count }, (_, i) => `m${i + 1}`);
    const sized = Object.fromEntries(formats.map((format) => [format, film.formats[format]]));
    mkdirSync(dir(id), { recursive: true });
    writeFileSync(join(dir(id), "film.json"), JSON.stringify({ ...film, id, formats: sized }));
    const plan = { moments: ids.map((m) => moment(m, `The picture called ${m}.`)) };
    put(id, "styleframes/plan.json", JSON.stringify(plan));
    for (const m of ids) {
      for (const format of formats) {
        put(id, `styleframes/${m}/${format}.png`, format === "16x9" ? wide : tall);
      }
    }
    const only = {
      mode: "film" as const,
      stages: [
        stage("styleframes", ["styleframes/plan.json", ...ids.map((m) => `styleframes/${m}/`)]),
      ],
    };
    writeRegistry([{ dir: dir(id), definition: only }], home);
    await open(id, "styleframes");
  }
}
process.exit(0);
