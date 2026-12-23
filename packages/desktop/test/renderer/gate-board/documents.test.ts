import { expect, test } from "bun:test";
import { headed } from "../../../src/renderer/shared/review/Files.tsx";
import { noteWords } from "../../../src/renderer/shared/review/model.ts";

test("a document's own first heading heads its sheet, once", () => {
  expect(headed("\n# References\n\nA shadow.\n", "References")).toEqual({
    heading: "References",
    body: "\nA shadow.\n",
  });
  expect(headed("A shadow.\n# Later\n", "The subject")).toEqual({
    heading: "The subject",
    body: "A shadow.\n# Later\n",
  });
});

test("a note on a still names its picture, never the id it was sent with", () => {
  const moments = [{ id: "quay" }, { id: "first-bell" }];
  expect(noteWords("first-bell: Make it wetter.", moments)).toEqual({
    picture: "Picture 2",
    text: "Make it wetter.",
  });
  expect(noteWords("gone-moment: Too dark.", moments)).toEqual({ text: "Too dark." });
  expect(noteWords("Note: keep it.", moments)).toEqual({ text: "Note: keep it." });
  expect(noteWords("tip: keep it.", undefined)).toEqual({ text: "tip: keep it." });
});
