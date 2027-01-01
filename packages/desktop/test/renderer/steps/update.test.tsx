/** A new version as the pages say it: the button, the card in each state, and the switch's place. */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { UpdateState } from "../../../src/preload/bridge.ts";
import { Top } from "../../../src/renderer/features/steps/home/Top.tsx";
import { UpdateContext } from "../../../src/renderer/features/steps/home/update/use-update.ts";

type Offer = NonNullable<UpdateState["offer"]>;

const top = (
  offer: Partial<Offer> | undefined,
  { first, ...more }: Partial<UpdateState> & { first?: boolean } = {},
) => {
  const state: UpdateState = {
    ...{ has: "0.1", looks: true, ...more },
    ...(offer ? { offer: { version: "0.2", news: ["<b>One</b>"], stage: "there", ...offer } } : {}),
  };
  return renderToStaticMarkup(
    <UpdateContext value={{ state, ask: async () => {} }}>
      <Top
        {...{ status: "online", said: undefined, films: [], gateId: null, missing: 0, first }}
        onFilms={() => {}}
        onOpen={() => {}}
      />
    </UpdateContext>,
  );
};

describe("a new version", () => {
  test("is a button and no more until he presses it", () => {
    const html = top({});
    expect(html).toContain("Update to 0.2</button>");
    expect(html).not.toContain("is ready");
    expect(top(undefined)).not.toContain("update-key");
    expect(top({}, { first: true })).not.toContain("update-key");
  });

  test("is said as far as it is", () => {
    expect(top({ stage: "fetching", done: 0.428 })).toContain("Getting 0.2, 42\u00a0%");
    expect(top({ stage: "checking" })).toContain("Checking 0.2");
    expect(top({ stage: "waiting" })).toContain("0.2 waits for the team");
  });

  test("that was brought is said until the next start", () => {
    const html = top(undefined, { now: true });
    expect(html).toContain("You have 0.1 now");
    expect(html).toContain("What is new</button>");
  });

  test("that did not come says why by itself, and its notes are never HTML", () => {
    const html = top({ failed: "It did not arrive whole. Try again." });
    expect(html).toContain('role="alert">It did not arrive whole. Try again.</p>');
    expect(html).toContain("Try again</button>");
    expect(html).toContain("&lt;b&gt;One&lt;/b&gt;");
  });

  test("that may not be put in its place gives him the line, and no button that cannot work", () => {
    const html = top({ byHand: "curl x | sh", failed: "" });
    expect(html).toContain('aria-label="Copy the line that updates framevise"');
    expect(html).not.toContain("Update now");
    expect(html).not.toContain("Try again");
  });
});
