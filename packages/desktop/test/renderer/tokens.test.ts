import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const DESKTOP = resolve(import.meta.dirname, "../..");
const RENDERER = join(DESKTOP, "src/renderer");
const UI = join(RENDERER, "shared/ui");
const TOKENS = join(UI, "tokens.css");

const sources = readdirSync(RENDERER, { recursive: true, encoding: "utf8" })
  .filter((name) => /\.(css|ts|tsx|html)$/.test(name))
  .map((name) => join(RENDERER, name));

const NAMED =
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen".split(
    " ",
  );

/** The colours a source writes out itself. `transparent`, `currentColor` and `var()` are not one. */
function colourLiterals(name: string, source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|(?<![:\w])\/\/.*$/gm, "");
  const found =
    code.match(
      /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi,
    ) ?? [];
  const named = new RegExp(`(?<![-\\w.])(?:${NAMED.join("|")})(?![-\\w(])`, "gi");
  const values = name.endsWith(".css")
    ? [...code.matchAll(/[\w-]+\s*:\s*([^;{}]+)(?=[;}])/g)].map((m) =>
        (m[1] as string).replace(/var\([^)]*\)|"[^"]*"/g, ""),
      )
    : [
        ...code.matchAll(
          /(?:color|background|fill|stroke|border\w*|outline|shadow)\w*\s*[=:]\s*\{?\s*["'`]([^"'`]*)/gi,
        ),
      ].map((m) => m[1] as string);
  return [...found, ...values.flatMap((value) => value.match(named) ?? [])];
}

test("no colour is written outside tokens.css", () => {
  const written = sources
    .filter((path) => path !== TOKENS)
    .flatMap((path) =>
      colourLiterals(path, readFileSync(path, "utf8")).map(
        (c) => `${relative(RENDERER, path)}: ${c}`,
      ),
    );
  expect(written).toEqual([]);
});

test("a written colour is seen in every form, and a keyword is not one", () => {
  expect(colourLiterals("a.css", "a { color: #fff; border: 1px solid rebeccapurple; }")).toEqual([
    "#fff",
    "rebeccapurple",
  ]);
  expect(colourLiterals("a.css", "a { background: rgb(0 0 0); }")).toEqual(["rgb("]);
  expect(colourLiterals("a.tsx", 'const a = <p style={{ color: "red" }} />;')).toEqual(["red"]);
  expect(
    colourLiterals("a.css", "a { white-space: nowrap; color: currentColor; fill: var(--red); }"),
  ).toEqual([]);
});

const tokens = new Map(
  [...readFileSync(TOKENS, "utf8").matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [
    m[1] as string,
    m[2] as string,
  ]),
);

function luminance(token: string): number {
  const hex = tokens.get(token);
  if (!hex) throw new Error(`no colour --${token}`);
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Grounds from the darkest a screen uses to the fill of a pressed choice. */
const QUIET = ["well", "win", "bar", "panel", "raise"];
const BUT_SEGMENT = [...QUIET, "raise-2", "sel"];
const ALL = [...BUT_SEGMENT, "segment-on"];

/** What may be drawn on what: the text or edge, then the grounds it is allowed on. */
const TEXT: [string, string[]][] = [
  ["text", ALL],
  ["owner", ALL],
  ["text-2", BUT_SEGMENT],
  ["agent", BUT_SEGMENT],
  ["text-3", QUIET],
  ["stamp", QUIET],
  ["on-stamp", ["stamp", "stamp-hover"]],
];
const EDGES: [string, string[]][] = [
  ["edge", [...QUIET, "raise-2"]],
  ["focus", ALL],
  ["owner", ALL],
  ["text", ALL],
  ["stamp", QUIET],
  // The black rim of a mark drawn on a picture.
  ["mark-edge", ["owner"]],
];

describe("contrast", () => {
  test.each(TEXT)("--%s reads at 4.5:1 or more on each ground it is used on", (ink, grounds) => {
    expect(grounds.filter((ground) => contrast(ink, ground) < 4.5)).toEqual([]);
  });

  test.each(EDGES)("--%s as an edge or mark stands at 3:1 or more", (edge, grounds) => {
    expect(grounds.filter((ground) => contrast(edge, ground) < 3)).toEqual([]);
  });

  test("the measure itself: white on black is 21:1", () => {
    tokens.set("black-for-the-test", "#000000");
    expect(contrast("focus", "black-for-the-test")).toBeCloseTo(21, 5);
  });
});

describe("the fonts", () => {
  const fonts = join(UI, "fonts");
  const listed = [
    ...readFileSync(join(fonts, "SOURCE.md"), "utf8").matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm),
  ];

  test("are the release's files, unchanged, with their licence", () => {
    const here = readdirSync(fonts).filter((name) => /\.woff2$|^OFL\.txt$/.test(name));
    expect(listed.map((m) => m[2]).sort()).toEqual(here.sort());
    for (const [, sum, name] of listed) {
      const bytes = readFileSync(join(fonts, name as string));
      expect(`${name} ${createHash("sha256").update(bytes).digest("hex")}`).toBe(`${name} ${sum}`);
    }
  });

  test("ship in the app with the licence beside them, and nothing is fetched", () => {
    expect(readFileSync(join(DESKTOP, "electron-builder.yml"), "utf8")).toContain(
      "from: src/renderer/shared/ui/fonts/OFL.txt",
    );
    for (const path of sources.filter((path) => path.endsWith(".css"))) {
      expect(readFileSync(path, "utf8")).not.toMatch(/url\(\s*["']?(https?:)?\/\//);
    }
  });
});
