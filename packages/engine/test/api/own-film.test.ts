/**
 * Whole films of framevise's own pages, through the engine's own calls and the real browser: a film
 * `framevise new` made, with a page for each scene, and one with a page that its scenes share.
 * Skipped where the browser is absent, so look that it ran.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import type { BeatFilm, Film as FilmSpec, RenderRequest, RenderResponse } from "@framevise/spec";
import { createChecks } from "../../src/api/checks.ts";
import { buildCueFile } from "../../src/api/cues.ts";
import { type Film, openFilms } from "../../src/api/films.ts";
import { newFilm } from "../../src/api/new.ts";
import { createWork } from "../../src/api/work.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { addAsset } from "../../src/manifest/add.ts";
import { localExec, run } from "../../src/media/exec.ts";
import { frames, imageDiff, probe } from "../../src/media/measure.ts";
import { test } from "../helpers/deadline.ts";
import { onEnd } from "../helpers/limits.ts";
import { settled } from "../helpers/spawning.ts";
import { browsersOf, onChip, onGpu } from "../jobs/page-engine/helpers.ts";
import { scratch, smallFormat, tone } from "../media/fixtures.ts";

const tmp = scratch("fv-own-film-");
after(tmp.cleanup);
const FORMAT = "4x5";
const [W, H] = [320, 400];

/**
 * A page that says which picture it draws in ten squares, and is white below them for 0.1 s from
 * each effect on. `small` is the size of its line of text.
 */
const page = (
  colour: string,
  { fps = 30, small = 0, times = false, holdFrom = Number.POSITIVE_INFINITY } = {},
) =>
  `<!doctype html><meta charset="utf-8"><title>page</title>
<style>body { margin: 0; background: ${colour}; color: #fff; font: ${small || 90}px Arial }
#bits { display: flex } #bits b { width: 32px; height: 32px }
#flash { position: absolute; left: 0; bottom: 0; width: 100%; height: 40px }</style>
<div id="bits">${"<b></b>".repeat(10)}</div><p id="n"></p><div id="flash"></div>
${times ? '<script src="times.js"></script>' : ""}
<script>
const all = Object.values(window.TIMES ?? {})[0] ?? {};
const hits = (all.sfx ? [all] : Object.values(all)).flatMap((s) => Object.values(s.sfx ?? {}));
window.ready = Promise.resolve();
window.draw = async (t) => {
  const i = Math.round(t * ${fps});
  [...bits.children].forEach((b, k) => { b.style.background = (i >> k) & 1 ? "#fff" : "#000"; });
  n.textContent = "Words " + (i % 7);
  flash.style.background = hits.some((h) => t >= h - 1e-6 && t < h + 0.1) ? "#fff" : "#000";
  if (t >= ${holdFrom}) await new Promise(() => {});
};
</script>`;

/** A film `framevise new` made, moved to the step that assembles, as scenes of these lengths. */
function made(slug: string, durs: Record<string, number>, fps: 30 | 60 = 30) {
  const home = join(tmp.dir, `home-${slug}`);
  const journal = openJournal(join(tmp.dir, `${slug}.db`));
  const log = () => {};
  const films = openFilms({
    ...{ journal, registry: join(home, "films.json"), onProjectionError: () => {}, log },
  });
  const { dir } = newFilm(
    { slug, root: tmp.dir, idea: "count", format: FORMAT },
    { journal, films, home, log, earlier: true },
  );
  const put = (path: string, value: string | object) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof value === "string" ? value : JSON.stringify(value));
  };
  const { composition: _, ...skeleton } = JSON.parse(
    readFileSync(join(dir, "film.json"), "utf8"),
  ) as FilmSpec & { composition: unknown };
  const beats = Object.entries(durs).map(([id, dur]) => ({ id, dur, dir: `beats/${id}` }));
  const spec = { ...skeleton, fps, formats: { [FORMAT]: smallFormat(W, H) }, beats } as BeatFilm;
  put("film.json", spec);
  for (const stage of stageGraph().stages) {
    if (stage.id === "assemble") break;
    journal.appendStage(slug, stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-26T10:00:00Z" };
    const gate = { gate_id: `${slug}.${stage.gate}`, stage: stage.id };
    journal.appendGate(slug, { ...gate, status: "decided", decision });
  }
  const film: Film = films.byDir(dir);
  const work = createWork({
    ...{ journal, log, totalMemGb: 16, freeDiskGb: () => 100 },
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
  });
  onEnd(async () => {
    await work.close();
    journal.close();
  });
  const ask = (target: string, more: Partial<RenderRequest> = {}) =>
    work.render(film, { film: dir, target, ...more });
  return {
    ...{ dir, spec, put, work, film, journal, ask },
    /** Writes a scene's page and `beat.json`; effects at these seconds of it. */
    scene(id: string, root: string, at: number[] = []) {
      const event = { asset: "click", gainDb: 0, kind: "action", what: "the flash" };
      const sfx = at.map((t, i) => ({ ...event, id: `${id}-${i}`, at: { t } }));
      put(`beats/${id}/beat.json`, {
        ...{ id, triggers: {}, cues: {}, sfx },
        roots: { [FORMAT]: root },
      });
    },
    /** Gives the film the sound of its effects, and its scenes their times. */
    async click() {
      const file = await tone(join(tmp.dir, "click.wav"), 0.05, 1800);
      await addAsset(dir, slug, { film: dir, file, id: "click", capability: "sfx" }, tmp.dir);
      buildCueFile(dir);
    },
    async render(target = "all") {
      const response = await settled(() => ask(target));
      assert.equal(response.status, "done", JSON.stringify(response));
      return response as Extract<RenderResponse, { status: "done" }>;
    },
    async assemble() {
      const response = await settled(() => work.assemble(film, { film: dir }));
      assert.equal(response.status, "done", JSON.stringify(response));
      return join(dir, `film/renders/${slug}-${FORMAT}.mp4`);
    },
    /** The scenes drawn so far, one name for each job. */
    drawn: () =>
      journal
        .jobs(slug)
        .flatMap((j) => (j.kind === "page-film" ? [j.drew?.of?.beat ?? "none"] : [])),
  };
}

/** The number each picture of a video of these pages says, and the pictures its flashes begin at. */
async function told(file: string) {
  const { video } = await probe(file);
  const count = video?.frames ?? 0;
  const all = await frames(file, [...Array(count).keys()]);
  const light = (i: number, x: number, y: number) => all.read(i)[(y * W + x) * 3] ?? 0;
  const numbers: number[] = [];
  const lit: boolean[] = [];
  for (let i = 0; i < count; i++) {
    numbers.push(
      [...Array(10).keys()].reduce((n, k) => n + (light(i, 16 + 32 * k, 16) > 128 ? 2 ** k : 0), 0),
    );
    lit.push(light(i, W / 2, H - 20) > 128);
  }
  all.close();
  return { numbers, flashes: lit.flatMap((on, i) => (on && !lit[i - 1] ? [i] : [])) };
}

/** When each sound of a video begins, seconds. */
async function heard(file: string): Promise<number[]> {
  const said = await run(localExec, [
    ...["ffmpeg", "-v", "info", "-i", file, "-af", "silencedetect=n=-40dB:d=0.05"],
    ...["-f", "null", "-"],
  ]);
  return [...`${said.stderr}`.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
}

const upTo = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

/** The verdict and the sentences of the floors check on the assembled film. */
async function floors({ dir, journal, spec }: ReturnType<typeof made>) {
  const checks = createChecks();
  const provenance = { journal, slug: spec.id, lab: false };
  const answer = await settled(() => checks.check(dir, { film: dir, kind: "floors" }, provenance));
  assert.equal(answer.status, "done", JSON.stringify(answer));
  const [report] = answer.status === "done" ? answer.reports : [];
  return `${report?.verdict}: ${report?.findings.map((f) => f.message).join("; ")}`;
}

describe("a film with a page for each scene", () => {
  test("goes from new to a finished video with its sound in step, and is checked", onChip, (t) =>
    onGpu(t, async () => {
      const f = made("whole", { a: 1, b: 1 });
      assert.deepEqual(f.spec.runners, { page: "1.0.0" });
      f.scene("a", "beats/a/index.html", [0.5]);
      f.scene("b", "beats/b/index.html", [0, 0.6]);
      f.put("beats/a/index.html", page("#204060", { times: true }));
      f.put("beats/b/index.html", page("#0a5a3a", { times: true }));
      await f.click();
      const { outputs } = await f.render();
      assert.deepEqual(
        outputs.map((o) => [o.beat, o.path, o.frames]),
        ["a", "b"].map((id) => [id, `.fv/frames/${id}/${FORMAT}.noindex/scene.mp4`, 30]),
      );
      const mixed = await settled(() => f.work.mix(f.film, { film: f.dir }));
      assert.equal(mixed.status, "done", JSON.stringify(mixed));
      const file = await f.assemble();
      assert.deepEqual((await probe(file)).video, { frames: 60, w: W, h: H, fps: 30 });
      const { numbers, flashes } = await told(file);
      assert.deepEqual(numbers, [...upTo(0, 30), ...upTo(0, 30)]);
      assert.deepEqual(flashes, [15, 30, 48]);
      // The last silence ends with the film.
      const starts = (await heard(file)).filter((at) => at < 1.99);
      assert.equal(starts.length, 3, `${starts}`);
      for (const [i, at] of starts.entries()) {
        assert.ok(Math.abs(at - (flashes[i] ?? 0) / 30) < 0.003, `${starts} for ${flashes}`);
      }
      assert.match(await floors(f), /^passed: \d+ text line/);

      f.put("beats/b/index.html", page("#0a5a3a", { small: 20 }));
      await f.render();
      await f.assemble();
      assert.match(await floors(f), /^failed: "Words \d": .*px cap/);
    }),
  );

  test("makes again only the scene that changed, as a film from nothing has it", onChip, (t) =>
    onGpu(t, async () => {
      const f = made("again", { a: 0.5, b: 0.5 });
      for (const id of ["a", "b"]) {
        f.scene(id, `beats/${id}/index.html`);
        f.put(`beats/${id}/index.html`, page("#204060"));
      }
      await f.render();
      await f.render();
      assert.deepEqual(f.drawn(), ["a", "b"], "a finished scene is not made twice");
      f.put("beats/b/index.html", page("#803010"));
      const { note } = await f.render();
      assert.deepEqual([f.drawn(), note], [["a", "b", "b"], undefined]);
      const changed = await f.assemble();
      const kept = join(tmp.dir, "changed.mp4");
      writeFileSync(kept, readFileSync(changed));
      rmSync(join(f.dir, ".fv/frames"), { recursive: true });
      rmSync(changed);
      await f.render();
      const { maxDelta } = await imageDiff(await f.assemble(), kept, localExec);
      assert.ok(maxDelta <= 8, `${maxDelta}`);
    }),
  );

  test(
    "cancelled keeps its finished scenes, goes on after them and leaves nothing half made",
    onChip,
    (t) =>
      onGpu(t, async () => {
        const f = made("cancelled", { a: 0.2, b: 1 });
        f.scene("a", "beats/a/index.html");
        f.scene("b", "beats/b/index.html");
        f.put("beats/a/index.html", page("#204060"));
        f.put("beats/b/index.html", page("#0a5a3a", { holdFrom: 0.8 }));
        let job: string | undefined;
        let done = 0;
        // It stops near the end of the second scene, and is still at it whenever it is cancelled.
        while (!job) {
          const seen = await f.ask("all", { maxMs: 50 });
          assert.equal(seen.status, "pending", JSON.stringify(seen));
          if (seen.status !== "pending") return;
          done = seen.done;
          job = done === 1 && seen.progress > 0.55 ? seen.job : undefined;
        }
        await f.work.cancelJob(f.film, job);
        const ended = await settled(() => f.ask("all"));
        // The answer of the cancelled render, unless that was given before it ended.
        if (ended.status === "failed")
          assert.match(ended.misses[0]?.message ?? "", /beat b .*cancelled/);
        assert.deepEqual(browsersOf(tmp.dir), []);
        const video = (id: string) => join(f.dir, `.fv/frames/${id}/${FORMAT}.noindex/scene.mp4`);
        assert.equal(existsSync(video("a")), true);
        assert.equal(existsSync(video("b")), false);
        f.put("beats/b/index.html", page("#0a5a3a"));
        await f.render();
        assert.equal(existsSync(video("b")), true);
        assert.equal(f.drawn().filter((id) => id === "a").length, 1);
      }),
  );

  test(
    "gives a still of a moment and a scene that stops names itself and its second",
    onChip,
    (t) =>
      onGpu(t, async () => {
        const f = made("still", { a: 1 });
        f.scene("a", "beats/a/index.html");
        f.put("beats/a/index.html", page("#204060"));
        f.put("styleframes/plan.json", { moments: [{ id: "hook", beat: "a", t: 0.5, why: "it" }] });
        const { outputs } = await f.render("styleframes");
        assert.equal(outputs[0]?.path, `styleframes/hook/${FORMAT}.png`);
        const still = await frames(join(f.dir, `styleframes/hook/${FORMAT}.png`), [0]);
        const lit = [...Array(10).keys()].map(
          (k) => (still.read(0)[(16 * W + 16 + 32 * k) * 3] ?? 0) > 128,
        );
        still.close();
        assert.deepEqual(
          lit,
          [...Array(10).keys()].map((k) => Boolean((15 >> k) & 1)),
        );

        f.put(
          "beats/a/index.html",
          page("#204060").replace("const i =", "if (t > 0.6) nothing.here(); const i ="),
        );
        const stopped = await settled(() => f.ask("all"));
        assert.equal(stopped.status, "failed");
        assert.match(
          stopped.status === "failed" ? (stopped.misses[0]?.message ?? "") : "",
          /scene a: the page's script failed at second 0\.63 \(index\.html, line \d+\): ReferenceError: .*Mend the script$/,
        );
      }),
  );
});

describe("a film whose scenes share one page", () => {
  test("holds and loses no picture where a scene ends between two", onChip, (t) =>
    onGpu(t, async () => {
      // 30.3 pictures each: the film's clock gives the scenes 30, 31 and 30.
      const f = made("shared", { a: 1.01, b: 1.01, c: 1.01 });
      for (const [id, at] of [
        ["a", 0.5],
        ["b", 0.2],
        ["c", 0.4],
      ] as const) {
        f.scene(id, "page/index.html", [at]);
      }
      f.put("page/index.html", page("#204060", { times: true }));
      await f.click();
      const { outputs } = await f.render();
      assert.deepEqual(
        outputs.map((o) => o.frames),
        [30, 31, 30],
      );
      const mixed = await settled(() => f.work.mix(f.film, { film: f.dir }));
      assert.equal(mixed.status, "done", JSON.stringify(mixed));
      const { numbers, flashes } = await told(await f.assemble());
      assert.deepEqual(numbers, upTo(0, 91));
      // From the film's own times beside the page.
      assert.deepEqual(
        flashes,
        [0.5, 1.21, 2.42].map((s) => Math.round(s * 30)),
      );

      f.put("page/index.html", page("#803010"));
      const { note } = await f.render();
      assert.deepEqual(f.drawn(), ["a", "b", "c", "a", "b", "c"]);
      assert.match(
        note ?? "",
        /^scenes a, b and c are drawn by page\/index\.html, .* framevise cannot know which seconds/,
      );
    }),
  );
});
