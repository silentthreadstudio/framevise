import { describe, expect, test } from "bun:test";
import type { RoomSubmission } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { Notices } from "../../../src/renderer/shared/review/Notices.tsx";

const files = [{ path: "film/renders/tide-9x16.mp4", kind: "video" as const, bytes: 1 }];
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

describe("what moved since the grey film", () => {
  test("is listed, and says what it does not compare", () => {
    const moved = ["scene 3 is 0.4 s longer", "beats/b1/move.js changed"];
    const html = shown({ files, truncated: false, moved });
    expect(html).toContain("<strong>Moved since the grey film:</strong>");
    expect(html).toContain("<li>scene 3 is 0.4 s longer</li><li>beats/b1/move.js changed</li>");
    expect(html).toContain("not the picture");
  });

  test("is not spoken of when nothing moved", () => {
    expect(shown({ files, truncated: false })).not.toContain("Moved since");
  });
});
