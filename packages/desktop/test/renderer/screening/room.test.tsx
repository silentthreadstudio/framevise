import { expect, test } from "bun:test";
import type { RoomFile, RoomGate } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { Room } from "../../../src/renderer/features/screening/ScreeningRoom.tsx";
import { createConnection, createRoomClient } from "../../../src/renderer/shared/engine/index.ts";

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
