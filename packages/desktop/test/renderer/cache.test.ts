import { describe, expect, test } from "bun:test";
import type { Gate } from "@framevise/spec";
import {
  createEngineCache,
  createFakeEngine,
  type EngineClient,
} from "../../src/renderer/shared/engine/index.ts";

const pending: Gate = { gate_id: "g1", stage: "look", status: "pending" };
const skipped: Gate = { gate_id: "g1", stage: "look", status: "skipped", reason: "lab" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the engine cache", () => {
  test("loads a gate on first subscribe and again when it changes", async () => {
    const engine = createFakeEngine([pending]);
    const cache = createEngineCache(engine);
    cache.subscribe("g1", () => {});
    expect(cache.gate("g1")).toEqual({ state: "loading" });
    await settle();
    expect(cache.gate("g1")).toEqual({ state: "ready", gate: pending });
    engine.put(skipped);
    await settle();
    expect(cache.gate("g1")).toEqual({ state: "ready", gate: skipped });
  });

  test("tells only the subscribers of the gate that changed", async () => {
    const engine = createFakeEngine([pending]);
    const cache = createEngineCache(engine);
    let mine = 0;
    let other = 0;
    cache.subscribe("g1", () => mine++);
    cache.subscribe("g2", () => other++);
    await settle();
    engine.put(skipped);
    await settle();
    expect([mine, other]).toEqual([2, 1]);
  });

  test("keeps the newest answer when an older one arrives late", async () => {
    const answers: Array<(gate: Gate) => void> = [];
    let changed: (gateId: string) => void = () => {};
    const client: EngineClient = {
      gate: () => new Promise((resolve) => answers.push(resolve)),
      watch(listener) {
        changed = listener;
        return () => {};
      },
    };
    const cache = createEngineCache(client);
    cache.subscribe("g1", () => {});
    changed("g1");
    answers[1]?.(skipped);
    answers[0]?.(pending);
    await settle();
    expect(cache.gate("g1")).toEqual({ state: "ready", gate: skipped });
  });

  test("reports a failed load", async () => {
    const cache = createEngineCache({
      gate: () => Promise.reject(new Error("refused")),
      watch: () => () => {},
    });
    cache.subscribe("g1", () => {});
    await settle();
    expect(cache.gate("g1")).toEqual({ state: "failed", message: "refused" });
  });

  test("stops listening to the engine once closed", async () => {
    const engine = createFakeEngine([pending]);
    const cache = createEngineCache(engine);
    cache.subscribe("g1", () => {});
    await settle();
    cache.close();
    engine.put(skipped);
    await settle();
    expect(cache.gate("g1")).toEqual({ state: "ready", gate: pending });
  });
});
