import { describe, expect, test } from "bun:test";
import type { RoomFilmResponse, RoomFilmSummary, RoomMoment } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { FilmList } from "../../../src/renderer/features/films/index.ts";
import { BoardView } from "../../../src/renderer/features/gate-board/index.ts";
import { createRoomClient } from "../../../src/renderer/shared/engine/index.ts";
import { Decision, type DecisionProps } from "../../../src/renderer/shared/review/Decision.tsx";
import { FileNotice } from "../../../src/renderer/shared/review/Files.tsx";
import { Markdown } from "../../../src/renderer/shared/review/Markdown.tsx";
import { NextUp } from "../../../src/renderer/shared/review/NextUp.tsx";

const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" });
const sizes = { "16x9": [1920, 1080], "9x16": [1080, 1920] } as const;
const moments: RoomMoment[] = ["m1", "m2", "m3", "m4", "m5", "m6"].map((id) => ({
  id,
  beat: "b1",
  t: 1,
  why: `why ${id}`,
  stills: (["16x9", "9x16"] as const).map((format) => ({
    format,
    path: `styleframes/${id}/${format}.png`,
    width: sizes[format][0],
    height: sizes[format][1],
  })),
}));

const detail: RoomFilmResponse = {
  film: "tide",
  mode: "film",
  stage: "styleframes",
  gates: [
    {
      gate: { gate_id: "tide.styleframes", stage: "styleframes", status: "pending" },
      options: [{ id: "warm", line: "Warm paper" }],
      submission: {
        files: moments.flatMap((m) =>
          m.stills.map((s) => ({ path: s.path, kind: "image" as const, bytes: 1 })),
        ),
        truncated: false,
        moments,
      },
    },
  ],
  decisions: [],
  notes: [],
  jobs: [],
};

const board = () =>
  renderToStaticMarkup(
    <BoardView
      gateId="tide.styleframes"
      detail={detail}
      client={client}
      online
      shape="loading"
      version="1"
    />,
  );

describe("the styleframes board", () => {
  test("shows every moment in every format, asked for with the engine's origin check", () => {
    const html = board();
    for (const moment of moments) {
      for (const format of ["16x9", "9x16"]) {
        expect(html).toContain(`/media/tide/styleframes/${moment.id}/${format}.png?token=t`);
      }
    }
    // The strip draws one more of each moment, with no words of its own.
    expect(html.match(/<img crossorigin="anonymous"[^>]*alt="Picture \d+ still/gi)).toHaveLength(
      12,
    );
    expect(html).toContain("6 pictures × 2 formats");
  });

  test("names other files apart and never draws one as a still", () => {
    const [row] = detail.gates;
    const extra = { path: "styleframes/old/hook/9x16.png", kind: "image" as const, bytes: 1 };
    const submission = row?.submission;
    if (!row || !submission) throw new Error("no fixture");
    const more = { ...submission, files: [...submission.files, extra] };
    const html = renderToStaticMarkup(
      <BoardView
        gateId="tide.styleframes"
        detail={{ ...detail, gates: [{ ...row, submission: more }] }}
        client={client}
        online
        shape="loading"
        version="1"
      />,
    );
    expect(html).toContain("not part of the approval");
    // Its name is in the list of files, and nowhere else.
    expect(html.indexOf(extra.path)).toBeGreaterThan(html.indexOf('class="file-names"'));
    expect(html).toContain(extra.path);
    expect(html).not.toContain(`/media/tide/${extra.path}`);
    expect(html.match(/alt="Picture \d+ still/g)).toHaveLength(12);
  });

  test("opens fitted to the window, with true pixels one click away", () => {
    const html = board();
    expect(html).toMatch(/aria-pressed="true"[^>]*>Fit to window</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>True pixels</);
    expect(html).toContain('data-scale="fit"');
  });

  test("describes each format's still apart and says where a note's region is", () => {
    const where = { time: undefined, format: "16x9", region: { x: 0, y: 0, w: 576, h: 216 } };
    const note = { id: "n1", text: "The sky.", state: "open" as const, where };
    const html = renderToStaticMarkup(
      <BoardView
        gateId="tide.styleframes"
        detail={{ ...detail, notes: [note] as RoomFilmResponse["notes"] }}
        client={client}
        online
        shape="loading"
        version="1"
      />,
    );
    expect(html).toContain('alt="Picture 1 still, Wide 16:9"');
    expect(html).toContain('alt="Picture 1 still, Tall 9:16"');
    expect(html).toContain("top left, 30% wide, 20% tall");
  });

  test("offers the options and holds both verdicts until the stills are on screen", () => {
    const html = board();
    expect(html).toContain("Warm paper");
    expect(html).toContain("Loading 12 submitted files.");
    expect(html.match(/<button[^>]*disabled=""[^>]*>(Approve|Ask for changes)</g)).toHaveLength(2);
  });
});

describe("a 4:5 still", () => {
  const still = (format: "4x5" | "16x9", width: number, height: number) => ({
    format,
    path: `styleframes/m1/${format}.png`,
    width,
    height,
  });
  const boardOf = (stills: RoomMoment["stills"]) => {
    const [row] = detail.gates;
    const submission = row?.submission;
    if (!row || !submission) throw new Error("no fixture");
    const moment = { id: "m1", beat: "b1", t: 1, why: "w", stills };
    return renderToStaticMarkup(
      <BoardView
        gateId="tide.styleframes"
        detail={{
          ...detail,
          gates: [{ ...row, submission: { ...submission, moments: [moment] } }],
        }}
        client={client}
        online
        shape="loading"
        version="1"
      />,
    );
  };

  test("is shown at its own shape when it is the film's only format", () => {
    const html = boardOf([still("4x5", 1080, 1350)]);
    expect(html).toContain('alt="Picture 1 still, Upright 4:5"');
    expect(html).toContain("--ratio:0.8;--w:1080px");
    expect(html).toContain("1 picture × 1 format");
  });

  test("is shown beside the other formats", () => {
    const html = boardOf([still("16x9", 1920, 1080), still("4x5", 1080, 1350)]);
    expect(html).toContain('alt="Picture 1 still, Wide 16:9"');
    expect(html).toContain('alt="Picture 1 still, Upright 4:5"');
    expect(html).toContain("1 picture × 2 formats");
  });
});

describe("plain words", () => {
  test("counts one moment as one", () => {
    const [row] = detail.gates;
    const submission = row?.submission;
    if (!row || !submission) throw new Error("no fixture");
    const one = { ...submission, moments: moments.slice(0, 1) };
    const html = renderToStaticMarkup(
      <BoardView
        gateId="tide.styleframes"
        detail={{ ...detail, gates: [{ ...row, submission: one }] }}
        client={client}
        online
        shape="loading"
        version="1"
      />,
    );
    expect(html).toContain("1 picture × 2 formats");
  });
});

describe("what comes after a decision", () => {
  const offer = (waiting: Parameters<typeof NextUp>[0]["waiting"]) =>
    renderToStaticMarkup(<NextUp waiting={waiting} onOpen={() => {}} />);

  test("offers the next gate waiting, or the way back", () => {
    const html = offer([
      { film: "kites", stage: "look", gateId: "kites.look" },
      { film: "boats", stage: "concept", gateId: "boats.concept" },
    ]);
    expect(html).toContain("2 reviews still waiting");
    expect(html).toContain("Next: Choose the idea, Boats");
    expect(offer([])).toContain("Back to all films");
    expect(offer(undefined)).toBe("");
  });
});

describe("a decided gate", () => {
  test("shows the verdict where focus can go, and offers no form", () => {
    const [row] = detail.gates;
    if (!row) throw new Error("no fixture");
    const decision = { verdict: "approve" as const, note: "Yes.", at: "2026-01-05T10:20:30Z" };
    const gate = { gate_id: "tide.styleframes", stage: "styleframes", status: "decided" as const };
    const html = renderToStaticMarkup(
      <BoardView
        gateId="tide.styleframes"
        detail={{ ...detail, gates: [{ ...row, gate: { ...gate, decision } }] }}
        client={client}
        online
        shape="loading"
        version="1"
      />,
    );
    expect(html).toMatch(/id="verdict" tabindex="-1"[^>]*>Approved</);
    expect(html).toContain("Yes.");
    expect(html).not.toContain("<form");
    expect(html).not.toMatch(/\d{1,2}:\d\d:\d\d/);
  });
});

describe("what the critic said of a concept", () => {
  const options = [
    { id: "sound", line: "It passes" },
    { id: "weak", line: "It is flagged" },
    { id: "cut-me", line: "It has a cut" },
    { id: "alone", line: "Made alone" },
  ];
  const critics = [
    { id: "sound", by: "critic" as const, failed: [] },
    {
      id: "weak",
      by: "critic" as const,
      failed: [
        { question: "tension" as const, why: "both can be had" },
        { question: "bar" as const, why: "nothing makes the light" },
      ],
    },
    {
      id: "cut-me",
      by: "critic" as const,
      failed: [{ question: "feeling" as const, why: "the market drags" }],
    },
    { id: "alone", by: "author" as const, failed: [] },
  ];
  const concept = (
    gate: RoomFilmResponse["gates"][number]["gate"],
    said?: typeof critics,
    offered = options,
  ): string =>
    renderToStaticMarkup(
      <BoardView
        gateId="tide.concept"
        detail={{
          ...detail,
          gates: [
            {
              gate,
              options: offered,
              submission: {
                files: [{ path: "concept.json", kind: "document", bytes: 1 }],
                truncated: false,
                ...(said ? { critics: said } : {}),
              },
            },
          ],
        }}
        client={client}
        online
        shape="loading"
        version="1"
      />,
    );
  const pending = { gate_id: "tide.concept", stage: "concept", status: "pending" as const };
  const decision = { verdict: "approve" as const, pick: "weak", at: "2026-01-05T10:20:30Z" };
  /** Each card's words. */
  const cards = (html: string) =>
    [...html.matchAll(/<article[^>]*>(.*?)<\/article>/g)].map((m) =>
      (m[1] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );

  test("is on the card it concerns, and describes the card and its button", () => {
    const html = concept(pending, critics);
    const [sound, weak, cut, alone] = cards(html);
    expect(sound).toContain("Passes every question");
    expect(weak).toContain("The critic doubts the tension both can be had");
    expect(weak).toContain("The critic doubts that it can reach its bar nothing makes the light");
    expect(cut).toContain("Passes, with a suggested cut the market drags");
    expect(cut).not.toContain("doubts");
    expect(alone).toContain("Judged by its author, not a separate critic.");
    expect(html.match(/aria-describedby="idea-weak-critic"/g)).toHaveLength(2);
  });

  test("offers no list of its own beside the cards, and names no id", () => {
    const html = concept(pending, critics);
    expect(html).not.toContain('type="radio"');
    expect(cards(html)[2]).toContain("Cut me");
    expect(html).toContain("No idea picked yet");
    expect(html).toContain("Press 1 to 4, or pick a card.");
    expect(html).toContain("Loading 1 submitted file.");
  });

  test("says so of an idea left out where others were judged", () => {
    const [, weak] = cards(concept(pending, critics.slice(0, 1)));
    expect(weak).toContain("No critic&#x27;s word on this idea");
  });

  test("says plainly of an idea with no sketch that it has none", () => {
    for (const card of cards(concept(pending))) {
      expect(card).toContain("No sketch for this idea.");
    }
  });

  test("shows a decided page with its stamp and pick, and nothing to press", () => {
    const html = concept({ ...pending, status: "decided", decision }, critics);
    expect(html).toContain('data-verdict="approve">Approved<');
    expect(html).toContain("Idea 2, Weak");
    expect(html).not.toContain("Pick this one");
    expect(html).not.toContain("<form");
  });
});

describe("the films list", () => {
  const films: RoomFilmSummary[] = [
    {
      film: "quiet",
      title: "quiet",
      mode: "film",
      stage: "look",
      gate: null,
      job: null,
      approvals: { done: 0, of: 0, now: null, steps: [] },
    },
    {
      film: "boats",
      title: "boats",
      approvals: { done: 0, of: 0, now: null, steps: [] },
      mode: "film",
      stage: "concept",
      gate: { gate_id: "boats.concept", stage: "concept", status: "pending" },
      job: { id: "j", kind: "hyperframes", status: "running", progress: 0.4 },
    },
  ];

  test("shows each film's stage and running job, the one waiting on the owner first", () => {
    const html = renderToStaticMarkup(<FilmList films={films} onOpen={() => {}} />);
    expect(html).toContain("Stage: concept");
    expect(html).toContain("Job running: hyperframes · 40%");
    expect(html).toContain("Review concept");
    expect(html.indexOf("boats")).toBeLessThan(html.indexOf("quiet"));
  });

  test("says how much waits, and names a job only where there is one", () => {
    const html = renderToStaticMarkup(<FilmList films={films} onOpen={() => {}} />);
    expect(html).toContain("1 waiting on you");
    expect(html).not.toContain("No job running");
  });

  test("says when there are none", () => {
    const html = renderToStaticMarkup(<FilmList films={[]} onOpen={() => {}} />);
    expect(html).toContain("No films yet");
  });
});

describe("a submitted document", () => {
  test("shows what stands on a fence line", () => {
    const html = renderToStaticMarkup(
      <Markdown text={"``` The budget is 900 dollars\nfenced\n``` and a trailer"} />,
    );
    for (const part of ["The budget is 900 dollars", "fenced", "and a trailer"]) {
      expect(html).toContain(part);
    }
  });

  test("keeps every line and builds no markup from the text", () => {
    const html = renderToStaticMarkup(
      <Markdown text={"# T\n\n<script>x</script>\n[a](http://b)\n- one\n  more\n| c |\nlast"} />,
    );
    for (const part of ["T", "&lt;script&gt;", "[a](http://b)", "one more", "| c |", "last"]) {
      expect(html).toContain(part);
    }
    expect(html).not.toContain("<script>");
  });
});

describe("what is said of a file", () => {
  const decision = (more: Partial<DecisionProps>) =>
    renderToStaticMarkup(
      <Decision
        gate={{ gate: { gate_id: "f.research", stage: "research", status: "pending" } }}
        draft={{ on: "1", note: "", notes: [], earlier: [] }}
        onDraft={() => {}}
        readiness={{}}
        canPutBack={() => false}
        onPutBack={() => {}}
        onShowOpen={() => {}}
        where={() => undefined}
        toLook={[]}
        seenOutside={false}
        onSeenOutside={() => {}}
        sending={false}
        onDecide={() => {}}
        {...more}
      />,
    );

  test("only marks the file, and leaves what to do to the one notice", () => {
    const mark = renderToStaticMarkup(<FileNotice load="unshown" />);
    expect(mark).toBe('<p class="file-mark">Not shown</p>');
    const unchecked = renderToStaticMarkup(<FileNotice load="unchecked" />);
    expect(unchecked).toBe('<p class="muted file-note">Cannot be checked here</p>');
  });

  test("puts Load again above the names, where it covers none", () => {
    const html = decision({
      holds: [{ say: "Did not show:", files: ["research/a.png"] }],
      loadAgain: { busy: false, onPress() {} },
    });
    expect(html.indexOf("Load again")).toBeLessThan(html.indexOf("research/a.png"));
  });

  test("asks for a tick only where there is one to give", () => {
    const holds = [{ say: "Did not load:", files: ["research/a.png"] }];
    const reading = decision({ readiness: { all: "Reading film.json." }, holds });
    expect(reading).toContain("Reading film.json.");
    expect(reading).not.toMatch(/tick the box/i);
    const due = decision({ holds, toLook: ["research/b.bin"] });
    expect(due).toContain("then tick the box above");
    const given = decision({ holds, toLook: ["research/b.bin"], seenOutside: true });
    expect(given).not.toMatch(/tick the box/i);
  });

  test("says it once under the verdicts, by name, with a button to press", () => {
    const html = decision({
      readiness: { approve: "1 submitted file did not show." },
      holds: [{ say: "Did not show:", files: ["research/a.png"] }],
      loadAgain: { busy: false, onPress() {} },
    });
    expect(html.match(/did not show/gi)).toHaveLength(1);
    expect(html).toContain('<span class="seen-file">research/a.png</span>');
    expect(html).toContain('class="load-again">Load again</button>');
    expect(html.indexOf("Load again")).toBeGreaterThan(html.indexOf('id="why-not"'));
  });

  test("lists the files of a tick one by one", () => {
    const html = decision({ toLook: ["research/a.bin", "research/b.bin"] });
    expect(html).toContain('<span class="seen-file">research/a.bin</span>');
    expect(html).toContain('<span class="seen-file">research/b.bin</span>');
  });

  test("speaks plainly where there is nothing to review", () => {
    const html = renderToStaticMarkup(
      <BoardView
        gateId="tide.look"
        detail={detail}
        client={client}
        online
        shape="loading"
        version="1"
      />,
    );
    expect(html).toContain('<main class="films">');
    expect(html).toContain("There is no look review for the film tide.");
    expect(html).toContain("Back to all films");
    expect(html).not.toContain("notice bad");
  });
});

describe("what follows a verdict", () => {
  test("is drawn once", () => {
    const [row] = detail.gates;
    if (!row) throw new Error("no fixture");
    const decision = { verdict: "changes" as const, note: "No.", at: "2026-01-05T10:20:30Z" };
    const gate = { gate_id: "tide.styleframes", stage: "styleframes", status: "decided" as const };
    const html = renderToStaticMarkup(
      <BoardView
        gateId="tide.styleframes"
        detail={{ ...detail, gates: [{ ...row, gate: { ...gate, decision } }] }}
        client={client}
        online
        shape="loading"
        version="1"
        waiting={[{ film: "kites", stage: "look", gateId: "kites.look" }]}
        onOpen={() => {}}
      />,
    );
    expect(html.match(/class="next-up"/g)).toHaveLength(1);
    // The strip is the pictures' own index, so no second one lists them.
    expect(html).not.toContain("On this page");
    expect(html.match(/class="strip"/g)).toHaveLength(1);
  });
});

describe("a styleframe plan that could not be read", () => {
  const [row] = detail.gates;
  if (!row?.submission) throw new Error("no fixture");
  // Nothing to load, so what holds the approval back is already said.
  const files = [{ path: "styleframes/x.bin", kind: "other" as const, bytes: 1 }];
  const planError = "the plan could not be read: not JSON";
  const unplanned = { ...row, submission: { files, truncated: false, planError } };
  const decision = { verdict: "changes" as const, note: "No.", at: "2026-01-05T10:20:30Z" };
  const decided = { ...row.gate, status: "decided" as const, decision };
  const said = (gate: typeof row) =>
    renderToStaticMarkup(
      <BoardView
        gateId="tide.styleframes"
        detail={{ ...detail, gates: [gate] }}
        client={client}
        online
        shape="unreadable"
        version="1"
      />,
    ).split("The styleframe plan could not be read.").length - 1;

  test("is said once, on a pending gate and on a decided one", () => {
    expect(said(unplanned)).toBe(1);
    expect(said({ ...unplanned, gate: decided })).toBe(1);
  });

  test("is not spoken of where there is no plan", () => {
    expect(said({ ...row, submission: { files, truncated: false } })).toBe(0);
  });
});
