import { expect, test } from "bun:test";
import type { RoomFilmResponse, RoomHelper } from "@framevise/spec";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Question } from "../../../src/renderer/features/steps/explore/Question.tsx";
import { placesOf } from "../../../src/renderer/features/steps/explore/questions.ts";
import type { Thing } from "../../../src/renderer/features/steps/explore/things.ts";
import { createRoomClient } from "../../../src/renderer/shared/engine/index.ts";
import { films } from "./app/film.ts";

const detail = films().find(({ slug }) => slug === "looking")?.answer as RoomFilmResponse;
const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" });
const QUESTION = "Does it look good to eat?";
const helper = (question: string, task: string): RoomHelper => ({
  ...{ id: task, agent: "fv-animator", task, question },
  ...{ since: "2026-12-20T19:42:10.000Z", state: "working" },
});
const picture = (id: string, w: number, h: number): Thing => ({
  ...{ id, kind: "test", title: id, version: "0", found: true, first: { kind: "test", files: 1 } },
  files: [{ path: `${id}.png`, kind: "image", w, h } as Thing["files"][number]],
});

function read(things: readonly Thing[], helpers: readonly RoomHelper[], answer?: string) {
  const finds = things.map(({ id }) => id);
  const [asked] = placesOf(things, [{ question: QUESTION, finds, ...(answer ? { answer } : {}) }]);
  if (!asked) throw new Error("no question");
  return renderToStaticMarkup(
    <Question
      {...{ asked, things, helpers, working: true, away: false, sample: "Bread" }}
      detail={{ ...detail, work: { director: "working", files: [], helpers: [...helpers] } }}
      source={{ client, film: "bread", revision: "0", report: () => {}, loads: new Map() }}
      fresh={new Set()}
      selected={undefined}
      comments={new Map()}
      heading={createRef()}
      onOpen={() => {}}
      above={null}
    />,
  );
}

test("before the first find nothing was found out, and those who look for it are there", () => {
  const others = [helper(QUESTION, "Bakes one"), helper("Which song?", "Listens")];
  const html = read([], others, "Being tried now.");
  expect(html).toContain("Being looked into: ");
  expect(html).not.toContain("found out");
  expect(html).toContain("Bakes one");
  expect(html).not.toContain("Listens");
  expect(read([picture("a", 1600, 900)], others, "Yes.")).toContain("The team found out: ");
});

test("a card takes the shape of its picture, and a few finds stand beside the words", () => {
  const upright = read([picture("a", 1080, 1350)], []);
  expect(upright).toContain("--ratio:0.8");
  expect(upright).toContain('data-few=""');
  const wide = [1, 2, 3].map((n) => picture(`w${n}`, 1920, 1080));
  expect(read(wide, [])).not.toContain("data-few");
});
