/** Events that come faster than a read answers must not leave the page behind. */
import { describe, expect, test } from "bun:test";
import { createReader } from "../../../src/renderer/shared/engine/reader.ts";
import { createRoomClient } from "../../../src/renderer/shared/engine/room.ts";
import { until } from "../../until.ts";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Slow reads of a counter: each answers only when the test lets it. */
function slow() {
  let value = 0;
  const shown: unknown[] = [];
  const waiting: (() => void)[] = [];
  const reader = createReader(
    async () => {
      const seen = value;
      await new Promise<void>((resolve) => waiting.push(resolve));
      return seen;
    },
    (answer) => shown.push("data" in answer ? answer.data : answer.error),
  );
  return {
    reader,
    shown,
    waiting,
    event() {
      value += 1;
      reader.ask();
    },
    async answer() {
      waiting.shift()?.();
      await turn();
    },
  };
}

describe("reading while events arrive", () => {
  test("shows each answer, however steadily events come", async () => {
    const source = slow();
    source.reader.ask();
    for (let i = 0; i < 5; i++) {
      // Two events land before each answer: the answer is still used.
      source.event();
      source.event();
      await source.answer();
      expect(source.shown).toHaveLength(i + 1);
    }
  });

  test("reads once more after the newest event, and no more", async () => {
    const source = slow();
    source.reader.ask();
    for (let i = 0; i < 9; i++) source.event();
    expect(source.waiting).toHaveLength(1);
    await source.answer();
    await source.answer();
    expect(source.shown).toEqual([0, 9]);
    expect(source.waiting).toHaveLength(0);
  });

  test("drops an answer that arrives after it was closed", async () => {
    const source = slow();
    source.reader.ask();
    source.event();
    source.reader.close();
    await source.answer();
    source.reader.ask();
    expect(source.shown).toEqual([]);
    expect(source.waiting).toHaveLength(0);
  });
});

describe("a read that never answers", () => {
  const handover = { origin: "http://127.0.0.1:1", token: "t" };
  const films = () => Response.json({ films: [] });

  test("gives up, so the next one runs", async () => {
    let calls = 0;
    // The first request is never answered and takes no notice of being given up on.
    const fetcher = () => (calls++ ? Promise.resolve(films()) : new Promise<Response>(() => {}));
    const client = createRoomClient(handover, fetcher, 20);
    const shown: unknown[] = [];
    const reader = createReader(
      () => client.films(),
      (answer) => shown.push("data" in answer ? answer.data : (answer.error as Error).message),
    );
    reader.ask();
    reader.ask();
    await until(() => shown.length === 2);
    expect(shown).toEqual(["the engine did not answer", []]);
  });

  test("gives up on a body that stops arriving", async () => {
    const stuck = async () => new Response(new ReadableStream({ start() {} }));
    const client = createRoomClient(handover, stuck, 20);
    await expect(client.bytes("f", "a.png")).rejects.toThrow("did not answer");
    await expect(client.text("f", "a.md")).rejects.toThrow("did not answer");
  });
});

describe("a timeline", () => {
  test("is asked for by the video's path, encoded", async () => {
    const urls: string[] = [];
    const fetcher = async (url: string) => {
      urls.push(url);
      return Response.json("making");
    };
    const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" }, fetcher);
    expect(await client.timeline("toy", "film/a b.mp4")).toBe("making");
    expect(urls).toEqual(["http://127.0.0.1:1/room/v0/timeline/toy/film/a%20b.mp4?token=t"]);
  });

  test("gives the sheet of small pictures as a whole address", async () => {
    const url = "/room/v0/timeline/toy/a.mp4?sheet=v1";
    const pictures = { url, w: 160, h: 200, columns: 1, times: [0] };
    const fetcher = async () => Response.json({ seconds: 1, lanes: [], pictures });
    const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" }, fetcher);
    expect(await client.timeline("toy", "a.mp4")).toMatchObject({
      pictures: { url: `http://127.0.0.1:1${url}&token=t` },
    });
  });
});
