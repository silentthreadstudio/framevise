/** The rules of the research approval: the summary's sections, plain text and safe Markdown. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { describe } from "node:test";
import { markdown, safeAddress } from "../../src/api/room/markdown.ts";
import { isPlainText, lifted, measurementOf } from "../../src/api/room/research.ts";
import { apart } from "../helpers/apart.ts";
import { test } from "../helpers/deadline.ts";
import { HOSTILE } from "./hostile.ts";

const ROOM = join(import.meta.dirname, "../../src/api/room");

const SUBJECT = `# Subject

Intro.

## Summary

It spreads by round 5.

## Where the idea and the evidence disagree

1. Not 64 rounds.

## Questions for you

1. Who is it for? Developers.

## How it works

Rounds.
`;

describe("the three sections", () => {
  test("are lifted and not repeated in what stays", () => {
    const { sections, rest } = lifted(SUBJECT);
    assert.deepEqual(
      sections.map((s) => [s.key, s.body.trim()]),
      [
        ["summary", "It spreads by round 5."],
        ["disagree", "1. Not 64 rounds."],
        ["questions", "1. Who is it for? Developers."],
      ],
    );
    assert.equal(rest, "# Subject\n\nIntro.\n\n## How it works\n\nRounds.\n");
  });

  test("that are missing, empty, twice or inside a fence stay where they stand", () => {
    for (const text of [
      "# S\n\nNothing of the kind.\n",
      "# S\n\n## Summary\n\n## Next\n\nx\n",
      "# S\n\n## Summary\n\na\n\n## Summary\n\nb\n",
      "# S\n\n```\n## Summary\n\na\n```\n",
      "# S\n\n### Summary\n\na\n",
    ]) {
      assert.deepEqual(lifted(text), { sections: [], rest: text }, text);
    }
  });

  test("are lifted with a colon after the heading", () => {
    const { sections } = lifted(
      "## Summary:\n\na\n\n## Where the idea and the evidence disagree :\n\nb\n\n## Questions for you: ##\n\nc\n",
    );
    assert.deepEqual(
      sections.map((s) => s.key),
      ["summary", "disagree", "questions"],
    );
  });

  test("end at the next heading of their level, keeping a smaller one", () => {
    const { sections } = lifted("## summary ##\n\na\n\n### b\n\nc\n\n# D\n");
    assert.equal(sections[0]?.body.trim(), "a\n\n### b\n\nc");
  });
});

describe("plain text", () => {
  test("is UTF-8 with no control character but tab and line ends", () => {
    assert.equal(isPlainText(Buffer.from("#!/bin/sh\r\n\techo é ✓\f\n")), true);
    assert.equal(isPlainText(Buffer.from("\ufeffx")), true);
    assert.equal(isPlainText(Buffer.alloc(0)), true);
    for (const bytes of [[0], [0x1b, 0x5b], [0x7f], [0xc2, 0x85], [0xff, 0xfe, 0x61, 0]]) {
      assert.equal(isPlainText(Buffer.from(bytes)), false, String(bytes));
    }
    // A longer file is judged by the 2 MB shown, wherever the cut falls.
    assert.equal(isPlainText(Buffer.from(`${"a".repeat(1_999_999)}é\0`)), true);
  });
});

test("a measurement's record names its script and output, or nothing", () => {
  const record = { script: "run.py", output: "out.txt", date: "2026-12-24", command: "x" };
  assert.deepEqual(measurementOf(JSON.stringify(record)), {
    script: "run.py",
    output: "out.txt",
    date: "2026-12-24",
  });
  for (const text of ["", "[1]", "null", '{"script":3}']) {
    assert.deepEqual(measurementOf(text), {}, text);
  }
});

describe("Markdown of a film", () => {
  test("reads as headings, lists, emphasis, code and tables", () => {
    const html = markdown("## H\n\n- **a** and *b*\n- `c`\n\n| x | y |\n|---|---|\n| 1 | 2 |\n");
    for (const part of ["<h3>H</h3>", "<strong>a</strong>", "<em>b</em>", "<code>c</code>"]) {
      assert.ok(html.includes(part), part);
    }
    assert.match(html, /<th>x<\/th><th>y<\/th>[\s\S]*<td>1<\/td><td>2<\/td>/);
  });

  test("obeys no markup, image or script of a file", () => {
    const html = markdown(
      "<script>alert(1)</script> <img src=https://e.example/x onerror=y>\n\n![p](https://e.example/p.png)\n\n```\n</pre><style>*{}</style>\n```\n\n[a](javascript:alert(1)) [b](data:text/html,x) <file:///etc/passwd>",
    );
    assert.doesNotMatch(html, /<(script|img|style|iframe)/i);
    // The written address inside the tag is plain text, and a link to press like any other.
    assert.equal(html.match(/<a /g)?.length, 1);
    assert.match(html, /<a href="https:\/\/e\.example\/x"/);
    assert.match(html, /!\[p\]\(https:\/\/e\.example\/p\.png\)/);
  });

  test("links only http and https, showing the whole address it opens", () => {
    const html = markdown(
      "[NIST](https://csrc.nist.gov/a_(b)) then https://example.com/x?y=1. and <http://e.example/z>",
    );
    const links = [...html.matchAll(/<a href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map((m) => [
      m[1],
      m[2]?.replaceAll("<wbr>", ""),
    ]);
    for (const [href, shown] of links) assert.equal(shown, href);
    assert.deepEqual(
      links.map(([href]) => href?.replaceAll("&#38;", "&")),
      ["https://csrc.nist.gov/a_(b)", "https://example.com/x?y=1", "http://e.example/z"],
    );
    assert.match(html, /NIST \(<a /);
    assert.match(html, /rel="noreferrer noopener" target="_blank"/);
  });

  test("shows a look-alike's real host and refuses a name in the address", () => {
    assert.equal(safeAddress("https://аpple.com/"), "https://xn--pple-43d.com/");
    for (const no of [
      "https://apple.com@evil.example/",
      "https://a:b@evil.example/",
      "ftp://e.example/",
      "javascript:alert(1)",
      "//e.example/",
      "http:e.example",
    ]) {
      assert.equal(safeAddress(no), undefined, no);
    }
  });

  test("is not held by a hostile file", () => {
    const code = `const { markdown } = await import(${JSON.stringify(join(ROOM, "markdown.ts"))});
      const lengths = [
        "[".repeat(200_000),
        "<http://".repeat(30_000),
        "http://e.example/" + ".".repeat(200_000) + "x",
        "*a ".repeat(70_000),
        "|" + "a|".repeat(20_000) + "\\n|" + "-|".repeat(20_000) + "\\n" + "|b|\\n".repeat(20_000),
        "|".repeat(3) + " ".repeat(100_000) + "x",
      ].map((text) => markdown(text).length);
      process.stdout.write(JSON.stringify(lengths));`;
    const lengths = JSON.parse(apart(code)) as number[];
    assert.equal(lengths.length, 6);
    for (const length of lengths) assert.ok(length < 4_000_000, `${length} letters`);
  });
});

/** Every direction character, and a link a film tries to turn round. */
const TURNS = "\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069";

test("no direction character of a film is left to turn what is drawn", () => {
  const spoof = "\u202ehttps://evil.example/#/moc.elppa//:sptth";
  for (const turn of TURNS) {
    const html = markdown(
      `# ${turn}h\n\n${turn}p \`${turn}c\` [${turn}l](https://e.example/) ![${turn}i](x)\n\n| ${turn}t |\n|---|\n| ${turn}d |\n\n\`\`\`\n${turn}f\n\`\`\`\n\n- ${turn}m\n> ${turn}q\n\n| ${turn}no rule |\n\n${spoof.replace("\u202e", turn)}`,
    );
    assert.equal(
      [...TURNS].some((c) => html.includes(c)),
      false,
      turn.charCodeAt(0).toString(16),
    );
  }
  // An address stands apart from the words round it, and a mark after one is not part of it.
  assert.match(
    markdown("\u05d0 https://e.example/a\u200f \u05d1"),
    /<a href="https:\/\/e\.example\/a"[^>]* dir="ltr">/,
  );
  assert.match(
    markdown("\u05e9\u05dc\u05d5\u05dd \u0645\u0631\u062d\u0628\u0627"),
    /\u05e9\u05dc\u05d5\u05dd \u0645\u0631\u062d\u0628\u0627/,
  );
});

describe("a hostile file of the largest size", () => {
  // A pattern that goes back takes hours over one; one pass takes a moment.
  const code = `const { HOSTILE } = await import(${JSON.stringify(join(import.meta.dirname, "hostile.ts"))});
    const { headed, lifted } = await import(${JSON.stringify(join(ROOM, "research.ts"))});
    const { markdown } = await import(${JSON.stringify(join(ROOM, "markdown.ts"))});
    const text = HOSTILE[JSON.parse(process.env.INPUT)]();
    lifted(text);
    headed(text, "t");
    markdown(text);
    process.stdout.write("read");`;
  for (const kind of Object.keys(HOSTILE)) {
    test(`is read to its end: ${kind}`, () => {
      assert.equal(apart(code, kind), "read");
    });
  }
});
