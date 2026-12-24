/** The research approval in the app: the same words, order and reading as the browser page. */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { RoomFile, RoomFilmResponse } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardView } from "../../../src/renderer/features/gate-board/index.ts";
import * as app from "../../../src/renderer/features/gate-board/research-rules.ts";
import { createRoomClient } from "../../../src/renderer/shared/engine/index.ts";
import { Markdown, safeAddress } from "../../../src/renderer/shared/review/Markdown.tsx";

// The engine's page, which the app may not import: read by path, as one test of the two.
const ROOM = join(import.meta.dirname, "../../../../engine/src/api/room");
const page: typeof app = await import(join(ROOM, "research.ts"));
const { markdown, safeAddress: pageAddress } = (await import(join(ROOM, "markdown.ts"))) as {
  markdown: (text: string) => string;
  safeAddress: typeof safeAddress;
};

/** The elements and words alone: classes and wrappers are each side's own. */
const read = (html: string) =>
  html
    .replace(/<wbr\/?>/g, "")
    .replace(/<\/?div[^>]*>/g, "")
    .replace(/<(\w+)[^>]*?(href="[^"]*")?[^>]*>/g, (_, tag, href) => `<${tag} ${href ?? ""}>`)
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(Number.parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/(<pre >)\n/g, "$1");

const SAMPLE = `# One
## Two

A *b* and **c** with \`research/a/b.md\`, [NIST](https://csrc.nist.gov/a_(b)) and
https://example.com/x?y=1&z=2. Not [this](javascript:alert(1)) or https://u@evil.example/.

- item <script>alert(1)</script>
  continued
1. numbered ![i](https://e.example/i.png)

| x | y |
|---|---|
| 1 | 2 |

> quoted

\`\`\`
</pre>
\`\`\`
`;

const SUBJECT = `# S\n\nIntro.\n\n## Summary\n\nFive.\n\n## Questions for you\n\n\n## Where the idea and the evidence disagree\n\n1. One.\n`;

const files = (paths: string[], kind: RoomFile["kind"] = "document"): RoomFile[] =>
  paths.map((path) => ({ path, kind, bytes: 10 }));

const PATHS = [
  "research/audience.md",
  "research/notes.txt",
  "research/measurements/rounds/measurement.json",
  "research/measurements/rounds/output.txt",
  "research/measurements/rounds/rounds.py",
  "research/data.csv",
  "research/inspiration.md",
  "idea.md",
  "research/subject.md",
];

describe("one rule in two places", () => {
  test("words, sections and order are the same", () => {
    expect(app.WORDS).toEqual(page.WORDS);
    expect(app.SECTIONS).toEqual(page.SECTIONS);
    expect(app.lifted(SUBJECT)).toEqual(page.lifted(SUBJECT));
    expect(app.readingOrder(files(PATHS))).toEqual(page.readingOrder(files(PATHS)));
    const record = '{"script":"rounds.py","output":"output.txt","date":"2026-12-24"}';
    expect(app.measurementOf(record)).toEqual(page.measurementOf(record));
    const inside = files(PATHS.slice(2, 5));
    expect(app.measuredFiles(inside, app.measurementOf(record))).toEqual(
      page.measuredFiles(inside, page.measurementOf(record)),
    );
  });

  test("Markdown reads the same, and links the same addresses", () => {
    const shown = renderToStaticMarkup(<Markdown text={SAMPLE} rich />);
    expect(read(shown)).toBe(read(markdown(SAMPLE)));
    expect(shown).not.toMatch(/<(script|img)/);
    expect(shown.match(/<a /g)).toHaveLength(2);
    for (const address of ["https://аpple.com/", "https://a@b.example/", "ftp://b.example/"]) {
      expect(safeAddress(address)).toBe(pageAddress(address) as string);
    }
  });

  test("the other approvals' Markdown is as it was", () => {
    const shown = renderToStaticMarkup(<Markdown text={"## H\n\nhttps://example.com *a*"} />);
    expect(shown).toBe('<div class="prose"><h4>H</h4><p>https://example.com *a*</p></div>');
  });
});

const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" });

const board = (submitted: RoomFile[]) =>
  renderToStaticMarkup(
    <BoardView
      gateId="one.research"
      detail={
        {
          film: "one",
          mode: "film",
          stage: "research",
          gates: [
            {
              gate: { gate_id: "one.research", stage: "research", status: "pending" },
              submission: { files: submitted, truncated: false },
            },
          ],
          decisions: [],
          notes: [],
          jobs: [],
        } as RoomFilmResponse
      }
      client={client}
      online
      shape="loading"
      version="1"
    />,
  );

describe("the research board", () => {
  test("puts the idea first, folds the measurements and says what approving starts", () => {
    const html = board(files(PATHS));
    const order = [
      ">Your idea</h2>",
      ">The subject</h2>",
      ">The audience</h2>",
      ">References</h2>",
      ">Measurements</h2>",
      "Measurement: rounds",
      ">Other files</h2>",
    ];
    const at = order.map((part) => html.indexOf(part));
    expect(at.every((n) => n > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(html).toContain('<details class="measure"><summary>');
    expect(html).toContain("Approving starts the ideas:");
    // Every file is waited for, the folded ones too.
    expect(html).toContain("Loading 9 submitted files.");
  });
});
