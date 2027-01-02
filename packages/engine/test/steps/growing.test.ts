/** The film that grows: sketches first, each scene in its place as its file comes, and the talk on it. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { describe, test as plain } from "node:test";
import { type Note, RoomFilmResponse, type RoomWork } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { GROWING } from "../../src/jobs/growing.ts";
import { frames, probe } from "../../src/media/index.ts";
import { onScene, sceneAt, sceneLine, scenesIn, statesOf } from "../../src/steps/growing.ts";
import type { Helper } from "../../src/steps/work.ts";
import { once } from "../helpers/clock.ts";
import { test } from "../helpers/deadline.ts";
import { decode } from "../helpers/decode.ts";
import { onChip, onGpu, page } from "../jobs/page-engine/helpers.ts";
import { ffmpeg } from "../media/fixtures.ts";
import { png, refusal, rig } from "./rig.ts";

type Grown = NonNullable<RoomWork["growing"]>;
type Rig = Awaited<ReturnType<typeof rig>>;
const LOOK = { lookMs: 50 };

const SIX = ["The rain", "The run", "The door", "The stairs", "The roof", "The gift"];
const SECONDS = [2, 1, 2.5, 1.5, 2, 1];
const FROM = SECONDS.map((_, i) => SECONDS.slice(0, i).reduce((a, b) => a + b, 0));
const WHOLE = 10;
/** The grey of each sketch. */
const SHADES = [20, 60, 100, 140, 180, 240];

/** Saves a clip in one flat colour, as the engine does: whole, or not there. */
async function scene(r: Rig, n: number, color: string, seconds = SECONDS[n - 1] ?? 0) {
  const at = join(r.dir, `film/scenes/${n}.mp4`);
  mkdirSync(join(at, ".."), { recursive: true });
  const size = `color=c=${color}:s=128x128:r=60`;
  await ffmpeg(["-f", "lavfi", "-i", size, "-t", String(seconds), `${at}.part.mp4`]);
  renameSync(`${at}.part.mp4`, at);
}

interface Ways {
  /** The moments in his own order, given with his yes to the plan. */
  order?: object[];
  /** The stretches of the clip he says yes to, and how to make that clip. */
  tried?: { scenes: object[]; clip: string[] };
}

/** A film of six moments with the yes to its big moment. */
async function atCut({ order, tried }: Ways = {}): Promise<Rig> {
  const r = await rig("lio", LOOK);
  await r.begin();
  for (const step of ["intent", "explore"] as const) await r.through(step);
  const moments = SIX.map((title, i) => ({
    ...{
      title,
      seconds: SECONDS[i],
      see: "Somebody.",
      hear: "Rain.",
      file: `tried/plan-${i + 1}.png`,
    },
    ...(i === 5 ? { big: true } : {}),
  }));
  const rows = [{ name: "Length", value: `${WHOLE} seconds` }];
  r.sheet("plan", { rows, moments, sound: "tried/song.wav" });
  for (const [i, shade] of SHADES.entries()) r.put(`tried/plan-${i + 1}.png`, png(shade));
  await ffmpeg(["-f", "lavfi", "-i", `sine=d=${WHOLE}`, join(r.dir, "tried/song.wav")]);
  await r.client.stepShow({ film: r.dir, step: "plan" });
  const yes = await r.decide("plan", { verdict: "approve", ...(order ? { moments: order } : {}) });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  await r.through("looks");
  assert.equal((await film(r)).work?.growing, undefined, "not before the yes to the big moment");
  if (tried) {
    r.sheet("moment", { scenes: tried.scenes });
    await ffmpeg([...tried.clip, join(r.dir, "tests/moment-a.mp4")]);
    await r.client.stepShow({ film: r.dir, step: "moment" });
    await r.decide("moment", { verdict: "approve", pick: "a" });
  } else await r.through("moment");
  return r;
}

const film = async (r: Rig, port = r.engine.pagePort) => {
  const token = readFileSync(enginePaths(r.home).token, "utf8");
  const reply = await fetch(`http://127.0.0.1:${port}/room/v0/films/lio?token=${token}`);
  return RoomFilmResponse.parse(await reply.json());
};
/** The film that grows, once it is `so`. */
const grown = async (r: Rig, so: (now: Grown) => unknown, what: string, port?: number) =>
  (await once(
    async () => (await film(r, port)).work?.growing,
    (now) => now !== undefined && Boolean(so(now)),
    what,
  )) as Grown;
const states = ({ scenes }: Grown) => scenes.map(({ state }) => state);

/** The colour in the middle of the picture at the middle of each scene. */
async function middles(r: Rig, { path, scenes }: Grown): Promise<number[][]> {
  const at = scenes.map(({ from, to }) => Math.round(((from + to) / 2) * 30));
  const read = await frames(join(r.dir, path), at);
  try {
    const middle = 3 * (Math.floor(read.h / 2) * read.w + Math.floor(read.w / 2));
    return at.map((one) => [...read.read(one).subarray(middle, middle + 3)]);
  } finally {
    read.close();
  }
}
const near = (a: readonly number[] = [], b: readonly number[] = []) =>
  a.length === 3 && a.every((one, i) => Math.abs(one - (b[i] ?? -99)) <= 6);

const main = { session: "s1", who: "main" as const };
const call = (r: Rig, id: string, more: string) => {
  const prompt = `Video: lio\n${more}\nOpen: fv-drawn\nMake it.`;
  const input = { subagent_type: "fv-animator", description: "A scene", prompt };
  return r.client.host({ ...main, cwd: r.folder, kind: "may", tool: "Agent", input, call: id });
};
const runs = (r: Rig, id: string, helper: string) =>
  r.client.host({
    ...main,
    cwd: r.folder,
    kind: "called",
    call: id,
    started: helper,
    ended: false,
  });

test("the whole film is there as sketches, and each scene comes into its place", async () => {
  const r = await atCut();
  let again: Awaited<ReturnType<typeof serve>> | undefined;
  try {
    const first = await grown(r, () => true, "the film of sketches");
    assert.deepEqual(states(first), [...Array(5).fill("sketch"), "ready"], "the big moment is his");
    assert.deepEqual(
      first.scenes.map(({ from, to }) => [from, to]),
      FROM.map((from, i) => [from, from + (SECONDS[i] ?? 0)]),
    );
    assert.equal(first.seconds, WHOLE);
    const check = async (now: Grown, colors: Record<number, number[]>) => {
      const seen = await middles(r, now);
      for (const [i, shade] of SHADES.entries()) {
        if (i === 5) continue;
        const want = colors[i + 1] ?? [shade, shade, shade];
        assert.ok(near(seen[i], want), `scene ${i + 1}: ${seen[i]}, not ${want}`);
      }
      const { video } = await probe(join(r.dir, now.path));
      assert.deepEqual([video?.w, video?.h, video?.fps], [720, 720, 30]);
      assert.equal(video?.frames, WHOLE * 30);
    };
    await check(first, {});
    const big = (await middles(r, first))[5] ?? [];
    assert.ok((big[0] ?? 0) > (big[1] ?? 0) + 80, `the clip with his yes is red: ${big}`);

    // In any order, and one that is too short is not taken.
    await scene(r, 4, "0x0000ff");
    const second = await grown(r, (now) => now.scenes[3]?.state === "ready", "scene 4");
    assert.notEqual(second.path, first.path);
    assert.ok(existsSync(join(r.dir, first.path)), "somebody may still play the one before");
    await scene(r, 1, "0x00ff00", 1);
    await scene(r, 2, "0x00ff00");
    const third = await grown(r, (now) => now.scenes[1]?.state === "ready", "scene 2");
    assert.deepEqual(states(third), ["sketch", "ready", "sketch", "ready", "sketch", "ready"]);
    await check(third, { 2: [0, 255, 0], 4: [0, 0, 255] });
    assert.equal(
      third.scenes[1]?.at,
      new Date(statSync(join(r.dir, "film/scenes/2.mp4")).mtimeMs).toISOString(),
    );

    // The song of the plan is heard all through, over every seam.
    const heard = await decode(join(r.dir, third.path));
    assert.ok(Math.abs(heard.length / 48_000 - WHOLE) < 0.05, `${heard.length / 48_000} s`);
    for (let from = 2_400; from + 2_400 < WHOLE * 48_000 - 2_400; from += 480) {
      const loud = Math.max(...heard.subarray(from, from + 480).map(Math.abs));
      assert.ok(loud > 0.05, `a gap at ${from / 48_000} s`);
    }

    // Who makes what, as the briefs say it: the first of a helper's that is not ready.
    await r.host.opened("fv-film");
    await r.host.opened("fv-drawn");
    assert.deepEqual(await call(r, "t1", "Brings: scenes 2, 3"), {});
    await runs(r, "t1", "h1");
    const made = await grown(r, (now) => now.scenes[2]?.state === "making", "the work on it");
    assert.deepEqual([made.scenes[2]?.who, made.path], ["t1", third.path]);
    assert.ok((await film(r)).work?.helpers.some(({ id }) => id === "t1"));

    await r.engine.stop();
    again = await serve({ home: r.home, log: () => {}, ...LOOK });
    const after = await grown(r, () => true, "the film after a restart", again.pagePort);
    assert.equal(after.path, third.path);
    assert.deepEqual(
      after.scenes.map(({ title, at }) => [title, at]),
      third.scenes.map(({ title, at }) => [title, at]),
    );
    await scene(r, 5, "0x00ffff");
    const fourth = await grown(r, (now) => now.scenes[4]?.state === "ready", "5", again.pagePort);
    await check(fourth, { 2: [0, 255, 0], 4: [0, 0, 255], 5: [0, 255, 255] });
  } finally {
    await again?.stop();
    await r.close();
  }
});

test("a comment on a sketch and on a scene reaches the Director with its place", async () => {
  const r = await atCut();
  try {
    await scene(r, 3, "0x0000ff");
    const now = await grown(r, ({ scenes }) => scenes[2]?.state === "ready", "scene 3");
    let sends = 0;
    const note = (text: string, more: object) =>
      r.app("messages", {
        ...{ film: "lio", id: `send-${++sends}` },
        notes: [{ text, at: { step: "cut" }, ...more }],
      });
    const region = { x: 180, y: 200, w: 360, h: 300 };
    const sent = await note("Faster", { time: 4.25, region });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const heard = await r.client.stepWait({ film: r.dir });
    assert.equal(heard.status, "notes");
    assert.match(
      heard.status === "notes" ? heard.say : "",
      /on scene 3, "The door", 0:04\.3, in the box 180, 200, 360 wide and 300 high, of a picture 720 wide and 720 high: Faster/,
    );
    const asked = await grown(r, ({ scenes }) => scenes[2]?.state === "again", "it is asked for");
    assert.deepEqual([asked.scenes[2]?.who, asked.path], [undefined, now.path]);

    assert.equal((await note("Rain first", { time: 0.5 })).status, 200);
    const next = JSON.stringify(await r.client.next({ film: r.dir }));
    assert.match(next, /on scene 1, \\"The rain\\", 0:00\.5: Rain first/);
    assert.match(next, /Brings: scene 3/, "how the Director names a helper's scene");
    const scenes = (await film(r)).work?.growing?.scenes;
    assert.equal(scenes?.[0]?.state, "sketch", "there is nothing to make again");
    assert.equal((await note("Too late", { time: 10.4 })).status, 422);
    const wide = { x: 500, y: 0, w: 360, h: 300 };
    assert.equal((await note("Outside", { time: 1, region: wide })).status, 422);

    // It is no yes, and there is none before a whole film is shown.
    assert.match(await refusal(r.yes("cut", "Rain first")), /\S/);
    assert.notEqual((await r.decide("cut", { verdict: "approve" })).status, 200);

    // Made after the comment, it is ready, and another film.
    await scene(r, 3, "0x00ff00");
    const later = new Date(Date.now() + 1_000);
    utimesSync(join(r.dir, "film/scenes/3.mp4"), later, later);
    const mended = await grown(
      r,
      ({ path, scenes }) => path !== now.path && scenes[2]?.state === "ready",
      "the scene made again",
    );
    assert.ok(near((await middles(r, mended))[2], [0, 255, 0]));
  } finally {
    await r.close();
  }
});

test("the mix takes the place of the plan's song once it is as long as the film", async () => {
  const r = await atCut();
  try {
    const first = await grown(r, () => true, "the film of sketches");
    const mix = (seconds: number) =>
      ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=48000",
        "-t",
        `${seconds}`,
        `${r.dir}/film/mix.wav`,
      ]);
    mkdirSync(join(r.dir, "film"), { recursive: true });
    await mix(WHOLE - 3);
    // The scene comes after the short mix: the film with it was made with both there to see.
    await scene(r, 1, "0x00ff00");
    const second = await grown(r, (now) => now.scenes[0]?.state === "ready", "scene 1");
    const loudest = async ({ path }: Grown) =>
      (await decode(join(r.dir, path))).reduce((most, one) => Math.max(most, Math.abs(one)), 0);
    assert.ok((await loudest(second)) > 0.05, "the song is still heard");
    await mix(WHOLE);
    const third = await grown(r, ({ path }) => path !== second.path, "the film with its mix");
    assert.notEqual(third.path, first.path);
    assert.ok((await loudest(third)) < 0.001, "the mix is silent here");
  } finally {
    await r.close();
  }
});

test("a plan that he changed with his yes is the film: its order, seconds and sketches", async (t) => {
  // The door goes first, the rain is shorter, three are new, two of them without a word.
  const order = [
    { of: 3, moved: true },
    { of: 1, seconds: 1.5 },
    { seconds: 2 },
    { see: "A bird flies by.", seconds: 1 },
    { seconds: 1 },
    { of: 6 },
  ];
  const r = await atCut({ order });
  try {
    const first = await grown(r, () => true, "the film in his order");
    assert.deepEqual(
      first.scenes.map(({ from, to }) => [from, to]),
      [
        [0, 2.5],
        [2.5, 4],
        [4, 6],
        [6, 7],
        [7, 8],
        [8, 9],
      ],
    );
    assert.equal((await probe(join(r.dir, first.path))).video?.frames, 9 * 30);
    assert.deepEqual([first.scenes[0]?.title, first.scenes[1]?.title], ["The door", "The rain"]);

    // The new ones get their sketches later, from the Director's own sheet.
    const own = JSON.parse(readFileSync(join(r.dir, "show/plan.json"), "utf8"));
    const shades = [100, 20, 50, 160, 200];
    for (const at of [2, 3, 4]) r.put(own.moments[at].file, png(shades[at]));
    const drawn = await grown(r, ({ path }) => path !== first.path, "the new sketches");
    await once(
      async () => middles(r, await grown(r, () => true, "the film")),
      (seen) => shades.every((shade, i) => near(seen[i], [shade, shade, shade])),
      `each sketch in its place: ${shades}`,
    );

    await scene(r, 1, "0x0000ff", 2);
    await scene(r, 2, "0x00ff00", 1.5);
    const grew = await grown(r, ({ scenes }) => scenes[1]?.state === "ready", "scene 2");
    assert.notEqual(grew.path, drawn.path);
    assert.equal(grew.scenes[0]?.state, "sketch", "it has the length of the old first one");
    assert.ok(near((await middles(r, grew))[1], [0, 255, 0]));

    const notes = [{ text: "Slower", time: 3, at: { step: "cut" } }];
    assert.equal((await r.app("messages", { film: "lio", id: "send-1", notes })).status, 200);
    const next = JSON.stringify(await r.client.next({ film: r.dir }));
    assert.match(next, /on scene 2, \\"The rain\\", 0:03\.0: Slower/);

    // Only a browser draws what a maker's command makes, and it packs a clip with a video chip.
    if (onChip.skip) return;
    await onGpu(t, async () => {
      r.put("tests/a/index.html", page("window.draw = (t) => { a.textContent = t.toFixed(2); };"));
      const makes = { film: r.dir, folder: r.dir, page: "tests/a/index.html", draft: true };
      const says = async (to: number) => {
        const { job } = await r.client.makeClip({
          ...makes,
          out: "film/scenes/2.mp4",
          from: 0,
          to,
        });
        const end = await once(
          () => r.client.makeWait({ film: r.dir, job }),
          ({ status }) => status !== "pending",
          "the clip",
        );
        assert.ok(end.status === "done", JSON.stringify(end));
        return end.lines.join("\n");
      };
      assert.match(await says(2), /is not taken .* lasts 2 s.* scene 2, "The rain", lasts 1\.5 s/);
      assert.match(await says(1.5), /in the place of scene 2, "The rain"/);
    });
  } finally {
    await r.close();
  }
});

test("a clip that tried several moments gives each scene its own stretch", async () => {
  const flat = (color: string, seconds: number) => [
    ...["-f", "lavfi", "-i", `color=c=${color}:s=128x128:r=30:d=${seconds}`],
  ];
  // Red for a second, green for two, blue for one.
  const clip = [
    ...[...flat("red", 1), ...flat("0x00ff00", 2), ...flat("blue", 1)],
    ...["-filter_complex", "[0:v][1:v][2:v]concat=n=3"],
  ];
  const stretches = (...moments: number[]) => [
    { title: "One", from: 0, to: 1, moment: moments[0] },
    { title: "Two", from: 1, to: 3, moment: moments[1] },
    { title: "Three", from: 3, to: 4, moment: moments[2] },
  ];
  const grey = (i: number) => Array(3).fill(SHADES[i]);
  const shows = async (moments: number[], want: number[][], ready: number[]) => {
    const r = await atCut({ tried: { scenes: stretches(...moments), clip } });
    try {
      const now = await grown(r, () => true, "the film");
      assert.deepEqual(
        now.scenes.flatMap(({ state }, i) => (state === "ready" ? [i + 1] : [])),
        ready,
      );
      for (const [i, seen] of (await middles(r, now)).entries()) {
        assert.ok(near(seen, want[i]), `scene ${i + 1}: ${seen}, not ${want[i]}`);
      }
    } finally {
      await r.close();
    }
  };
  // The fourth lasts half a second longer than its stretch; the big one was not tried.
  const taken = [grey(0), [255, 0, 0], grey(2), grey(3), [0, 255, 0], grey(5)];
  await shows([2, 5, 4], taken, [2, 5]);
  await shows(
    [1, 4, 3],
    SHADES.map((_, i) => grey(i)),
    [],
  );
});

test("it ends with the first whole film on screen, and is thrown away with the yes", async () => {
  const r = await atCut();
  try {
    await grown(r, () => true, "the film of sketches");
    await r.show("cut");
    assert.equal((await film(r)).work?.growing, undefined);
    assert.equal((await r.decide("cut", { verdict: "approve" })).status, 200);
    await once(
      () => existsSync(join(r.dir, GROWING)),
      (there) => !there,
      "its folder is gone",
    );
  } finally {
    await r.close();
  }
});

describe("the words and states of it", () => {
  const scenes = SIX.map((title, i) => ({
    ...{ title, from: FROM[i] ?? 0, to: (FROM[i] ?? 0) + (SECONDS[i] ?? 0) },
  }));
  const t = (second: number) => new Date(second * 1_000).toISOString();

  plain("a brief names its scenes", () => {
    const of = (line: string) => scenesIn(`Video: lio\n${line}\nMake scene 9.`);
    assert.deepEqual(of("Brings: scene 3"), [3]);
    assert.deepEqual(of("Brings: scene 3, 8 seconds long"), [3]);
    assert.deepEqual(of("brings: Scenes 3, 4"), [3, 4]);
    assert.deepEqual(of("Brings: scenes 2 and 4"), [2, 4]);
    assert.deepEqual(of("Brings: scenes 2 to 4, 6"), [2, 3, 4, 6]);
    assert.deepEqual(of("Brings: song"), []);
  });

  plain("a maker reads whether the clip is a scene of the film", () => {
    const plan = { scenes, seconds: WHOLE };
    assert.equal(sceneLine(plan, "tests/a.mp4", 2), undefined);
    assert.match(sceneLine(plan, "film/scenes/1.mp4", 2.03) ?? "", /in the place of scene 1, "The/);
    assert.match(sceneLine(plan, "film/scenes/1.mp4", 3) ?? "", /^It is not taken.*3 s.*2 s/);
    assert.match(sceneLine(plan, "film/scenes/7.mp4", 3) ?? "", /is no scene.*1 to 6/);
    assert.match(sceneLine(plan, "film/scenes/one.mp4", 3) ?? "", /is no scene/);
  });

  plain("a second belongs to the scene that begins there", () => {
    assert.deepEqual(
      [0, 1.99, 2, 9.5, 10].map((one) => sceneAt(scenes, one)),
      [1, 1, 2, 6, 6],
    );
    const size = () => ({ w: 720, h: 1280 });
    assert.equal(
      onScene({ range: [2, 3], part: "sound" }, 2, "The run", size),
      'on scene 2, "The run", 0:02.0 to 0:03.0, the sound',
    );
    assert.equal(onScene({ time: 69.96 }, 2, undefined, size), "on scene 2, 1:10.0");
  });

  plain("a helper at work makes one scene, and a comment has it made again", () => {
    const helper = (first: string, since: number, own: number[]): Helper => ({
      ...{ first, call: first, id: first, agent: "fv-animator", task: "", step: "cut" },
      ...{ session: "s1", since: t(since), scenes: own },
    });
    const note = (time: number, sent: number) =>
      ({ where: { time, at: { step: "cut" } }, sent: t(sent) }) as unknown as Note;
    const of = (ready: (number | undefined)[], notes: Note[], helpers: Helper[]) =>
      statesOf(
        scenes.slice(0, 3),
        ready.map((one) => (one === undefined ? one : t(one))),
        notes,
        helpers,
      ).map(({ state, who }) => (who ? `${state} ${who}` : state));
    const none = [undefined, undefined, undefined];
    assert.deepEqual(of(none, [], [helper("a", 1, [1, 3])]), ["making a", "sketch", "sketch"]);
    const both = [helper("a", 1, [1, 3]), helper("b", 1, [2])];
    assert.deepEqual(of([5, undefined, undefined], [], both), ["ready", "making b", "making a"]);
    assert.deepEqual(of([5, 5, 5], [note(0.5, 9)], []), ["again", "ready", "ready"]);
    assert.deepEqual(of([5, 5, 5], [note(0.5, 9)], both), ["again a", "ready", "ready"]);
    assert.deepEqual(of([12, 5, 5], [note(0.5, 9)], both), ["ready", "ready", "ready"]);
    // Called for the comment, and a first try of it is there already.
    const mends = [helper("a", 20, [1])];
    assert.deepEqual(of([12, 5, 5], [note(0.5, 9)], mends), ["again a", "ready", "ready"]);
    // The sound is made for all of them, and that makes no picture again.
    const sound = { ...helper("s", 20, [1, 2, 3]), agent: "fv-sound-maker" };
    assert.deepEqual(of([12, 5, 5], [note(0.5, 9)], [sound]), ["ready", "ready", "ready"]);
    assert.deepEqual(of(none, [], [sound]), ["sketch", "sketch", "sketch"]);
    // At another scene now, it is not at this one.
    assert.deepEqual(of([5, 5, undefined], [note(0.5, 9)], both), ["again", "ready", "making a"]);
  });
});
