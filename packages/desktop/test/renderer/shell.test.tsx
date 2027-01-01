import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { App, titleOf } from "../../src/renderer/app/App.tsx";
import { createRoute } from "../../src/renderer/app/route.ts";
import { createConnection } from "../../src/renderer/shared/engine/index.ts";

function harness(hash = "") {
  let listener: (gateId: string) => void = () => {};
  const page = {
    location: { hash },
    history: {
      replaceState: (_data: unknown, _unused: string, url: string) => {
        page.location.hash = url;
      },
    },
  };
  const bridge = {
    onGate(next: (gateId: string) => void) {
      listener = next;
      return () => {};
    },
    room: async () => null,
    onCommand: () => () => {},
    setMenu: () => {},
    startEngine: async () => ({ failed: "No." }),
    setup: () => new Promise<never>(() => {}),
    export: async () => null,
    onExport: () => () => {},
    update: async () => null,
    onUpdate: () => () => {},
  };
  return { page, bridge, send: (gateId: string) => listener(gateId) };
}

const shell = ({ bridge, page }: ReturnType<typeof harness>) => {
  const connection = createConnection({ bridge });
  const html = renderToStaticMarkup(
    <App route={createRoute(bridge, page)} connection={connection} bridge={bridge} />,
  );
  connection.close();
  return html;
};

describe("the app shell", () => {
  test("opens on the films when no link named a gate", () => {
    const html = shell(harness());
    expect(html).toContain("Films</button>");
    expect(html).toContain('<h1 tabindex="-1" class="sr-only">Films</h1>');
    expect(html).toContain('data-engine="looking"');
    expect(html).toContain("Connecting");
  });

  test("keeps the routed gate across a reload", () => {
    const first = harness();
    createRoute(first.bridge, first.page);
    first.send("tide-clock.styleframes");
    expect(first.page.location.hash).toBe("#gate/tide-clock.styleframes");
    // The reloaded page has a new bridge listener and the same address.
    const html = shell(harness(first.page.location.hash));
    expect(html).toContain("tide-clock");
    expect(html).toContain("Approve the style frames</h1>");
  });

  test("names the screen in the window's title", () => {
    expect(titleOf(null)).toBe("Films · Framevise");
    expect(titleOf("tide-clock.styleframes")).toBe(
      "Approve the style frames · Tide clock · Framevise",
    );
    expect(titleOf("tide-clock.animatic", "Tide")).toBe("Approve the animatic · Tide · Framevise");
  });

  test("tells subscribers about each routed gate until they leave", () => {
    const native = harness();
    const route = createRoute(native.bridge, native.page);
    const seen: Array<string | null> = [];
    const leave = route.subscribe(() => seen.push(route.current()));
    native.send("a.one");
    route.open(null);
    leave();
    native.send("a.two");
    expect(seen).toEqual(["a.one", null]);
    expect(route.current()).toBe("a.two");
  });

  test("takes no gate from an address it did not write", () => {
    const native = harness("#gate/../../x y");
    expect(createRoute(native.bridge, native.page).current()).toBeNull();
  });
});
