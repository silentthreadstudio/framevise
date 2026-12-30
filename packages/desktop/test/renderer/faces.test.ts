/** Which picture stands for the step that the team is making. */
import { expect, test } from "bun:test";
import type { RoomFilmResponse } from "@framevise/spec";
import { facesOf } from "../../src/renderer/app/faces.ts";

const at = "2026-12-20T19:42:10.000Z";
const made = (work: object, stage = "looks") =>
  ({ film: "kite", stage, gates: [], work }) as unknown as RoomFilmResponse;
const picture = (path: string, seconds?: number) => ({
  ...{ path, kind: seconds ? "video" : "image", bytes: 9, w: 1080, h: 1920, at },
  ...(seconds ? { seconds } : {}),
});

test("the newest picture of the film comes before any other file, and the ones before it after it", () => {
  const files = [{ path: "tests/sheet.png", kind: "image", bytes: 9, at }];
  const pictures = [picture("tests/b.mp4", 8), picture("tests/a.png")];
  const detail = made({ files, pictures });
  expect(facesOf(detail, "looks")).toEqual([
    { path: "tests/b.mp4", revision: `s.${at}`, clip: { seconds: 8 } },
    { path: "tests/a.png", revision: `s.${at}` },
  ]);
  expect(facesOf(made({ files }), "looks").map(({ path }) => path)).toEqual(["tests/sheet.png"]);
  expect(facesOf(detail, "moment")).toEqual([]);
});
