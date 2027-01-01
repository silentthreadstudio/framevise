/** The timeline over the room's route: which sound it draws, what it keeps and what it refuses. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe } from "node:test";
import { type Job, type RoomTimeline, RoomTimelineResponse } from "@framevise/spec";
import { createTimeline, KEPT_MAX } from "../../../src/api/room/timeline.ts";
import { type Exec, localExec } from "../../../src/media/exec.ts";
import { once } from "../../helpers/clock.ts";
import { test } from "../../helpers/spawning.ts";
import { ffmpeg, scratch } from "../../media/fixtures.ts";
import { LISTENS, type Room, until, withRoom } from "./helpers.ts";

const MP4 = "film/animatic/toy.mp4";
const PARTS = ".fv/sound/film/animatic/toy";

const tone = (amplitude: number) => `aevalsrc=${amplitude}*sin(2*PI*440*t):d=2:s=48000`;

/** A 2 s video, with a track of the given loudness or none. */
async function video(path: string, amplitude?: number): Promise<void> {
  mkdirSync(dirname(path), { recursive: true });
  const sound = amplitude === undefined ? [] : ["-f", "lavfi", "-i", tone(amplitude)];
  await ffmpeg([
    ...["-f", "lavfi", "-i", "testsrc2=s=64x80:r=30:d=2", ...sound],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "15", path],
  ]);
}

/** The three kept parts of the video, and the done job that records them with it. */
async function parts(film: string): Promise<Job> {
  const made = [{ path: MP4, sha256: digest(join(film, MP4)) }];
  mkdirSync(join(film, PARTS), { recursive: true });
  for (const [name, amplitude] of [
    ["voice", 0.8],
    ["music", 0.4],
    ["effects", 0],
  ] as const) {
    const path = `${PARTS}/${name}.wav`;
    await ffmpeg(["-f", "lavfi", "-i", tone(amplitude), join(film, path)]);
    made.push({ path, sha256: digest(join(film, path)) });
  }
  return { id: "j1", kind: "assemble", status: "done", made };
}

const digest = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

interface Bench {
  film: string;
  home: string;
  jobs: Job[];
  logs: string[];
  runs: string[];
  now: number;
  exec: Exec;
  timeline: ReturnType<typeof createTimeline>;
  /** A timeline as a restarted engine has it. */
  restart(): void;
  ask(path?: string, sheet?: string): Promise<Response>;
  /** Asks, waits for what that started and asks again. */
  made(path?: string): Promise<RoomTimeline>;
}

async function bench(fn: (bench: Bench) => Promise<void>): Promise<void> {
  const { dir, cleanup } = scratch("fv-tl-");
  const film = join(realpathSync(dir), "film");
  const home = join(dir, "home");
  mkdirSync(film);
  mkdirSync(home);
  const start = () =>
    createTimeline({
      home,
      journal: { submissions: () => [], jobs: () => b.jobs },
      log: (m) => b.logs.push(m),
      exec: (argv, options) => {
        b.runs.push(argv.join(" "));
        return b.exec(argv, options);
      },
      now: () => b.now,
    });
  const b: Bench = {
    film,
    home,
    jobs: [],
    logs: [],
    runs: [],
    now: 0,
    exec: localExec,
    timeline: undefined as never,
    restart: () => {
      b.timeline = start();
    },
    ask: async (path = MP4, sheet) =>
      b.timeline.serve(
        { slug: "toy", dir: film },
        path,
        sheet ?? null,
        new Request("http://127.0.0.1/"),
      ),
    made: async (path = MP4) => {
      await b.ask(path);
      await b.timeline.idle();
      const answer = RoomTimelineResponse.parse(await (await b.ask(path)).json());
      assert.notEqual(answer, "making");
      return answer as RoomTimeline;
    },
  };
  b.restart();
  try {
    await fn(b);
    await b.timeline.idle();
  } finally {
    cleanup();
  }
}

const names = (answer: RoomTimeline) => answer.lanes.map((l) => l.part);
const refused = (sentence: RegExp) => (e: unknown) => {
  assert.match((e as Error).message, sentence);
  return true;
};

describe("room timeline", () => {
  test("draws the kept parts of the very video, a silent one left out", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      b.jobs = [await parts(b.film)];
      const answer = await b.made();
      assert.equal(answer.seconds, 2);
      assert.deepEqual(names(answer), ["voice", "music"]);
      assert.ok(Math.abs(Math.max(...(answer.lanes[1]?.peaks ?? [])) - 0.5) < 0.02);
    }));

  test("draws one lane from a video with no record, and none from one with no sound", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      assert.deepEqual(names(await b.made()), ["sound"]);
      await video(join(b.film, "mute.mp4"));
      assert.deepEqual(names(await b.made("mute.mp4")), []);
    }));

  test("shows no old lane under a new video, nor under parts that changed", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      b.jobs = [await parts(b.film)];
      await b.made();
      await video(join(b.film, "next.mp4"), 0.9);
      renameSync(join(b.film, "next.mp4"), join(b.film, MP4));
      assert.equal(await (await b.ask()).json(), "making");
      assert.deepEqual(names(await b.made()), ["sound"]);

      b.jobs = [await parts(b.film)];
      assert.deepEqual(names(await b.made()), ["voice", "music"]);
      await ffmpeg(["-f", "lavfi", "-i", tone(0.1), join(b.film, PARTS, "voice.wav")]);
      assert.deepEqual(names(await b.made()), ["sound"]);
    }));

  test("makes a version once, however many ask, and keeps it over a restart", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      const two = await Promise.all([b.ask(), b.ask()]);
      for (const reply of two) assert.equal(await reply.json(), "making");
      await b.timeline.idle();
      const runs = b.runs.length;
      assert.equal(b.runs.filter((r) => r.includes("-af")).length, 1);
      b.restart();
      assert.deepEqual(names((await (await b.ask()).json()) as RoomTimeline), ["sound"]);
      assert.equal(b.runs.length, runs);
      assert.ok(b.runs.every((r) => r.startsWith("nice -n 10 ")));
    }));

  test("keeps nothing of a video replaced while it was read", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      await video(join(b.film, "next.mp4"));
      b.exec = async (argv, options) => {
        const exit = await localExec(argv, options);
        if (argv.includes("-af")) renameSync(join(b.film, "next.mp4"), join(b.film, MP4));
        return exit;
      };
      await b.ask();
      await b.timeline.idle();
      b.exec = localExec;
      assert.equal(await (await b.ask()).json(), "making");
      assert.deepEqual(names(await b.made()), []);
    }));

  test("serves the sheet of small pictures for this version of the video only", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      const { pictures } = await b.made();
      assert.equal(pictures?.times.length, 40);
      const url = new URL(pictures?.url ?? "", "http://127.0.0.1/");
      assert.equal(url.pathname, `/room/v0/timeline/toy/${MP4}`);
      const version = url.searchParams.get("sheet") ?? "";
      const sheet = await b.ask(MP4, version);
      assert.equal(sheet.headers.get("content-type"), "image/jpeg");
      assert.equal(new Uint8Array(await sheet.arrayBuffer())[0], 0xff);
      await assert.rejects(b.ask(MP4, "other"), refused(/no such picture/));
      await video(join(b.film, "next.mp4"), 0.9);
      renameSync(join(b.film, "next.mp4"), join(b.film, MP4));
      await assert.rejects(b.ask(MP4, version), refused(/no such picture/));
    }));

  test("gives the lanes with one sentence when the pictures cannot be made", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      b.exec = async (argv, options) =>
        argv.includes("-skip_frame")
          ? { code: 1, signal: null, stderr: "No space left on device" }
          : localExec(argv, options);
      const answer = await b.made();
      assert.deepEqual(names(answer), ["sound"]);
      assert.equal(answer.pictures, undefined);
      assert.match(answer.why ?? "", /no space left on the disk/);
      b.now += 60_000;
      b.exec = localExec;
      assert.ok((await b.made()).pictures);
    }));

  test("refuses a path that leaves the film, by name or by a link", () =>
    bench(async (b) => {
      await video(join(dirname(b.film), "outside.mp4"), 0.5);
      symlinkSync(join(dirname(b.film), "outside.mp4"), join(b.film, "link.mp4"));
      writeFileSync(join(b.film, "notes.md"), "x");
      for (const path of ["..%2Foutside.mp4", "link.mp4", "notes.md", "none.mp4", "%zz.mp4"]) {
        await assert.rejects(b.ask(path), refused(/no such video in the film/), path);
      }
      assert.equal(b.runs.length, 0);
    }));

  test("says one sentence for a file that is no video, and tries it again only after a while", () =>
    bench(async (b) => {
      writeFileSync(join(b.film, "bad.mp4"), "#EXTM3U\n/etc/hosts\n");
      await b.ask("bad.mp4");
      await b.timeline.idle();
      const runs = b.runs.length;
      b.now += 60_000;
      await assert.rejects(b.ask("bad.mp4"), refused(/could not be read; the video still plays/));
      assert.equal(b.runs.length, runs);
      assert.ok(b.logs.length === 1 && !b.logs[0]?.includes("token"));
      b.now += 3_600_000;
      assert.equal(await (await b.ask("bad.mp4")).json(), "making");
    }));

  test("tries again what was killed once, without a restart", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      b.exec = async () => ({ code: null, signal: "SIGKILL", stderr: "" });
      await b.ask();
      await b.timeline.idle();
      b.exec = localExec;
      await assert.rejects(b.ask(), refused(/could not be read/));
      b.now += 3_600_000;
      assert.deepEqual(names(await b.made()), ["sound"]);
    }));

  test("answers the lanes as soon as they are made, and the pictures when they follow", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      let release = () => {};
      let reached = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      const drawing = new Promise<void>((r) => {
        reached = r;
      });
      b.exec = async (argv, options) => {
        if (argv.includes("-skip_frame")) {
          reached();
          await held;
        }
        return localExec(argv, options);
      };
      await b.ask();
      await drawing;
      const first = (await (await b.ask()).json()) as RoomTimeline;
      release();
      await b.timeline.idle();
      assert.deepEqual(names(first), ["sound"]);
      assert.equal(first.pictures, undefined);
      assert.equal(first.why, undefined);
      assert.ok(((await (await b.ask()).json()) as RoomTimeline).pictures);
    }));

  test("never hides lanes it knows while the pictures are tried again", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      b.exec = async (argv, options) =>
        argv.includes("-skip_frame")
          ? { code: null, signal: null, stderr: "", error: "stopped, The operation timed out." }
          : localExec(argv, options);
      assert.match((await b.made()).why ?? "", /took too long/);
      b.now += 60_000;
      b.exec = localExec;
      const again = (await (await b.ask()).json()) as RoomTimeline;
      assert.deepEqual(names(again), ["sound"]);
      assert.equal(again.why, undefined);
      await b.timeline.idle();
      assert.ok(((await (await b.ask()).json()) as RoomTimeline).pictures);
      // The lanes were decoded once: only the pictures were made again.
      assert.equal(b.runs.filter((r) => r.includes(" -af ")).length, 1);
    }));

  test("says why a file with no picture has no small pictures", () =>
    bench(async (b) => {
      await ffmpeg(["-f", "lavfi", "-i", tone(0.5), "-c:a", "aac", join(b.film, "only.mp4")]);
      const answer = await b.made("only.mp4");
      assert.deepEqual(names(answer), ["sound"]);
      assert.match(answer.why ?? "", /has no picture/);
    }));

  test("refuses a picture too large to decode", () =>
    bench(async (b) => {
      await ffmpeg([
        ...["-f", "lavfi", "-i", "color=gray:s=6400x6400:r=1:d=1"],
        ...["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"],
        join(b.film, "big.mp4"),
      ]);
      await b.ask("big.mp4");
      await b.timeline.idle();
      b.now += 3_600_000;
      await assert.rejects(b.ask("big.mp4"), refused(/picture is too large/));
    }));

  test("says when ffmpeg stopped answering, and tries again later", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      const error = "ffprobe stopped answering twice while reading toy.mp4, and was stopped";
      b.exec = async () => ({ code: null, signal: "SIGKILL", stderr: "", error, hung: true });
      await b.ask();
      await b.timeline.idle();
      await assert.rejects(b.ask(), refused(/stopped answering.*try again.*restart framevise/));
      b.now += 60_000;
      b.exec = localExec;
      assert.deepEqual(names(await b.made()), ["sound"]);
    }));

  test("says when ffmpeg is gone or the disk is full, and tries again later", () =>
    bench(async (b) => {
      await video(join(b.film, MP4), 0.5);
      for (const [stderr, code, sentence] of [
        ["nice: ffprobe: No such file or directory", 127, /ffmpeg is not installed/],
        ["out.pcm: No space left on device", 1, /no space left on the disk/],
      ] as const) {
        b.exec = async () => ({ code, signal: null, stderr });
        await b.ask();
        await b.timeline.idle();
        await assert.rejects(b.ask(), refused(sentence));
        b.now += 60_000;
      }
      b.exec = localExec;
      assert.deepEqual(names(await b.made()), ["sound"]);
    }));

  test("clears what a stopped engine left, and keeps a bounded number of videos", () =>
    bench(async (b) => {
      const kept = join(b.home, "timeline");
      mkdirSync(join(kept, "tmp-left"), { recursive: true });
      b.restart();
      assert.deepEqual(readdirSync(kept), []);
      await video(join(b.film, MP4), 0.5);
      for (let i = 0; i <= KEPT_MAX; i++) {
        copyFileSync(join(b.film, MP4), join(b.film, `v${i}.mp4`));
      }
      b.exec = async (argv, options) => {
        if (argv.includes("ffprobe")) {
          options?.onLine?.('{"streams":[{"codec_type":"audio"}],"format":{"duration":"2"}}');
        }
        return { code: 0, signal: null, stderr: "" };
      };
      for (let i = 0; i <= KEPT_MAX; i++) {
        await b.ask(`v${i}.mp4`);
        await b.timeline.idle();
      }
      assert.equal(readdirSync(kept).length, KEPT_MAX);
    }));
});

for (const { name, listen } of LISTENS) {
  describe(`room timeline on ${name}`, () => {
    const at = `/room/v0/timeline/toy/${MP4}`;
    test("answers making and then the lanes, under the room's guards", () =>
      withRoom(listen, async (room: Room) => {
        await video(join(room.film, MP4), 0.5);
        for (const guard of [{ token: null }, { origin: "https://example.com" }]) {
          assert.equal((await room.ask({ path: at, ...guard })).status, 403);
        }
        const first = await room.ask({ path: at });
        assert.equal(first.status, 200);
        assert.equal(first.json(), "making");
        assert.equal(first.headers["cache-control"], "no-store");
        const answer = await once(
          async () => (await room.ask({ path: at })).json() as RoomTimelineResponse,
          (now) => now !== "making" && "pictures" in now && now.pictures !== undefined,
          "the lanes and the sheet of pictures",
        );
        const made = RoomTimelineResponse.parse(answer) as RoomTimeline;
        assert.deepEqual(names(made), ["sound"]);
        const sheet = made.pictures?.url ?? "";
        const picture = await room.ask({ path: sheet });
        assert.equal(picture.headers["content-type"], "image/jpeg");
        assert.equal((await room.ask({ path: sheet, token: null })).status, 403);
        const gone = await room.ask({ path: "/room/v0/timeline/toy/none.mp4" });
        assert.equal(gone.status, 404);
        await until(() => readdirSync(join(room.home, "timeline")).length === 1, "one entry");
      }));
  });
}
