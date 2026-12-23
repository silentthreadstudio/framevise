/** `asset/add` over the engine's socket, and what the assets warn a check of. */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import type { CheckAnswer } from "@framevise/spec";
import { type EngineClient, EngineError, writeRegistry } from "../../src/client/index.ts";
import { readFilm } from "../../src/film/read.ts";
import { placeEffects } from "../../src/media/mix.ts";
import { soundOf } from "../../src/media/sound.ts";
import { synthesize, wav } from "../../src/media/synth.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/spawning.ts";
import { toy } from "../process/toy.ts";
import { type Home, reach, withHome } from "./helpers.ts";

const BEEP = wav(synthesize({ recipe: "knock", f0: 500 }, 1));

/** A registered film of one authored beat, `name`, whose effects are the assets `sfx`. */
function authored(root: string, name: string, sfx: string[] = []): string {
  const dir = join(root, "films", name);
  mkdirSync(join(dir, "beats/b1"), { recursive: true });
  const spec = {
    ...film([beatRef("b1", 2)], { formats: ["16x9"], driver: { kind: "authored" } }),
    id: name,
  };
  writeFileSync(join(dir, "film.json"), JSON.stringify(spec));
  const effects = sfx.map((asset, i) => ({
    id: `e${i}`,
    at: { t: 0.2 + i * 0.5 },
    asset,
    gainDb: -6,
    kind: "action" as const,
    what: asset,
  }));
  writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify(beat("b1", { sfx: effects })));
  return dir;
}

async function withFilms(
  fn: (client: EngineClient, films: { one: string; two: string }, h: Home) => Promise<void>,
): Promise<void> {
  await withHome(async (h) => {
    const one = authored(h.root, "one", ["beep", "synth-tick"]);
    const two = authored(h.root, "two");
    writeRegistry(
      [h.film, one, two].map((dir) => ({ dir, definition: toy() })),
      h.home,
    );
    writeFileSync(join(h.root, "beep.wav"), BEEP);
    await fn(await reach({ home: h.home }), { one, two }, h);
  });
}

async function checked(client: EngineClient, dir: string) {
  let answer: CheckAnswer = await client.check({ film: dir, kind: "cue-range" });
  while (answer.status === "pending") {
    answer = await client.check({ film: dir, kind: "cue-range", run: answer.run });
  }
  return answer;
}

describe("asset/add", () => {
  test("gives a film's beat an added wav and an added effect to mix", () =>
    withFilms(async (client, { one }, { root }) => {
      const file = join(root, "beep.wav");
      const added = await client.assetAdd({ film: one, file, id: "beep", capability: "sfx" });
      assert.equal(added.film, "one");
      await client.assetAdd({ film: one, synth: "tick" });
      const sound = await soundOf(readFilm(one), "b1", "16x9");
      assert.deepEqual(
        sound.assets.map((a) => a.id),
        ["beep", "synth-tick"],
      );
      assert.ok(sound.plan);
      const placed = await placeEffects({ ...sound.plan, outDir: join(one, ".fv/out") });
      assert.deepEqual(
        placed.map((e) => e.id),
        ["e0", "e1"],
      );
    }));

  test("works at a film's first step, and refuses in words", () =>
    withFilms(async (client, _, { root, film: toyFilm }) => {
      assert.equal((await client.status({ film: toyFilm })).stage, "research");
      const request = {
        film: toyFilm,
        file: join(root, "beep.wav"),
        id: "beep",
        capability: "music",
      } as const;
      await client.assetAdd(request);
      for (const bad of [request, { ...request, id: "No Slug" }]) {
        await assert.rejects(client.assetAdd(bad), (e) => {
          assert.ok(e instanceof EngineError, String(e));
          assert.equal(e.body.error, "validation");
          return true;
        });
      }
    }));
});

describe("a check's warnings about assets", () => {
  test("name a sound that another film holds too, and fail nothing", () =>
    withFilms(async (client, { one, two }, { root }) => {
      const file = join(root, "beep.wav");
      await client.assetAdd({ film: one, file, id: "beep", capability: "sfx" });
      await client.assetAdd({ film: one, synth: "tick" });
      await client.assetAdd({ film: two, synth: "tick" });
      const alone = await checked(client, one);
      assert.equal(alone.warnings, undefined);
      await client.assetAdd({ film: two, file, id: "theirs", capability: "music" });
      const shared = await checked(client, one);
      assert.equal(shared.warnings?.length, 1, String(shared.warnings));
      assert.match(
        shared.warnings?.[0] ?? "",
        /the sound "beep" \(sound\/beep-\w+\.wav\) of film one is also in film two, as "theirs"/,
      );
      assert.deepEqual(
        [shared.failed, shared.verdict, shared.passed],
        [alone.failed, alone.verdict, alone.passed],
      );
    }));

  test("name an added file that was edited or removed, by its hash", () =>
    withFilms(async (client, { one }, { root }) => {
      const file = join(root, "beep.wav");
      // The longest id, so the warning is a long line: both hashes must still be whole.
      const id = "b".repeat(64);
      const { asset } = await client.assetAdd({ film: one, file, id, capability: "sfx" });
      await client.assetAdd({ film: one, synth: "tick" });
      const [{ path, sha256 } = { path: "", sha256: "" }] = asset.files;
      appendFileSync(join(one, path), "x");
      const edited = await checked(client, one);
      assert.equal(edited.warnings?.length, 1);
      assert.ok(edited.warnings?.[0]?.includes(`${path} (asset "${id}") is not the file`));
      assert.ok(edited.warnings?.[0]?.includes(sha256));
      assert.equal(edited.failed, 0);
      rmSync(join(one, path));
      const gone = await checked(client, one);
      assert.match(gone.warnings?.[0] ?? "", /asset "b+"\) is missing/);
    }));
});
