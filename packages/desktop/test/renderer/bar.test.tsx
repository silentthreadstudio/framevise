/** The bar's words and marks, and the not-running screen, as the page renders them. */
import { describe, expect, test } from "bun:test";
import type { RoomFilmSummary } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { Bar } from "../../src/renderer/app/Bar.tsx";
import { NotRunning } from "../../src/renderer/app/NotRunning.tsx";
import { Strip } from "../../src/renderer/app/Strip.tsx";
import type { Start } from "../../src/renderer/app/use-start.ts";
import { agentLine, approvalName, filmLine, nextWaiting } from "../../src/renderer/app/words.ts";

const GATES = ["research", "concept", "look", "styleframes", "beat", "film"];

function film(
  slug: string,
  done: number,
  over: Partial<RoomFilmSummary> = {},
  waits = true,
): RoomFilmSummary {
  const now = GATES[done] ?? null;
  return {
    film: slug,
    title: `The ${slug}`,
    mode: "film",
    stage: now,
    gate: waits && now ? { gate_id: `${slug}.${now}`, stage: now, status: "pending" } : null,
    job: null,
    approvals: {
      done,
      of: GATES.length,
      now,
      steps: GATES.map((id, i) => ({ id, approved: i < done })),
    },
    ...over,
  };
}

const rendering = (progress?: number, status: "running" | "queued" = "running") => ({
  job: { id: "j", kind: "hyperframes", status, ...(progress === undefined ? {} : { progress }) },
});

const bar = (films: RoomFilmSummary[] | undefined, gateId: string | null, status = "online") =>
  renderToStaticMarkup(
    <Bar
      status={status as "online"}
      films={films}
      gateId={gateId}
      onFilms={() => {}}
      onOpen={() => {}}
    />,
  );

describe("the bar's words", () => {
  test("say what a film waits for", () => {
    expect(filmLine(film("kite", 5))).toBe("Approve the finished film");
    expect(filmLine(film("kite", 4))).toBe("Approve the motion test");
    expect(filmLine(film("kite", 3))).toBe("Approve the style frames");
    expect(filmLine(film("kite", 2, {}, false))).toBe("Nothing waits for you");
    expect(filmLine(film("kite", 6))).toBe("All approved");
  });

  test("say what the team does, once, and when nobody does it", () => {
    const at = (stage: string, over: Partial<RoomFilmSummary> = {}) =>
      film("kite", 1, { steps: true, stage, ...over }, false);
    const html = bar([at("cut", rendering(0.4))], "kite.cut");
    expect(html).toContain("<strong>The Director works on the Film</strong>");
    expect(html.match(/>Makes the film</g)).toHaveLength(1);
    expect(html).not.toContain("Rendering");
    expect(bar([at("plan", { away: true })], "kite.plan")).toContain("Nobody works on it now");
  });

  test("say at the top of the films how many wait, and what is missing", () => {
    const top = (films: RoomFilmSummary[], missing?: number) =>
      renderToStaticMarkup(
        <Bar
          status="online"
          films={films}
          gateId={null}
          missing={missing}
          onFilms={() => {}}
          onOpen={() => {}}
        />,
      );
    expect(top([film("a", 6)])).not.toContain("wait");
    expect(top([film("a", 0)])).toContain("1 film waits for you");
    expect(top([film("a", 0), film("b", 1)])).toContain("2 films wait for you");
    // The team works on what he wrote about it: it comes back to him.
    const who = { state: "working", since: "2026-12-30T10:00:00.000Z" } as const;
    expect(top([film("a", 0, { who }), film("b", 1)])).toContain("1 film waits for you");
    expect(top([], 0)).toContain(">Tools</button>");
    expect(top([film("a", 6)], 2)).toContain("2 tools are missing</button>");
    // With no film yet the first steps say it themselves.
    expect(top([], 2)).not.toContain("missing");
  });

  test("the first steps have no tabs over them, and the window's strip names what is open", () => {
    const at = (first: boolean) =>
      renderToStaticMarkup(
        <Bar
          {...{ status: "online", films: [], gateId: null, first }}
          onFilms={() => {}}
          onOpen={() => {}}
        />,
      );
    expect([at(true), at(false)].map((html) => html.includes(">Tools</button>"))).toEqual([
      false,
      true,
    ]);
    expect(renderToStaticMarkup(<Strip name="The kite" />)).toContain(">The kite</span>");
    expect(renderToStaticMarkup(<Strip />)).toContain(">framevise</span>");
  });

  test("say one thing about the agent, a render before a wait", () => {
    expect(agentLine("online", [film("a", 1)])).toEqual({
      words: "Your agent is waiting for you",
      tone: "agent",
    });
    expect(agentLine("online", [film("a", 1), film("b", 2, rendering(0.404), false)])).toEqual({
      words: "Rendering,",
      percent: "40%",
      tone: "agent",
    });
    expect(agentLine("online", [film("b", 2, rendering(), false)])?.words).toBe("Rendering");
    const own = { job: { id: "j", kind: "page-film", status: "running", progress: 0.2 } } as const;
    expect(agentLine("online", [film("b", 2, own, false)])?.words).toBe("Rendering,");
    expect(agentLine("online", [film("b", 2, rendering(0, "queued"), false)])?.words).toBe(
      "Waiting to render",
    );
    expect(agentLine("online", [film("a", 6)])).toBeUndefined();
    expect(agentLine("offline", [film("a", 1)])?.words).toBe("framevise is not running");
    expect(agentLine("starting", [film("a", 1)])?.words).toBe("framevise is starting");
  });

  test("open the next waiting film, round to the first", () => {
    const films = [film("c", 1), film("a", 0), film("b", 6)];
    expect(nextWaiting(films, null)).toBe("a.research");
    expect(nextWaiting(films, "a.research")).toBe("c.concept");
    expect(nextWaiting(films, "c.concept")).toBe("a.research");
    expect(nextWaiting(films, "b.film")).toBe("c.concept");
    expect(nextWaiting([film("a", 0)], "a.research")).toBeUndefined();
    expect(nextWaiting([film("a", 6)], null)).toBeUndefined();
  });
});

describe("the bar", () => {
  const films = [film("kite", 4), film("tide", 0), film("moss", 6)];

  test("names the film, counts what waits and marks the current approval", () => {
    const html = bar(films, "kite.beat");
    expect(html).toContain("The kite");
    expect(html).toContain("Approve the motion test");
    expect(html).toContain('class="count" aria-hidden="true">2</span>');
    expect(html).toContain('aria-label="Approvals, 4 of 6 given"');
    expect(html).toContain('aria-current="step"><span class="approval-name">Motion test</span>');
    expect(html).toContain(">5 of 6</p>");
    // Read as a list, not pressed: the films button is the bar's only one.
    expect(html.match(/<button/g)).toHaveLength(1);
  });

  test("leads to the steps of a new film that are there, and marks the one on screen", () => {
    const html = bar([film("kite", 3, { steps: true })], "kite.concept");
    const pressed = [...html.matchAll(/<button [^>]*title="([^"]+)"/g)].map(([, t]) => t);
    const there = GATES.slice(0, 4).map((id) => approvalName(id as string));
    expect(pressed).toEqual([...there, "The kite: all films"]);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('data-state="given" data-here=""');
  });

  test("marks the current approval as the agent's when no gate waits", () => {
    expect(bar(films, "kite.beat")).toContain('class="now" aria-current="step"');
    expect(bar(films, "kite.beat")).toContain(", waiting for you</span></li>");
    const html = bar([film("kite", 3, rendering(0.4), false)], "kite.styleframes");
    expect(html).toContain('class="theirs" aria-current="step"');
    expect(html).not.toContain('class="now"');
    expect(html).toContain(", with your agent</span></li>");
  });

  test("counts what waits up to 99, and keeps the space with nothing to count", () => {
    const many = (n: number) =>
      bar(
        Array.from({ length: n }, (_, i) => film(`f${i}`, 0)),
        "f0.research",
      );
    expect(many(99)).toContain('class="count" aria-hidden="true">99</span>');
    expect(many(100)).toContain('class="count" aria-hidden="true">99+</span>');
    expect(many(100)).toContain(", 100 waiting for you");
    const none = bar([film("kite", 6)], "kite.film");
    expect(none).toContain('class="count" aria-hidden="true" data-none="true"></span>');
  });

  test("on the films has no approvals", () => {
    const html = bar(films, null);
    expect(html).toContain("2 films wait for you");
    expect(html).not.toContain("<ol");
  });

  test("with no engine says only that", () => {
    const html = bar(films, "kite.beat", "offline");
    expect(html).toContain("Not connected");
    expect(html).toContain("framevise is not running");
    expect(html).not.toContain("The kite");
  });
});

describe("the not-running screen", () => {
  const screen = (stopped: boolean) =>
    renderToStaticMarkup(<NotRunning stopped={stopped} asked="no" onStart={() => {}} />);

  test("says plainly that framevise does not answer, with the command at once", () => {
    const html = renderToStaticMarkup(
      <NotRunning stopped={false} silent asked="no" onStart={() => {}} />,
    );
    expect(html).toContain("framevise is not answering");
    expect(html).toContain("framevise status");
    expect(html).not.toContain('role="alert"');
    const after = renderToStaticMarkup(
      <NotRunning stopped={false} silent asked="silent" onStart={() => {}} />,
    );
    expect(after).toContain('role="alert"');
    expect(after).toContain("Nothing new was started.");
  });

  test("without an engine to start offers no button and says what starts one", () => {
    const render = (silent: boolean) =>
      renderToStaticMarkup(
        <NotRunning
          stopped={false}
          silent={silent}
          asked="no"
          onStart={() => {}}
          canStart={false}
        />,
      );
    const html = render(false);
    expect(html).not.toContain("Start framevise");
    // True for someone with films too, whose engine has stopped.
    expect(html).toContain("Any film starts it");
    expect(html).toContain("open Claude Code or OpenCode in your films folder");
    expect(html).toContain("framevise status");
    expect(render(true)).not.toContain("Start framevise");
    expect(render(true)).toContain("Restart your Mac. Then open Terminal");
  });

  test("in an app that starts it itself says what happens, then why it failed", () => {
    const render = (asked: Start, stopped = false) =>
      renderToStaticMarkup(<NotRunning {...{ stopped, asked }} itself onStart={() => {}} />);
    for (const asked of ["no", "starting", "answered"] as const) {
      expect(render(asked)).toContain("Starting framevise");
      expect(render(asked)).toContain("can take a minute");
      expect(render(asked)).not.toContain("<button");
    }
    const failed = render({ failed: "Your disk is full." });
    expect(failed).toContain('<p role="alert">Your disk is full.</p>');
    expect(failed.match(/<button/g)).toHaveLength(1);
    expect(failed).toContain("Try again");
    // It may have been stopped on purpose: it is started again only when asked.
    expect(render("no", true)).toContain("framevise has stopped");
    expect(render("no", true)).toContain("Start framevise");
  });

  test("keeps a title's own direction", () => {
    expect(bar([film("kite", 4)], "kite.beat")).toContain('<p dir="auto" title="The kite">');
  });

  test("has one button, and says whether it ran", () => {
    expect(screen(false)).toContain("framevise is not running");
    expect(screen(false)).not.toContain("rendering has stopped");
    expect(screen(true)).toContain("framevise has stopped");
    expect(screen(true).match(/<button/g)).toHaveLength(1);
    expect(screen(true)).toContain("Start framevise");
  });
});
