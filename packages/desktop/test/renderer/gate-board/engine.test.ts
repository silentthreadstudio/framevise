/** The room's client against a real engine on a throwaway home, with a stand-in owner. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, enginePaths, writeRegistry } from "@framevise/engine/client";
import { readRoom } from "../../../src/main/room/handover.ts";
import { noteRequest } from "../../../src/renderer/features/gate-board/model.ts";
import { createRoomClient, type RoomClient } from "../../../src/renderer/shared/engine/index.ts";

const root = mkdtempSync(join(tmpdir(), "fv-room-"));
const home = join(root, "home");
const dir = join(root, "films", "toy");
let room: RoomClient;

beforeAll(async () => {
  mkdirSync(join(dir, "research"), { recursive: true });
  const fixture = "../../../../spec/test/fixtures/valid/beat-film/film.json";
  const film = JSON.parse(readFileSync(join(import.meta.dirname, fixture), "utf8"));
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...film, id: "toy" }));
  writeFileSync(join(dir, "research", "subject.md"), "the subject");
  const stage = {
    id: "research",
    agent: "a",
    skill: "s",
    refs: [],
    expects: ["research/"],
    allowedJobs: [],
    gate: "research",
  };
  writeRegistry([{ dir, definition: { mode: "film", stages: [stage] } }], home);
  const engine = await connect({ home });
  const options = [
    { id: "one", line: "The first" },
    { id: "two", line: "The second" },
  ];
  await engine.submit({ film: dir, step: "research", options });
  await engine.gateOpen({ film: dir, stage: "research" });
  const handover = readRoom(enginePaths(home));
  if (!handover) throw new Error("no handover");
  room = createRoomClient(handover);
}, 30_000);

afterAll(async () => {
  const { lock } = enginePaths(home);
  const { pid } = JSON.parse(readFileSync(lock, "utf8")) as { pid: number };
  process.kill(pid, "SIGTERM");
  const deadline = Date.now() + 5_000;
  while (readRoom(enginePaths(home)) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  rmSync(root, { recursive: true, force: true });
});

describe("the room client on a real engine", () => {
  test("lists the film, its gate and the submitted text", async () => {
    expect(await room.films()).toMatchObject([
      { film: "toy", stage: "research", gate: { gate_id: "toy.research" } },
    ]);
    expect((await room.text("toy", "research/subject.md")).text).toBe("the subject");
  });

  test("stores a region note in source pixels", async () => {
    const region = { x: 480, y: 540, w: 480, h: 270 };
    await room.note(
      noteRequest("toy", {
        key: "k",
        moment: "a",
        format: "16x9",
        time: 2,
        region,
        text: "too small",
      }),
    );
    const notes = readdirSync(join(dir, "notes")).map((name) =>
      JSON.parse(readFileSync(join(dir, "notes", name), "utf8")),
    );
    expect(notes).toMatchObject([{ where: { time: 2, format: "16x9", region } }]);
  });

  test("puts a decision with its pick in the journal", async () => {
    await room.decide("toy.research", { verdict: "approve", pick: "two" });
    expect((await room.film("toy")).decisions).toMatchObject([
      { gate_id: "toy.research", decision: { verdict: "approve", pick: "two" } },
    ]);
  });

  test("says why the engine refused", async () => {
    await expect(room.decide("toy.research", { verdict: "changes" })).rejects.toThrow(
      /not pending|done/,
    );
  });
});
