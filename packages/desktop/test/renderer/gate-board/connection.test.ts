import { describe, expect, test } from "bun:test";
import { createConnection, type EventStream } from "../../../src/renderer/shared/engine/index.ts";
import { until } from "../../until.ts";

describe("the connection to the engine", () => {
  test("finds an engine started later, and finds it again after it stops", async () => {
    let running = false;
    const streams: EventStream[] = [];
    const connection = createConnection({
      bridge: { room: async () => (running ? { origin: "http://127.0.0.1:1", token: "t" } : null) },
      events: () => {
        const stream: EventStream = { onopen: null, onmessage: null, onerror: null, close() {} };
        streams.push(stream);
        return stream;
      },
      retryMs: 1,
    });
    const heard: string[] = [];
    connection.onEvent((event) => heard.push(event.film));
    await until(() => connection.current().status === "offline");

    running = true;
    await until(() => streams.length === 1);
    streams[0]?.onopen?.();
    expect(connection.current()).toMatchObject({ status: "online", epoch: 1 });
    const gate = { gate_id: "f.look", stage: "look", status: "pending" };
    streams[0]?.onmessage?.({ data: JSON.stringify({ type: "gate", film: "f", seq: 1, gate }) });
    streams[0]?.onmessage?.({ data: "not json" });
    expect(heard).toEqual(["f"]);

    running = false;
    streams[0]?.onerror?.();
    expect(connection.current().status).toBe("offline");
    running = true;
    await until(() => streams.length === 2);
    streams.at(-1)?.onopen?.();
    expect(connection.current()).toMatchObject({ status: "online", epoch: 2 });
    connection.close();
  });
});
