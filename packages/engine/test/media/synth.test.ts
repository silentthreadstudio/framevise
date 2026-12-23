import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { Asset } from "@framevise/spec";
import { peakOffset, probe } from "../../src/media/measure.ts";
import { parseRecipe, renderSynthAssets, synthesize, wav } from "../../src/media/synth.ts";
import { test } from "../helpers/deadline.ts";
import { scratch } from "./fixtures.ts";

const tmp = scratch();
after(tmp.cleanup);

const peak = (s: Float64Array) => s.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe("synthesize", () => {
  test("a tick is 50 ms and a knock 280 ms, at 48 kHz, peaking at 1 at most", () => {
    const tick = synthesize({ recipe: "tick" });
    const knock = synthesize({ recipe: "knock", f0: 392 });
    assert.equal(tick.length, 2400);
    assert.equal(knock.length, 13440);
    assert.ok(peak(tick) <= 1 && peak(tick) > 0.5);
    assert.ok(Math.abs(peak(knock) - 1) < 1e-9);
  });

  test("a swish lasts its dur, 0.3 s by default", () => {
    assert.equal(synthesize({ recipe: "swish" }).length, 14400);
    assert.equal(synthesize({ recipe: "swish", dur: 0.5 }).length, 24000);
  });

  test("the same recipe and seed give the same samples; another seed changes the noise", () => {
    const a = synthesize({ recipe: "swish" }, 7);
    assert.deepEqual(synthesize({ recipe: "swish" }, 7), a);
    assert.notDeepEqual(synthesize({ recipe: "swish" }, 8), a);
  });
});

test("a recipe without a new field renders the bytes it always did", () => {
  const pinned = [
    [{ recipe: "tick" }, "8855a71b0049a7a91d8c2666c24e37d8fff96e00f59889da88c307acc5fd38e9"],
    [
      { recipe: "knock", f0: 392 },
      "71b6fc266e81e7fd78d5582cc16f33cc7bf9affd89c65ef0f3c6bf8633ade726",
    ],
    [{ recipe: "swish" }, "8f7e725c1ef3ca7b0f50763012dcc2fd438771a7ae73cd5d8a118c8ddacc5a99"],
  ] as const;
  for (const [recipe, sha256] of pinned) {
    const bytes = wav(synthesize(parseRecipe(recipe), 7));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, recipe.recipe);
  }
});

test("a tick's f0 is its pitch", () => {
  const tick = synthesize({ recipe: "tick" });
  assert.deepEqual(synthesize({ recipe: "tick", f0: 2600 }), tick);
  assert.notDeepEqual(synthesize({ recipe: "tick", f0: 2601 }), tick);
  assert.deepEqual(parseRecipe({ recipe: "tick", f0: 2400 }), { recipe: "tick", f0: 2400 });
  assert.throws(() => parseRecipe({ recipe: "tick", f0: 0 }), /synth params/);
});

test("parseRecipe reads the three recipes and refuses anything else", () => {
  assert.deepEqual(parseRecipe({ recipe: "tick" }), { recipe: "tick" });
  assert.deepEqual(parseRecipe({ recipe: "knock", f0: 440 }), { recipe: "knock", f0: 440 });
  assert.deepEqual(parseRecipe({ recipe: "swish", dur: 0.4 }), { recipe: "swish", dur: 0.4 });
  for (const bad of [
    undefined,
    {},
    { recipe: "knock" },
    { recipe: "swish", dur: 0 },
    { recipe: "pluck" },
  ]) {
    assert.throws(() => parseRecipe(bad), /synth params/);
  }
});

test("wav writes 24-bit mono PCM that ffprobe reads back", async () => {
  const bytes = wav(new Float64Array(4800).fill(0.5));
  assert.equal(bytes.length, 44 + 4800 * 3);
  const path = join(tmp.dir, "half.wav");
  writeFileSync(path, bytes);
  const p = await probe(path);
  assert.deepEqual(p.audio, { sampleRate: 48000, channels: 1 });
  assert.ok(Math.abs(p.duration - 0.1) < 1e-3);
});

describe("renderSynthAssets", () => {
  type Made = Pick<Asset, "capability" | "provider">;
  const SYNTH: Made = { capability: "sfx", provider: "framevise" };
  const row = (id: string, made: Made, params?: unknown): Asset => ({
    id,
    kind: "audio",
    files: [{ path: `assets/sfx/${id}.wav`, sha256: "0".repeat(64) }],
    tool: "framevise-synth",
    ...made,
    seed: 3,
    ...(params === undefined ? {} : { params }),
    cost: { credits: 0 },
    licence: { id: "CC0-1.0", commercial: "yes" },
    made: { at: "2026-12-19T00:00:00Z" },
  });

  test("writes each synth asset at its path in the film folder; other assets are left alone", async () => {
    const out = renderSynthAssets(
      [
        row("knock-a4", SYNTH, { recipe: "knock", f0: 440 }),
        row("take", { capability: "voice", provider: "tts" }),
        row("whoosh", { capability: "sfx", provider: "elevenlabs" }),
      ],
      tmp.dir,
    );
    assert.deepEqual(
      out.map((r) => r.id),
      ["knock-a4"],
    );
    const path = join(tmp.dir, "assets/sfx/knock-a4.wav");
    assert.equal(out[0]?.path, path);
    assert.ok(Math.abs((await probe(path)).duration - 0.28) < 1e-3);
    // The knock's strike is its loudest moment, in its first few milliseconds.
    assert.ok((await peakOffset(path)) < 0.02);
  });

  test("renders the same bytes every time, so the manifest's hash holds", () => {
    const asset = row("swish", SYNTH, { recipe: "swish", dur: 0.3 });
    const first = renderSynthAssets([asset], tmp.dir)[0];
    const bytes = readFileSync(join(tmp.dir, "assets/sfx/swish.wav"));
    const second = renderSynthAssets([asset], tmp.dir)[0];
    assert.equal(second?.sha256, first?.sha256);
    assert.deepEqual(readFileSync(join(tmp.dir, "assets/sfx/swish.wav")), bytes);
  });

  test("refuses a path outside the film folder and writes nothing", () => {
    const film = join(tmp.dir, "film");
    for (const path of ["../escape.wav", "/tmp/fv-escape.wav", "assets/../../escape.wav", "."]) {
      const asset = {
        ...row("out", SYNTH, { recipe: "tick" }),
        files: [{ path, sha256: "0".repeat(64) }],
      };
      assert.throws(() => renderSynthAssets([asset], film), /out: .* is outside the film folder/);
    }
    assert.equal(existsSync(join(tmp.dir, "escape.wav")), false);
  });

  test("checks the whole list before writing: one bad asset, nothing written", () => {
    const film = join(tmp.dir, "film-list");
    const bad = {
      ...row("out", SYNTH, { recipe: "tick" }),
      files: [{ path: "../x.wav", sha256: "0".repeat(64) }],
    };
    assert.throws(
      () => renderSynthAssets([row("first", SYNTH, { recipe: "tick" }), bad], film),
      /out: \.\.\/x\.wav is outside the film folder/,
    );
    assert.equal(existsSync(join(film, "assets/sfx/first.wav")), false);
    assert.throws(
      () =>
        renderSynthAssets(
          [row("ok", SYNTH, { recipe: "tick" }), row("odd", SYNTH, { recipe: "bell" })],
          film,
        ),
      /odd/,
    );
    assert.equal(existsSync(join(film, "assets/sfx/ok.wav")), false);
  });

  test("allows a file name that starts with two dots", () => {
    const film = join(tmp.dir, "film-dots");
    const asset = {
      ...row("dots", SYNTH, { recipe: "tick" }),
      files: [{ path: "audio/..tick.wav", sha256: "0".repeat(64) }],
    };
    const [out] = renderSynthAssets([asset], film);
    assert.equal(out?.path, join(film, "audio/..tick.wav"));
    assert.ok(existsSync(join(film, "audio/..tick.wav")));
  });

  test("names the asset whose params are not a recipe", () => {
    assert.throws(() => renderSynthAssets([row("odd", SYNTH, { recipe: "bell" })], tmp.dir), /odd/);
  });
});
