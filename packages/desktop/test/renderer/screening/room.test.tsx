import { expect, test } from "bun:test";
import type { RoomFile, RoomGate } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { readScreening } from "../../../src/renderer/features/screening/load.ts";
import { Room } from "../../../src/renderer/features/screening/ScreeningRoom.tsx";
import {
  createConnection,
  createRoomClient,
  type RoomClient,
} from "../../../src/renderer/shared/engine/index.ts";

const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" });
const connection = createConnection({
  bridge: { room: async () => null },
});

/** The room as it opens on a gate whose film.json could not be read. */
const unread = (gate: "beat" | "film", files: RoomFile[]) => {
  const row: RoomGate = {
    gate: { gate_id: `tide.${gate}`, stage: gate, status: "pending" },
    submission: { files, truncated: false },
  };
  const detail = {
    film: "tide",
    mode: "film" as const,
    stage: gate,
    gates: [row],
    decisions: [],
    notes: [],
    jobs: [],
  };
  return renderToStaticMarkup(
    <Room
      gateId={`tide.${gate}`}
      gate={gate}
      connection={connection}
      onOpen={() => {}}
      reading={{ detail, film: "unreadable", silent: true }}
      row={row}
      client={client}
      online
      version="1.0.0"
      reopened={0}
      onReread={() => {}}
      onRetry={() => {}}
    />,
  );
};

test("with film.json unread it is never said that there is nothing to approve", () => {
  const render: RoomFile = { path: "beats/b1/renders/b1-16x9.mp4", kind: "video", bytes: 10 };
  expect(unread("beat", [render])).not.toContain("No submitted files");
  // The engine lists no file for the film stage, so whether any is there is not known.
  expect(unread("film", [])).not.toContain("No submitted files");
  // A beat gate with nothing submitted has nothing to approve, whatever film.json says.
  expect(unread("beat", [])).toContain("No submitted files");
});

test("a new film's gate plays no file the engine does not list, and says there is none", async () => {
  const gate = { gate_id: "tide.film", stage: "film", status: "pending" as const };
  const row: RoomGate = { gate, submission: { files: [], truncated: false } };
  const formats = { "9x16": { w: 1080, h: 1920 } };
  const unlisted = {
    film: async () => ({
      film: "tide",
      mode: "film" as const,
      stage: "film",
      gates: [row],
      decisions: [],
      notes: [],
      jobs: [],
    }),
    text: async () => ({ text: JSON.stringify({ fps: 25, formats }), cut: false }),
    mediaUrl: (_: string, path: string) => path,
  } as unknown as RoomClient;
  // A file lies where the render goes: its size can be read, and it is still not played.
  const reading = await readScreening(unlisted, "tide", "tide.film", "film", async () => 7);
  const [shown] = reading.detail.gates;
  expect(shown?.submission?.files.map((f) => f.path)).toEqual(["film.json"]);
  const page = renderToStaticMarkup(
    <Room
      gateId="tide.film"
      gate="film"
      connection={connection}
      onOpen={() => {}}
      reading={reading}
      row={shown as RoomGate}
      client={client}
      online
      version="1.0.0"
      reopened={0}
      onReread={() => {}}
      onRetry={() => {}}
    />,
  );
  expect(page).toContain("There is no film to watch for this gate.");
  expect(page).not.toContain('aria-label="Player"');
  // Nothing to play or step through is drawn, and the approval waits.
  expect(page).not.toContain('class="controls');
  expect(page).not.toContain("<video");
  expect(page).toMatch(/<button[^>]*disabled[^>]*>(<[^>]+>)*Approve/);
});
