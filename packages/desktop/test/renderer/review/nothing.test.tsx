import { describe, expect, test } from "bun:test";
import type { RoomSubmission } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { Notices } from "../../../src/renderer/shared/review/Notices.tsx";

const shown = (submission: RoomSubmission) =>
  renderToStaticMarkup(
    <Notices
      online
      stale={undefined}
      staleReads={undefined}
      reopened={false}
      lastAsked={undefined}
      notes={[]}
      where={() => undefined}
      onReread={undefined}
      submission={submission}
    />,
  );

describe("a gate with nothing listed", () => {
  test("says so when nothing lies there", () => {
    const html = shown({ files: [], truncated: false });
    expect(html).toContain("No submitted files are on disk for this stage.");
  });

  test("does not say a file is missing when one lies there that framevise did not make", () => {
    const html = shown({ files: [], truncated: false, material: "a-digest" });
    expect(html).not.toContain("No submitted files are on disk");
    expect(html).toContain(
      "framevise has no video of its own to show here. Ask for changes, and the agent makes it again.",
    );
  });
});
