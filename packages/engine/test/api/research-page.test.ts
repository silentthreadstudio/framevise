/** The research approval in the browser: what the owner meets, in what order, and what holds it. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe } from "node:test";
import { writeRegistry } from "../../src/client/index.ts";
import { test } from "../helpers/deadline.ts";
import { reach, withHome } from "./helpers.ts";

const put = (film: string, path: string, content: string | Buffer) => {
  mkdirSync(dirname(join(film, path)), { recursive: true });
  writeFileSync(join(film, path), content);
};

const unescaped = (page: string) =>
  page.replace(/<wbr>/g, "").replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
const seenOn = (page: string) => /name="seen" value="([^"]+)"/.exec(page)?.[1] ?? "";

interface Page {
  film: string;
  read: () => Promise<{ status: number; text: string }>;
  post: (fields: Record<string, string>) => Promise<{ status: number; text: string }>;
}

function withResearch(
  files: Record<string, string | Buffer>,
  fn: (page: Page) => Promise<void>,
  expects = ["research/"],
) {
  return withHome(async ({ home, film }) => {
    const stage = { id: "research", gate: "research", agent: "a", skill: "s", refs: [] };
    const stages = [{ ...stage, allowedJobs: [], expects }];
    writeRegistry([{ dir: film, definition: { mode: "lab", stages } }], home);
    for (const [path, content] of Object.entries(files)) put(film, path, content);
    const client = await reach({ home });
    await client.submit({ film, step: "research" });
    const url = new URL((await client.gateOpen({ film, stage: "research" })).url);
    const answer = async (response: Response) => ({
      status: response.status,
      text: await response.text(),
    });
    const read = async () => answer(await fetch(url));
    const post = async (fields: Record<string, string>) => {
      const to = new URL(url);
      to.pathname += "/decide";
      return answer(await fetch(to, { method: "POST", body: new URLSearchParams(fields) }));
    };
    await fn({ film, read, post });
  });
}

const SUBJECT = `# Subject: one bit

Measured here.

## Summary

It spreads by round 5.

## Where the idea and the evidence disagree

1. It cannot be followed for 64 rounds.

## Questions for you

1. Who is it for? I suggest developers.

## How it works

Rounds.
`;

const measured = {
  "research/measurements/rounds/measurement.json": JSON.stringify({
    command: "python3 rounds.py",
    script: "rounds.py",
    output: "output.txt",
    date: "2026-12-24",
    machine: "a mac",
  }),
  "research/measurements/rounds/rounds.py": "print('round 1')\n",
  "research/measurements/rounds/output.txt": "round 1: 4 bits\n",
};

const FILM = {
  "idea.md": "One bit. Change one letter, bat to cat.",
  "research/subject.md": SUBJECT,
  "research/audience.md": "# Audience\n\nSee https://example.com/a?b=1.\n",
  "research/inspiration.md": "# Inspiration\n\n- one\n",
  ...measured,
};

const inOrder = (page: string, parts: string[]) => {
  let at = page.indexOf("<main>");
  for (const part of parts) {
    const next = page.indexOf(part, at);
    assert.ok(next > at, `${part} is not after what comes before it`);
    at = next;
  }
};

describe("the research page", () => {
  test("reads in order, folds the measurements and needs no box", () =>
    withResearch(FILM, async ({ read, post }) => {
      const first = await read();
      const page = unescaped(first.text);
      inOrder(page, [
        ">Your idea</h2>",
        "Change one letter, bat to cat.",
        ">What was found</h2>",
        ">Where your idea and the evidence disagree</h2>",
        ">Questions for you</h2>",
        ">Subject: one bit</h2>",
        ">Audience</h2>",
        ">Inspiration</h2>",
        ">Measurements</h2>",
        "Measurement: rounds",
        "Script",
        "print('round 1')",
        "What it printed",
        "round 1: 4 bits",
        "How it was run",
      ]);
      assert.equal(page.match(/It spreads by round 5\./g)?.length, 1);
      assert.match(page, /<details class="measure"><summary>/);
      assert.doesNotMatch(page, /<details class="measure" open/);
      assert.equal(page.includes('name="looked"'), false);
      assert.match(page, /Approving starts the ideas:/);
      assert.match(page, /Waiting for your decision\./);
      assert.doesNotMatch(page, /pending|Stage <b>/);
      assert.match(page, /<h1>Approve the research<\/h1>/);
      assert.match(page, /<a href="https:\/\/example\.com\/a\?b=1"/);
      assert.equal((await post({ seen: seenOn(first.text), verdict: "approve" })).status, 200);
      assert.match((await read()).text, /You approved this\./);
    }));

  const titled = (title: string) => JSON.stringify({ id: "one-bit", title });

  test("heads the page with the film's title, and the slug beside it", () =>
    withResearch({ ...FILM, "film.json": titled("Back to the shelf") }, async ({ film, read }) => {
      assert.match((await read()).text, /framevise · Back to the shelf \(one-bit\)/);
      put(film, "film.json", titled("one-bit"));
      assert.match((await read()).text, /framevise · one-bit( · lab)?<\/p>/);
      put(film, "film.json", "{");
      assert.match((await read()).text, /framevise · one-bit( · lab)?<\/p>/);
    }));

  test("escapes an odd title as it does the rest of the page", () =>
    withResearch(
      { ...FILM, "film.json": titled('<img src=x> & "q"\n\u202eend') },
      async ({ read }) => {
        const { text } = await read();
        const written = "&#60;img src=x&#62; &#38; &#34;q&#34;??end (one-bit)";
        assert.ok(text.includes(`framevise · ${written}`), "title");
        assert.equal(text.includes("<img src=x>"), false);
        assert.equal(text.includes("\u202e"), false);
      },
    ));

  test("shows what a film has, and says nothing of what it lacks", () =>
    withResearch(
      { "research/subject.md": "# S\n\nOnly this.\n", ...measured },
      async ({ read, post }) => {
        const first = await read();
        const page = unescaped(first.text);
        for (const part of ["Your idea", "What was found", "Questions for you", "missing"]) {
          assert.equal(page.slice(page.indexOf("<main>")).includes(part), false, part);
        }
        assert.ok(page.includes("Only this."));
        assert.equal((await post({ seen: seenOn(first.text), verdict: "approve" })).status, 200);
      },
    ));

  test("obeys nothing a hostile film writes", () =>
    withResearch(
      {
        "idea.md": "<img src=x onerror=alert(1)> # not a heading",
        "research/subject.md":
          '# <script>a</script>\n\n## Summary\n\n<meta http-equiv="refresh"> [x](javascript:1)\n',
        "research/measurements/x/run.sh": "</pre><script>alert(2)</script>\n",
        "research/measurements/x/measurement.json": '{"script":"run.sh","date":"<b>"}',
      },
      async ({ read }) => {
        const page = (await read()).text;
        const body = page.slice(page.indexOf("</style>"));
        assert.doesNotMatch(body, /<(script|img|meta|iframe|b>)/i);
        assert.doesNotMatch(body, /href="(?!#|http)/);
      },
    ));

  test("asks for the box only for a file that cannot be shown", () =>
    withResearch(
      {
        "idea.md": "an idea",
        "research/subject.md": "# S\0\n",
        "research/measurements/x/data.bin": Buffer.from([0, 1, 2]),
        "research/measurements/x/run.py": "print(1)\n",
      },
      async ({ read, post }) => {
        const first = await read();
        const page = unescaped(first.text);
        const box = /<input type="checkbox" name="looked"[\s\S]*?<\/label>/.exec(page)?.[0] ?? "";
        assert.ok(box.includes("research/subject.md") && box.includes("data.bin"));
        assert.equal(box.includes("run.py"), false);
        assert.match(page, /This file cannot be shown here/);
        const seen = seenOn(first.text);
        assert.equal((await post({ seen, verdict: "approve" })).status, 422);
        assert.equal((await post({ seen, verdict: "approve", looked: "on" })).status, 200);
      },
    ));

  test("guards the idea, and a film waiting without one in its record is approvable", () =>
    withResearch(
      { "research/subject.md": "# S\n" },
      async ({ film, read, post }) => {
        const before = await read();
        put(film, "idea.md", "a late idea");
        const late = await post({ seen: seenOn(before.text), verdict: "approve" });
        assert.equal(late.status, 409);
        const shown = await read();
        assert.match(shown.text, /a late idea/);
        put(film, "idea.md", "another, longer idea");
        assert.equal((await post({ seen: seenOn(shown.text), verdict: "approve" })).status, 409);
        const last = await read();
        assert.equal((await post({ seen: seenOn(last.text), verdict: "approve" })).status, 200);
      },
      ["research/subject.md"],
    ));

  test("leaves an empty section, and one at another level, where it stands", () =>
    withResearch(
      {
        "idea.md": "an idea",
        "research/subject.md":
          "# S\n\n## Summary\n\n## Next\n\nafter\n\n### Questions for you\n\nlower\n",
      },
      async ({ read }) => {
        const page = unescaped((await read()).text);
        assert.equal(page.includes('class="found'), false);
        inOrder(page, [
          ">S</h2>",
          ">Summary</h3>",
          ">Next</h3>",
          "after",
          ">Questions for you</h4>",
        ]);
      },
    ));
});

/** Words that send the owner to the note or the box beside the verdicts. */
const ASKS = /To answer, write|tick the box/;

describe("the research page once decided", () => {
  for (const verdict of ["approve", "changes"]) {
    test(`speaks of no note and no box after ${verdict}`, () =>
      withResearch(
        {
          "idea.md": "an idea",
          "research/subject.md": SUBJECT,
          "research/audience.md": `${"a".repeat(2_000_001)}\n`,
          "research/measurements/x/data.bin": Buffer.from([0, 1, 2]),
        },
        async ({ read, post }) => {
          const first = await read();
          const waiting = unescaped(first.text);
          assert.match(waiting, /To answer, write/);
          assert.match(waiting, /film folder, then tick the box/);
          assert.match(waiting, /Only the start of this file is shown\. Open it/);
          const fields = { seen: seenOn(first.text), verdict, looked: "on", note: "n" };
          assert.equal((await post(fields)).status, 200);
          const after = unescaped((await read()).text);
          assert.doesNotMatch(after, ASKS);
          assert.match(after, /This file cannot be shown here: [^<]*film folder\./);
          assert.match(after, /Only the start of this file is shown\./);
        },
      ));
  }

  test("gives no hint under an answer that begins with None", () =>
    withResearch(
      { "research/subject.md": "# S\n\n## Questions for you\n\nNone, the idea is clear.\n" },
      async ({ read }) => {
        const page = unescaped((await read()).text);
        assert.match(page, /None, the idea is clear\./);
        assert.doesNotMatch(page, /To answer, write/);
      },
    ));
});

describe("what approving starts", () => {
  test("is not new ideas once one is chosen", () =>
    withHome(async ({ home, film }) => {
      const stage = (id: string, expects: string[]) => {
        return { id, gate: id, agent: "a", skill: "s", refs: [], allowedJobs: [], expects };
      };
      const stages = [stage("research", ["research/"]), stage("concept", ["concepts.md"])];
      writeRegistry([{ dir: film, definition: { mode: "film", stages } }], home);
      put(film, "idea.md", "an idea");
      put(film, "research/subject.md", "# S\n");
      put(film, "concepts.md", "# Ideas\n");
      const client = await reach({ home });
      const approve = async (id: string, pick?: string) => {
        const gate_id = `toy.${id}`;
        await client.gateDecide({ gate_id, verdict: "approve", ...(pick ? { pick } : {}) });
      };
      await client.submit({ film, step: "research" });
      const url = (await client.gateOpen({ film, stage: "research" })).url;
      const read = async () => unescaped(await (await fetch(url)).text());
      assert.match(await read(), /Approving starts the ideas:/);
      await approve("research");
      const options = [{ id: "one", line: "One." }];
      await client.submit({ film, step: "concept", options });
      await client.gateOpen({ film, stage: "concept" });
      await approve("concept", "one");
      put(film, "idea.md", "an idea, and one more word");
      await client.submit({ film, step: "research" });
      await client.gateOpen({ film, stage: "research" });
      const again = await read();
      assert.match(again, /Waiting for your decision\./);
      assert.doesNotMatch(again, /Approving starts the ideas|you choose one before/);
      assert.match(again, /<p id="starts">You have already chosen an idea\./);
    }));
});
