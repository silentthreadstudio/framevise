import { describe, expect, test } from "bun:test";
import type { RoomGate } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { Room } from "../../../src/renderer/features/screening/ScreeningRoom.tsx";
import { createConnection, createRoomClient } from "../../../src/renderer/shared/engine/index.ts";

const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" });
const connection = createConnection({ bridge: { room: async () => null } });
const readable = { fps: 25, formats: { "9x16": { w: 1080, h: 1920 } } };

/** The screening room of a gate whose submission the engine says moved. */
function room(gate: "beat" | "film", film: typeof readable | "unreadable", listed: boolean) {
  const path = gate === "film" ? "film/renders/tide-9x16.mp4" : "beats/b1/renders/b1-9x16.mp4";
  const row: RoomGate = {
    gate: { gate_id: `tide.${gate}`, stage: gate, status: "pending" },
    submission: {
      files: listed ? [{ path, kind: "video", bytes: 10 }] : [],
      truncated: false,
      moved: ["scene 3 is 0.4 s longer"],
    },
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
      reading={{ detail, film }}
      row={row}
      client={client}
      online
      version="1.0.0"
      reopened={0}
      onReread={() => {}}
      onRetry={() => {}}
    />,
  );
}

describe("the screening room after the owner's notes let the film move", () => {
  for (const gate of ["beat", "film"] as const) {
    test(`lists what moved at the ${gate}`, () => {
      const html = room(gate, readable, true);
      expect(html).toContain("Moved since the grey film:");
      expect(html).toContain("<li>scene 3 is 0.4 s longer</li>");
    });
  }

  test("lists it with film.json unread too", () => {
    expect(room("beat", "unreadable", true)).toContain("<li>scene 3 is 0.4 s longer</li>");
    expect(room("film", "unreadable", false)).toContain("<li>scene 3 is 0.4 s longer</li>");
  });
});
