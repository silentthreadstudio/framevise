/**
 * What framevise does for a film HyperFrames draws, held byte for byte: where a scene's pictures
 * are kept, the hashes kept of them, and the arguments the CLI and ffmpeg get. Films made by an
 * earlier framevise hold these hashes, so one that changes here has them all drawn again. A
 * stand-in for the CLI draws each scene as one picture, which has a line under the floor.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe } from "node:test";
import { type BeatFilm, Drew } from "@framevise/spec";
import { type Film, openFilms } from "../../src/api/films.ts";
import { createWork, type Work } from "../../src/api/work.ts";
import { runChecks } from "../../src/checks/run.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { testSources } from "../../src/film/look-test.ts";
import { pictureOf } from "../../src/film/made.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { runtimeSpawn, type Spawn } from "../../src/jobs/proc/index.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { type Exec, localExec } from "../../src/media/exec.ts";
import { test } from "../helpers/deadline.ts";
import { settled } from "../helpers/spawning.ts";
import { ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-old-film-");
const FAKE = `
import { copyFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
const picture = join(import.meta.dirname, basename(args[1]) + flag("--end") + ".png");
for (let k = 1; k <= count; k++) {
  copyFileSync(picture, join(flag("--output"), "frame_" + String(k).padStart(6, "0") + ".png"));
}
`;

const SLUG = "old";
const dir = join(tmp.dir, SLUG);
const at = (path: string) => join(dir, path);
const write = (path: string, value: string | object) => {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), typeof value === "string" ? value : JSON.stringify(value));
};

/** Scene a has a page of its own; b and c name one page that lies in neither's folder. */
const PAGES = { a: "beats/a/index.html", b: "pages/one.html", c: "pages/one.html" };

let journal: Journal;
let film: Film;
let work: Work;
/** The programs started, as they were asked for, with what differs from run to run named. */
const ran: string[][] = [];

const named = (argv: readonly string[]) =>
  argv.map((arg, i) =>
    argv[i - 1] === "--output"
      ? "OUT"
      : arg
          .replaceAll(realpathSync(dir), "FILM")
          .replaceAll(dir, "FILM")
          .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/, "UUID"),
  );
const recording: Spawn = (argv, options) => {
  ran.push(named(argv));
  return runtimeSpawn(argv, options);
};

/** The programs `work` starts whose arguments hold `word`. */
async function started(word: string, doing: () => Promise<{ status: string }>) {
  const from = ran.length;
  const response = await settled(doing);
  assert.equal(response.status, "done", JSON.stringify(response));
  return ran.slice(from).filter((argv) => argv.includes(word));
}

const rendered: string[][] = [];

before(async () => {
  // Five letters E, 20 px high, at another height for each scene: a line of its own.
  for (const [picture, top] of [
    ["a1.24", 40],
    ["pages1.24", 110],
    ["pages1.04", 180],
  ] as const) {
    const ink = "color=0x1e1e1e:t=fill";
    const boxes = [40, 57, 74, 91, 108].flatMap((x) => [
      `drawbox=x=${x}:y=${top}:w=3:h=20:${ink}`,
      ...[0, 10, 17].map((down) => `drawbox=x=${x}:y=${top + down}:w=12:h=3:${ink}`),
    ]);
    const paper = "color=c=0xe1e1e1:s=480x270,format=rgb24";
    const png = join(tmp.dir, `${picture}.png`);
    await ffmpeg(["-f", "lavfi", "-i", [paper, ...boxes].join(","), "-frames:v", "1", png]);
  }
  writeFileSync(join(tmp.dir, "fake.mjs"), FAKE);
  write("film.json", {
    $schema: "film.v0.json",
    specVersion: 0,
    id: SLUG,
    title: SLUG,
    fps: 25,
    runners: { hyperframes: "0.10.52" },
    formats: { "16x9": smallFormat(480, 270) },
    world: { seed: 0, tokens: {}, text: {} },
    beats: [
      { id: "a", dur: 1.25, dir: "beats/a" },
      { id: "b", dur: 1.25, dir: "beats/b/" },
      { id: "c", dur: 1.02, dir: "beats/c" },
    ],
    intendedBlack: [{ from: 1.3, to: 1.4 }],
    sound: { mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false } },
  });
  for (const [id, page] of Object.entries(PAGES)) {
    const roots = { "16x9": page };
    write(`beats/${id}/beat.json`, { id, triggers: {}, cues: {}, sfx: [], roots });
    write(page, "<html></html>");
  }
  journal = openJournal(join(tmp.dir, "journal.db"));
  const registry = join(tmp.dir, "home");
  writeRegistry([{ dir, definition: stageGraph() }], registry);
  film = openFilms({
    journal,
    registry: join(registry, "films.json"),
    onProjectionError: () => {},
    log: () => {},
  }).byDir(dir);
  for (const stage of film.definition.stages) {
    if (stage.id === "beat") break;
    journal.appendStage(SLUG, stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `${SLUG}.${stage.gate}`, stage: stage.id };
    journal.appendGate(SLUG, { ...gate, status: "decided", decision });
  }
  work = createWork({
    journal,
    log: () => {},
    spawn: recording,
    hyperframes: { cli: () => [process.execPath, join(tmp.dir, "fake.mjs")] },
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
    totalMemGb: 16,
    freeDiskGb: () => 100,
  });
  rendered.push(
    ...(await started("render", () => work.render(film, { film: dir, target: "all" }))),
  );
});
after(async () => {
  await work?.close();
  journal?.close();
  tmp.cleanup();
});

/** What the pinned CLI is asked for: a scene's own frames, from its own second 0. */
const cliArgs = (project: string, page: string, end: string) => [
  ...["render", project, "--composition", page, "--format", "png-sequence", "--fps", "25"],
  ...["--start", "0", "--end", end, "--workers", "1", "--no-browser-gpu"],
  ...["--video-frame-format", "png", "--refuse-outside-files", "--json", "--output", "OUT"],
];

const ENCODE = [
  ...["-c:v", "libx264", "-preset", "medium", "-crf", "15", "-pix_fmt", "yuv420p"],
  ...["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-bsf:v"],
  "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1",
  ...["-g", "12", "-r", "25"],
];
const SILENCE = ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"];
const SOUND = ["-c:a", "aac", "-b:a", "320k", "-ar", "48000"];
const frames = (beat: string) => [
  ...["-framerate", "25", "-start_number", "0"],
  ...["-i", `FILM/.fv/frames/${beat}/16x9.noindex/frame_%06d.png`],
];

/** A scene's picture by content, as a render of it is filed. */
const PICTURES = {
  a: "6aad48e9735abf7f06d086f32a9fcd2c34185a1315a00f5c1a1364bd251eae4a",
  b: "acbd881329eb118a71a017d5c1e33144d561f5f7e7e580afd4ebeaa16d8e4e32",
  c: "3b41a4fb7747d7e90ff6deb7076f53b61873641c3403aea59860740ec7ee17a8",
};

describe("a film HyperFrames draws", () => {
  test("has each scene drawn from its own second 0, wherever its page lies", () => {
    assert.deepEqual(
      rendered.map((argv) => argv.slice(argv.indexOf("render"))),
      [
        cliArgs("FILM/beats/a", "index.html", "1.24"),
        cliArgs("FILM/pages", "one.html", "1.24"),
        cliArgs("FILM/pages", "one.html", "1.04"),
      ],
    );
  });

  test("keeps each scene's pictures in a folder of its own, numbered from 0", () => {
    for (const [beat, count] of [
      ["a", 31],
      ["b", 31],
      ["c", 26],
    ] as const) {
      const kept = readdirSync(at(`.fv/frames/${beat}/16x9.noindex`)).filter(
        (n) => !n.startsWith("."),
      );
      const names = Array.from(
        { length: count },
        (_, k) => `frame_${String(k).padStart(6, "0")}.png`,
      );
      assert.deepEqual(kept.sort(), names);
      assert.ok(existsSync(at(`.fv/frames/${beat}/16x9.inputs`)));
    }
  });

  test("stamps them with the settings, the black from the scene's start, and its files", () => {
    const file = (path: string) => {
      const s = lstatSync(at(path), { bigint: true });
      const bytes = createHash("sha256")
        .update(readFileSync(at(path)))
        .digest("hex");
      return [path, `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`, bytes];
    };
    const beat = (path: string) => [path, file(path)[2]];
    const page = file(PAGES.b);
    for (const [id, black, project, name, files] of [
      [
        "a",
        [{ from: 33, to: 35 }],
        "beats/a",
        "index.html",
        [beat("beats/a/beat.json"), file(PAGES.a)],
      ],
      ["b", [{ from: 2, to: 4 }], "pages", "one.html", [page]],
      ["c", [], "pages", "one.html", [page]],
    ] as const) {
      const settings = ["16x9", 480, 270, 25, black, "0.10.52", project, name, "png"];
      const hash = createHash("sha256");
      for (const line of [settings, ...files]) hash.update(`${JSON.stringify(line)}\n`);
      assert.equal(
        readFileSync(at(`.fv/frames/${id}/16x9.inputs`), "utf8"),
        hash.digest("hex"),
        id,
      );
    }
  });

  test("files each render under the hash of its picture that it always had", () => {
    const filed = journal.jobs(SLUG).flatMap((job) => {
      const of = Drew.safeParse(job.drew).data?.of;
      return of ? [[of.beat, of.picture]] : [];
    });
    assert.deepEqual(Object.fromEntries(filed), PICTURES);
  });

  test("names the pictures of its videos and of its look test by the hashes it always had", async () => {
    const spec = readFilm(dir).film as BeatFilm;
    const digests = new Map();
    const hashOf = (beat?: string) => pictureOf(journal, film, spec, "16x9", beat, digests);
    const cut = [{ beat: "b", from: 0, to: 1 }];
    const look = await testSources(journal, film, spec, "16x9", cut, digests);
    assert.deepEqual(
      { film: await hashOf(), b: await hashOf("b"), look: look.picture, scenes: look.scenes },
      {
        film: "6362c81c67a2866ac362c275727f1444a6272a8675ff16c3d042335da52d79d8",
        b: "1c6761cb642fc3f1c848b78b5e6de57b70e66b23122ba63401a3c302818732be",
        look: "c05129ad1738381e914e223942a6c8ee8b8991e05c0c4f811c857de5d52d04fc",
        scenes: [{ beat: "b", picture: PICTURES.b }],
      },
    );
  });

  test("is joined by ffmpeg from those folders, on the film's clock", async () => {
    const argv = await started("-filter_complex", () => work.assemble(film, { film: dir }));
    const steps = [
      "[0:v]setpts=PTS-STARTPTS,fps=25,trim=end_frame=31[v0]",
      "[1:v]setpts=PTS-STARTPTS,fps=25,trim=end_frame=31,tpad=stop_mode=clone:stop=1[v1]",
      "[2:v]setpts=PTS-STARTPTS,fps=25,trim=end_frame=25[v2]",
      "[v0][v1][v2]concat=n=3:v=1:a=0[v]",
    ];
    assert.deepEqual(argv, [
      [
        ...["ffmpeg", "-v", "error", "-y", ...frames("a"), ...frames("b"), ...frames("c")],
        ...[...SILENCE, "-filter_complex", steps.join(";"), "-map", "[v]", "-map", "3:a"],
        ...[...SOUND, ...ENCODE, "-t", "3.52", "-movflags", "+faststart"],
        "FILM/film/renders/.old-16x9.UUID.tmp.mp4",
      ],
    ]);
  });

  test("has one scene's video made from that scene's folder alone", async () => {
    const argv = await started("-filter_complex", () =>
      work.assemble(film, { film: dir, beat: "b" }),
    );
    const steps = "[0:v]setpts=PTS-STARTPTS,fps=25,trim=end_frame=31[v0];[v0]concat=n=1:v=1:a=0[v]";
    assert.deepEqual(argv, [
      [
        ...["ffmpeg", "-v", "error", "-y", ...frames("b"), ...SILENCE, "-filter_complex", steps],
        ...["-map", "[v]", "-map", "1:a", ...SOUND, ...ENCODE, "-t", "1.24"],
        ...["-movflags", "+faststart", "FILM/beats/b/renders/.b-16x9.UUID.tmp.mp4"],
      ],
    ]);
  });

  /** The seconds each page is asked for again as the floors are checked, by project and page. */
  async function askedAgain() {
    const asked: string[][] = [];
    const exec: Exec = async (argv, options) => {
      if (!argv.includes("snapshot")) return localExec(argv, options);
      const page = argv[argv.indexOf("snapshot") + 1] as string;
      asked.push([page.split("/").at(-1) as string, argv[argv.indexOf("--at") + 1] as string]);
      return { code: 1, signal: null, stderr: "not here" };
    };
    const origin = async () => ({});
    await runChecks(readFilm(dir), ["floors"], { origin }, exec);
    return asked;
  }

  test("has its pages asked again at the scene's own seconds, in either kind of video", async () => {
    // The scenes start at frames 0, 31 and 63 of the film, whose frames 12, 37 and 87 are read.
    assert.deepEqual(await askedAgain(), [
      ["project", "0.48"],
      ["one.html", "0.24,0.96"],
    ]);
    rmSync(at("film/renders"), { recursive: true });
    for (const beat of ["a", "c"]) {
      await started("-filter_complex", () => work.assemble(film, { film: dir, beat }));
    }
    const alone = ["project", "one.html", "one.html"].map((page) => [page, "0.48"]);
    assert.deepEqual(await askedAgain(), alone);
  });

  test("has the page of a window asked at the film's seconds", async () => {
    const { beats: _, ...spec } = JSON.parse(readFileSync(at("film.json"), "utf8"));
    const windows = [
      { id: "one", from: 0, to: 1 },
      { id: "two", from: 1, to: 2 },
    ];
    write("film.json", { ...spec, composition: { roots: { "16x9": "pages/one.html" }, windows } });
    mkdirSync(at("film/renders"), { recursive: true });
    const cut = "[0][1]concat=n=2,fps=25,format=yuv420p";
    const pictures = ["a1.24", "pages1.04"].flatMap((name) => [
      ...["-loop", "1", "-framerate", "25", "-t", "1", "-i", join(tmp.dir, `${name}.png`)],
    ]);
    await ffmpeg([...pictures, "-filter_complex", cut, at(`film/renders/${SLUG}-16x9.mp4`)]);
    assert.deepEqual(await askedAgain(), [["one.html", "0.48,1.48"]]);
  });
});
