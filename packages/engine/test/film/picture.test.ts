/**
 * The picture inputs: the hash kept frames are matched against, read back from the stamp beside
 * them after a render with a stand-in for the HyperFrames CLI.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION, type Film } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { createWork } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { filmState } from "../../src/film/fingerprint.ts";
import { contentHash, parts, pictureInputs, withoutAreas } from "../../src/film/picture.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { CLIP_FRAME_FORMAT } from "../../src/jobs/hyperframes.ts";
import { openJournal } from "../../src/journal/index.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, ffmpeg, smallFormat } from "../media/fixtures.ts";

const tmp = mkdtempSync(join(tmpdir(), "fv-picture-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

/** A CLI that draws each frame as the PNG kept beside the composition. */
const FAKE = `
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  copyFileSync(join(args[1], flag("--composition") + ".png"), join(flag("--output"), name));
}
`;

const json = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

const box = { x: 0, y: 0, w: 64, h: 96 };

/** A registered film of one format and one beat, at its beat step, and a render of it. */
async function newFilm(id: string, root = "beats/b1/9x16.html") {
  const dir = join(tmp, id);
  json(join(dir, "film.json"), {
    $schema: "film.v0.json",
    specVersion: 0,
    id,
    title: id,
    fps: 25,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: {
      "9x16": {
        w: 64,
        h: 96,
        safe: { title: box, action: box, captions: box },
        floors: { textPx: 24, labelCapPx: 24 },
      },
    },
    world: { seed: 0, tokens: {}, text: {} },
    beats: [{ id: "b1", dur: 0.2, dir: "beats/b1" }],
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
  });
  const roots = { "9x16": root };
  json(join(dir, "beats/b1/beat.json"), { id: "b1", triggers: {}, cues: {}, sfx: [], roots });
  writeFileSync(join(dir, root), "<html></html>");
  await ffmpeg([
    ...["-f", "lavfi", "-i", "color=c=red:s=64x96", "-frames:v", "1"],
    join(dir, `${root}.png`),
  ]);
  writeFileSync(join(tmp, `${id}.mjs`), FAKE);
  const journal = openJournal(join(tmp, `${id}.db`));
  const home = join(tmp, `home-${id}`);
  writeRegistry([{ dir, definition: stageGraph() }], home);
  const films = openFilms({
    journal,
    registry: join(home, "films.json"),
    onProjectionError: () => {},
    log: () => {},
  });
  const film = films.byDir(dir);
  for (const stage of film.definition.stages) {
    if (stage.id === "beat") break;
    journal.appendStage(id, stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `${id}.${stage.gate}`, stage: stage.id };
    journal.appendGate(id, { ...gate, status: "decided", decision });
  }
  const render = async (target: string) => {
    const work = createWork({
      journal,
      log: () => {},
      hyperframes: { cli: () => [process.execPath, join(tmp, `${id}.mjs`)] },
      headroom: { read: async () => ({ load: 0, freePct: 100 }) },
      totalMemGb: 16,
      freeDiskGb: () => 100,
    });
    try {
      const response = await work.render(film, { film: dir, target });
      assert.equal(response.status, "done", JSON.stringify(response));
    } finally {
      await work.close();
    }
  };
  return { dir, render };
}

const identity = (path: string) => {
  const s = lstatSync(path, { bigint: true });
  return `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
};
const bytes = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** A film of one format whose beat b1 has links, a still, state files and a clip. */
async function fixture(id: string) {
  const film = await newFilm(id);
  const at = (path: string) => join(film.dir, path);
  const put = (path: string, content: string) => {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), content);
  };
  put("shared/logo.png", "logo");
  put("shared/art/a.png", "a");
  put("beats/b1/still.png", "a still");
  put("beats/b1/clip.mp4", "a clip");
  put("beats/b1/.hyperframes/studio-motion.json", "{}");
  put("beats/b1/.hyperframes/cache/x", "the CLI's own");
  symlinkSync("../../shared/art", at("beats/b1/art"));
  symlinkSync("../../shared/logo.png", at("beats/b1/logo.png"));
  return film;
}

describe("the frame cache's hash", () => {
  test("is over the settings, each link and each file of the project, with its identity", async () => {
    const film = await fixture("pin");
    await film.render("b1");
    const at = (path: string) => join(film.dir, path);
    const settings = [
      ...["9x16", 64, 96, 25, [], DEFAULT_HYPERFRAMES_VERSION, "beats/b1", "9x16.html"],
      CLIP_FRAME_FORMAT,
    ];
    const file = (path: string) => [path, identity(at(path)), bytes(at(path))];
    const link = (path: string) => [path, identity(at(path)), "->", readlinkSync(at(path))];
    const lines: unknown[][] = [
      settings,
      file("beats/b1/.hyperframes/studio-motion.json"),
      file("beats/b1/9x16.html"),
      file("beats/b1/9x16.html.png"),
      link("beats/b1/art"),
      // Without its identity: an edit of its areas alone is no change.
      ["beats/b1/beat.json", bytes(at("beats/b1/beat.json"))],
      file("beats/b1/clip.mp4"),
      link("beats/b1/logo.png"),
      // A link that leads out of the project is read through it.
      ["beats/b1/logo.png", statIdentity(at("beats/b1/logo.png")), bytes(at("shared/logo.png"))],
      file("beats/b1/still.png"),
    ];
    const expected = createHash("sha256");
    for (const line of lines) expected.update(`${JSON.stringify(line)}\n`);
    assert.equal(readFileSync(at(".fv/frames/b1/9x16.inputs"), "utf8"), expected.digest("hex"));
  });
});

describe("the picture by content", () => {
  /** The content hash of the one beat of a film with these pins. */
  async function printed(id: string, runners: Film["runners"]) {
    const dir = join(tmp, id);
    put(dir, "beats/b1/beat.json", '{"id":"b1"}');
    put(dir, "beats/b1/index.html", "<p>a page</p>");
    const formats = { "9x16": smallFormat(64, 96) };
    const spec: Film = { ...beatFilm({ b1: 1 }, formats), runners };
    const [part] = parts(spec);
    assert.ok(part);
    const drawn = { ...part, roots: { "9x16": "beats/b1/index.html" } };
    return contentHash(pictureInputs(dir, spec, drawn, "9x16"), async () => false, new Map());
  }

  test("of a HyperFrames film is the one made before films could pin another kind", async () => {
    assert.equal(
      await printed("stored", { hyperframes: "0.10.52" }),
      "069ffc583d5bf7c43b720538b52bfe28bfdd5abc20cd93d84edc73127ff734e2",
    );
  });

  test("is another for another kind of page, and for another version of it", async () => {
    const all = [{ hyperframes: "1.0.0" }, { page: "1.0.0" }, { page: "1.0.1" }];
    const prints = await Promise.all(all.map((runners, i) => printed(`kind-${i}`, runners)));
    assert.equal(new Set(prints).size, 3, prints.join());
  });
});

/** A render of b1 and then, after `change`, another; whether the second drew the same picture. */
async function redraws(film: Awaited<ReturnType<typeof newFilm>>, change: () => void) {
  const stamp = () => readFileSync(join(film.dir, ".fv/frames/b1/9x16.inputs"), "utf8");
  await film.render("b1");
  const before = stamp();
  change();
  await film.render("b1");
  return stamp() !== before;
}

describe("the areas a beat names as seen and not read", () => {
  const beatFile = "beats/b1/beat.json";
  const area = { box: { "9x16": { x: 0, y: 0, w: 9, h: 9 } }, glance: "a drawn screen" };
  const member = (areas: object[]) => `,\n  "glanceAreas": ${JSON.stringify(areas)}`;

  test("are no part of the picture: named, moved, given a reason or removed", async () => {
    const film = await newFilm("areas");
    const file = join(film.dir, beatFile);
    const plain = readFileSync(file, "utf8");
    const named = (areas: object[]) =>
      writeFileSync(file, plain.replace(/\}$/, `${member(areas)}}`));
    const inMiddle = () =>
      writeFileSync(
        file,
        plain.replace('"cues"', `"glanceAreas":[${JSON.stringify(area)}],"cues"`),
      );
    for (const [what, change] of [
      ["named", () => named([area])],
      ["moved", () => named([{ ...area, box: { "9x16": { x: 1, y: 2, w: 9, h: 9 } } }])],
      ["reason", () => named([{ ...area, glance: "another screen" }])],
      ["elsewhere in the file", inMiddle],
      ["removed", () => writeFileSync(file, plain)],
    ] as const) {
      const print = (await filmState(film.dir)).fingerprint;
      assert.equal(await redraws(film, change), false, what);
      // A check is asked again all the same.
      assert.notEqual((await filmState(film.dir)).fingerprint, print, what);
    }
  });

  test("leave every other change to beat.json a change of the picture", async () => {
    const film = await newFilm("areas-else");
    const file = join(film.dir, beatFile);
    const beat = JSON.parse(readFileSync(file, "utf8"));
    const write = (value: object) => () => writeFileSync(file, JSON.stringify(value));
    let now = { ...beat, glanceAreas: [area] };
    write(now)();
    for (const [what, change] of [
      ["cues", { cues: { go: { t: 0.1 } } }],
      ["triggers", { triggers: { go: { t: 0.1 } } }],
    ] as const) {
      now = { ...now, ...change };
      assert.equal(await redraws(film, write(now)), true, what);
    }
    const spaced = () => writeFileSync(file, `${JSON.stringify(now)}\n`);
    assert.equal(await redraws(film, spaced), true, "a byte outside the areas");
  });

  test("leave a key written twice in the picture, whole", async () => {
    const film = await newFilm("areas-twice");
    const file = join(film.dir, beatFile);
    const roots = { "9x16": "beats/b1/9x16.html" };
    const long = { ...area, glance: "a drawn screen of an editor with its files" };
    const twice = (go: number) => () =>
      writeFileSync(
        file,
        JSON.stringify({
          glanceAreas: [],
          zz: [long],
          id: "b1",
          triggers: {},
          cues: { go: { t: go } },
          sfx: [],
          roots,
        }).replace('"zz"', '"glanceAreas"'),
      );
    twice(0.1)();
    assert.equal(await redraws(film, twice(0.15)), true);
  });

  test("are all that is cut from any beat.json, or nothing is", () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % n;
    };
    const pick = (of: readonly string[]) => of[rnd(of.length)] as string;
    const space = () => pick(["", " ", "\n", "\r\n  "]);
    const key = () =>
      pick(["id", "cues", "glanceAreas", "glanceAreas ", "text", 'x"', "__proto__"]);
    const value = () =>
      pick([
        '"a"',
        '"glanceAreas"',
        "1",
        "-0",
        "null",
        '[{"glanceAreas":[1]}]',
        '"}{][,:\\\\"',
        '{"a":[]}',
      ]);
    for (let i = 0; i < 4000; i++) {
      const members = Array.from({ length: rnd(6) }, () => [key(), value()] as const);
      const spaces = members.map(space);
      const write = (of: readonly (readonly [string, string])[]) =>
        `{${of.map(([k, v], n) => `${spaces[n]}${JSON.stringify(k)}:${v}`).join(",")}}`;
      const cut = (text: string) => withoutAreas(Buffer.from(text)).toString();
      const text = write(members);
      const named = members.filter(([k]) => k === "glanceAreas").length;
      const kept = Object.entries(JSON.parse(text)).filter(([k]) => k !== "glanceAreas");
      if (named !== 1) assert.equal(cut(text), text);
      else {
        assert.deepStrictEqual(Object.entries(JSON.parse(cut(text))), kept, text);
        const other = write(members.map(([k, v]) => [k, k === "glanceAreas" ? '["new"]' : v]));
        assert.equal(cut(other), cut(text), text);
      }
    }
    const bad = (byte: number) => {
      const bytes = Buffer.from('{"id":"?","glanceAreas":[]}');
      bytes[bytes.indexOf("?")] = byte;
      return withoutAreas(bytes);
    };
    assert.notDeepEqual(bad(0xff), bad(0xfe), "bytes that are no UTF-8 stay as they are");
  });

  test("are part of it when a page of the project reads them", async () => {
    const film = await newFilm("areas-read");
    put(film.dir, "beats/b1/screen.js", "draw(beat.glanceAreas)");
    const file = join(film.dir, beatFile);
    const beat = JSON.parse(readFileSync(file, "utf8"));
    const named = () => writeFileSync(file, JSON.stringify({ ...beat, glanceAreas: [area] }));
    assert.equal(await redraws(film, named), true);
  });

  test("do not have frames stamped before this drawn again", async () => {
    const film = await newFilm("areas-old");
    await film.render("b1");
    const at = (path: string) => join(film.dir, path);
    const stamp = at(".fv/frames/b1/9x16.inputs");
    const now = readFileSync(stamp, "utf8");
    // The stamp as it was written when `beat.json` counted whole, with its identity.
    const old = createHash("sha256");
    const settings = [
      ...["9x16", 64, 96, 25, [], DEFAULT_HYPERFRAMES_VERSION, "beats/b1", "9x16.html"],
      CLIP_FRAME_FORMAT,
    ];
    old.update(`${JSON.stringify(settings)}\n`);
    for (const path of ["beats/b1/9x16.html", "beats/b1/9x16.html.png", beatFile]) {
      old.update(`${JSON.stringify([path, identity(at(path)), bytes(at(path))])}\n`);
    }
    writeFileSync(stamp, old.digest("hex"));
    const frame = at(".fv/frames/b1/9x16.noindex/frame_000001.png");
    const drawn = identity(frame);
    await film.render("b1");
    assert.equal(identity(frame), drawn);
    assert.equal(readFileSync(stamp, "utf8"), now);
  });
});

const put = (dir: string, path: string, content: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};

describe("a video framevise saves in a renders folder", () => {
  for (const [id, root, video] of [
    ["own", "beats/b1/9x16.html", "beats/b1/renders/b1-9x16.mp4"],
    ["film", "9x16.html", "film/renders/film-9x16.mp4"],
    ["beat", "9x16.html", "beats/b1/renders/b1-9x16.mp4"],
    ["rough", "9x16.html", "film/animatic/rough-9x16.mp4"],
    ["cased", "9x16.html", "Film/Renders/film-9x16.mp4"],
    ["mixed", "9x16.html", ".fv/sound/film/renders/mixed-9x16/mix.wav"],
    ["report", "9x16.html", "critique/checks.json"],
  ] as const) {
    test(`redraws no frame: ${video} under ${root}`, async () => {
      const film = await newFilm(id, root);
      assert.equal(await redraws(film, () => put(film.dir, video, "a video")), false);
    });
  }

  test("redraws nothing for the ._ file macOS writes on a drive without its own attributes", async () => {
    const film = await newFilm("apple");
    assert.equal(await redraws(film, () => put(film.dir, "beats/b1/._.hyperframes", "x")), false);
    assert.equal(await redraws(film, () => put(film.dir, "beats/b1/._9x16.html", "x")), false);
  });

  test("counts a ._ file once a page names it", async () => {
    const film = await newFilm("apple-named");
    put(film.dir, "beats/b1/9x16.html", '<img src="._art.png">');
    put(film.dir, "beats/b1/._art.png", "first");
    assert.equal(await redraws(film, () => put(film.dir, "beats/b1/._art.png", "another")), true);
  });

  test("redraws nothing for an editor's test, swap or backup file", async () => {
    const film = await newFilm("editors", "9x16.html");
    for (const path of ["4913", ".9x16.html.kate-swp", "9x16.html.bak"]) {
      assert.equal(await redraws(film, () => put(film.dir, path, "x")), false, path);
    }
  });

  test("redraws nothing for a temporary file the engine left behind", async () => {
    const film = await newFilm("leftover", "9x16.html");
    assert.equal(await redraws(film, () => put(film.dir, ".cues.json.0e9a.tmp", "half")), false);
  });

  test("counts once a page names it, so a change to it redraws", async () => {
    const film = await newFilm("named");
    put(film.dir, "beats/b1/9x16.html", '<video src="renders/old.mp4"></video>');
    put(film.dir, "beats/b1/renders/old.mp4", "first");
    assert.equal(
      await redraws(film, () => put(film.dir, "beats/b1/renders/old.mp4", "another")),
      true,
    );
  });

  test("counts when a link in the project leads to it, as a rewind of another beat", async () => {
    const film = await newFilm("rewind");
    put(film.dir, "beats/b0/renders/b0-9x16.mp4", "first");
    symlinkSync("../b0/renders/b0-9x16.mp4", join(film.dir, "beats/b1/rewind.mp4"));
    assert.equal(
      await redraws(film, () => put(film.dir, "beats/b0/renders/b0-9x16.mp4", "another")),
      true,
    );
  });
});

function statIdentity(path: string) {
  const s = statSync(path, { bigint: true });
  return `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
}

describe("a page that draws from a renders folder or .git, as render and check see it", () => {
  const print = async (dir: string) => (await filmState(dir)).fingerprint;
  for (const [id, src, path] of [
    ["from-renders", "renders/old.mp4", "beats/b1/renders/old.mp4"],
    ["from-git", ".git/art.png", "beats/b1/.git/art.png"],
  ] as const) {
    test(`both take a change to ${path}`, async () => {
      const film = await newFilm(id);
      put(film.dir, "beats/b1/9x16.html", `<img src="${src}">`);
      put(film.dir, path, "first");
      const before = await print(film.dir);
      const drawn = await redraws(film, () => put(film.dir, path, "another"));
      assert.equal(drawn, true, "render");
      assert.notEqual(await print(film.dir), before, "check");
    });
  }

  test("both pass over what no page names: a video made again, a git commit", async () => {
    const film = await newFilm("unnamed");
    put(film.dir, "beats/b1/9x16.html", "<head></head>");
    put(film.dir, "beats/b1/.git/HEAD", "first");
    put(film.dir, "beats/b1/renders/b1-9x16.mp4", "first");
    const before = await print(film.dir);
    const drawn = await redraws(film, () => {
      put(film.dir, "beats/b1/.git/HEAD", "another");
      put(film.dir, "beats/b1/renders/b1-9x16.mp4", "another");
    });
    assert.equal(drawn, false, "render");
    assert.equal(await print(film.dir), before, "check");
  });
});
