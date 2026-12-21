import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "../../src/renderer/app/App.tsx";
import { EngineStatus } from "../../src/renderer/features/engine-status/index.ts";
import { createGateRoute } from "../../src/renderer/features/gate-link/index.ts";
import {
  createEngineCache,
  EngineProvider,
  offlineEngine,
} from "../../src/renderer/shared/engine/index.ts";

function bridge() {
  let listener: (gateId: string) => void = () => {};
  return {
    onGate(next: (gateId: string) => void) {
      listener = next;
      return () => {};
    },
    send: (gateId: string) => listener(gateId),
  };
}

const shell = (route: ReturnType<typeof createGateRoute>) =>
  renderToStaticMarkup(
    <EngineProvider cache={createEngineCache(offlineEngine)}>
      <App route={route} room={Promise.resolve(null)} />
    </EngineProvider>,
  );

describe("the app shell", () => {
  test("renders with no gate open", () => {
    const html = shell(createGateRoute(bridge()));
    expect(html).toContain("framevise");
    expect(html).toContain("No gate open");
  });

  test("shows a gate id that arrived before it rendered", () => {
    const native = bridge();
    const route = createGateRoute(native);
    native.send("42");
    expect(shell(route)).toContain("Gate 42");
  });

  test("tells subscribers about each routed gate until they leave", () => {
    const native = bridge();
    const route = createGateRoute(native);
    const seen: Array<string | null> = [];
    const leave = route.subscribe(() => seen.push(route.current()));
    native.send("1");
    native.send("2");
    leave();
    native.send("3");
    expect(seen).toEqual(["1", "2"]);
  });

  test("shows the engine's origin and never its token", () => {
    const html = renderToStaticMarkup(
      <EngineStatus room={{ origin: "http://127.0.0.1:4100", token: "s3cret" }} />,
    );
    expect(html).toContain("http://127.0.0.1:4100");
    expect(html).not.toContain("s3cret");
    expect(renderToStaticMarkup(<EngineStatus room={null} />)).toContain("Not running");
  });
});
