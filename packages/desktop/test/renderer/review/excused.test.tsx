import { describe, expect, test } from "bun:test";
import { EXCUSED_WARNING, type RoomExcused, UNLISTED_WARNING } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import {
  describedBy,
  EXCUSED_ID,
  ExcusedScenes,
  ExcusedWarning,
} from "../../../src/renderer/shared/review/Excused.tsx";

const area = {
  scene: "b1",
  name: "The phone",
  format: "9x16" as const,
  where: "lower left, about a quarter of the picture",
  reason: "<script>a drawn screen</script>",
  wide: false,
  box: { x: 0, y: 0, w: 9, h: 9 },
};
const shown = (excused: RoomExcused | undefined) =>
  renderToStaticMarkup(
    <>
      <ExcusedScenes excused={excused} />
      <ExcusedWarning excused={excused} />
    </>,
  );

describe("where small text is not checked", () => {
  test("says nothing when there is nothing", () => {
    expect(shown(undefined)).toBe("");
  });

  test("is one closed line per scene that opens to its areas, with no warning", () => {
    const html = shown({ areas: [area] });
    expect(html).toContain("<summary>The phone: small text was not checked in one area</summary>");
    expect(html).not.toContain("<details open");
    expect(html).toContain("Tall 9:16, lower left, about a quarter of the picture.");
    expect(html).not.toContain(EXCUSED_WARNING);
    // The agent's words are words.
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;a drawn screen");
  });

  test("warns of a wide area", () => {
    const html = shown({ areas: [{ ...area, wide: true }], wide: true });
    expect(html).toContain(`<strong>${EXCUSED_WARNING}</strong>`);
    expect(html).toContain("notice bad excused-wide");
  });

  test("warns of scenes it cannot list, and Approve is described by the warning", () => {
    const excused: RoomExcused = { areas: [], changed: ["The phone"] };
    const html = shown(excused);
    expect(html).toContain(`<strong>${UNLISTED_WARNING}</strong>`);
    expect(html).toContain("notice bad excused-wide");
    expect(describedBy("why-not", excused)).toBe(`why-not ${EXCUSED_ID}`);
    expect(describedBy("why-not", { areas: [area] })).toBe("why-not");
  });
});
