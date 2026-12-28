import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const DESKTOP = resolve(import.meta.dirname, "../..");
const RENDERER = join(DESKTOP, "src/renderer");
const UI = join(RENDERER, "shared/ui");
const TOKENS = join(UI, "tokens.css");

const sources = readdirSync(RENDERER, { recursive: true, encoding: "utf8" })
  .filter((name) => /\.(css|ts|tsx|html|svg)$/.test(name))
  .map((name) => join(RENDERER, name));

const NAMED =
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen".split(
    " ",
  );

/** The system's colours, and those of them that are no other word in a script. */
const SYSTEM =
  "accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas canvastext field fieldtext graytext highlight highlighttext linktext mark marktext selecteditem selecteditemtext visitedtext".split(
    " ",
  );
const PLAINLY_SYSTEM = SYSTEM.filter((n) => !["canvas", "field", "highlight", "mark"].includes(n));

const word = (names: string[]) => `(?<![-\\w.])(?:${names.join("|")})(?![-\\w(])`;
const COLOURED = "(?:color|background|fill|stroke|border|outline|shadow)[\\w-]*";

/** The colours a source writes out itself. `transparent`, `currentColor` and `var()` are not one. */
function written(name: string, source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|(?<![:\w])\/\/.*$/gm, "");
  const found =
    code.match(
      /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi,
    ) ?? [];
  const all = (pattern: string) => [...code.matchAll(new RegExp(pattern, "gi"))];
  const inside = (patterns: string[]) =>
    patterns
      .flatMap(all)
      .flatMap(
        (m) =>
          (m[1] as string)
            .replace(/var\([^)]*\)|"[^"]*"/g, "")
            .match(new RegExp(word([...NAMED, ...SYSTEM]), "gi")) ?? [],
      );
  if (name.endsWith(".css")) return [...found, ...inside(["[\\w-]+\\s*:\\s*([^;{}]+)(?=[;}])"])];
  return [
    ...found,
    // A string that is a colour and nothing else: a constant, either side of a ternary, an argument.
    ...all(`(["'\`])\\s*(${[...NAMED, ...PLAINLY_SYSTEM].join("|")})\\s*\\1`).map(
      (m) => m[2] as string,
    ),
    ...inside([
      // A property and its value, as an object, an attribute or inside a string.
      `${COLOURED}\\s*=\\s*\\{?\\s*["'\`]([^"'\`]*)`,
      `${COLOURED}\\s*:\\s*["'\`]?([^;{}"'\`]+)`,
      `setProperty\\(\\s*["'\`][^"'\`]*["'\`]\\s*,\\s*["'\`]([^"'\`]*)`,
      // A line or a shadow written whole.
      `\\b(?:solid|dashed|dotted|double)\\s+([a-z]+)`,
    ]),
  ];
}

/** Each once, however many ways it was found. */
const colourLiterals = (name: string, source: string) => [...new Set(written(name, source))];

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
  expect(
    colourLiterals("a.tsx", 'document.createElement("canvas"); const mark = "field";'),
  ).toEqual([]);
});

test.each([
  ["a.css", "a { color: color(display-p3 1 0 0); }"],
  ["a.css", "a { color: CanvasText; background: Canvas; }"],
  ["a.tsx", 'const WARN = "red";'],
  ["a.tsx", '<p style={{ color: bad ? "red" : undefined }} />'],
  ["a.tsx", 'e.style.setProperty("color", "red");'],
  ["a.tsx", 'e.style.setProperty("background", "Canvas");'],
  ["a.tsx", "const s = `color: red`;"],
  ["a.tsx", "const s = `1px solid tomato`;"],
  ["a.tsx", 'const c = "ButtonFace";'],
  ["index.html", '<meta name="theme-color" content="red">'],
])("a colour is seen in %s: %s", (name, source) => {
  expect(colourLiterals(name, source)).not.toEqual([]);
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

/** The six grounds, darkest first. */
const GROUNDS = ["deck", "well", "panel", "raise", "key", "lit"];
/** Where faint words and the decision's colour are read; the two above are for keys and picks. */
const QUIET = GROUNDS.slice(0, 4);
/** The faces of a key: at rest, under the pointer, pressed, held down and the chosen one. */
const KEYS = ["key-top", "key-bottom", "key-lit-top", "key-lit-bottom", "key-down", "key-held"];
const GO = ["stamp", "go-top", "go-bottom", "go-lit-top", "go-lit-bottom", "go-down"];
const PLAY = ["play-top", "play-bottom", "play-lit-top", "play-lit-bottom", "play-down"];

/** What may be drawn on what: the text or edge, then the grounds it is allowed on. */
const TEXT: [string, string[]][] = [
  ["text", [...GROUNDS, ...KEYS, "choice-bottom"]],
  ["owner", GROUNDS],
  // A key under the pointer says its words in --text, so --text-2 is never on a lit face.
  ["text-2", [...GROUNDS, ...KEYS.filter((face) => !face.startsWith("key-lit"))]],
  ["agent", GROUNDS],
  ["text-3", QUIET],
  ["stamp", QUIET],
  ["on-stamp", GO],
  ["deck", PLAY],
  // On paper, and his note, which is yellow with ink on it.
  ["ink", ["paper", "paper-2", "owner"]],
  ["ink-2", ["paper", "paper-2"]],
];
const EDGES: [string, string[]][] = [
  // A field and a problem are never drawn on the lit ground.
  ["edge", GROUNDS.slice(0, 5)],
  ["focus", GROUNDS],
  ["owner", GROUNDS],
  ["text", GROUNDS],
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

/** The tokens a rule of a part's sheet gives the text, and those it fills the ground with. */
function drawn(sheet: string, selector: string): { color?: string; grounds?: string[] } {
  const css = readFileSync(join(UI, sheet), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const out: { color?: string; grounds?: string[] } = {};
  for (const [, selectors = "", body = ""] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(",").some((one) => one.trim() === selector)) continue;
    const color = /(?:^|;)\s*color:\s*var\(--([\w-]+)\)/.exec(body)?.[1];
    if (color) out.color = color;
    const fill = /(?:^|;)\s*background:\s*([^;]+)/.exec(body)?.[1];
    if (fill) out.grounds = [...fill.matchAll(/var\(--([\w-]+)\)/g)].map((m) => m[1] as string);
  }
  return out;
}

describe("a pressed button", () => {
  // Pressed by keyboard there is no pointer over it, so only its own rules and the plain one apply.
  const plain = drawn("button.css", "button:active:not(:disabled, .bare)");
  test.each([
    ["button.css", "button", "button:active:not(:disabled, .bare)"],
    ["button.css", "button.primary", "button.primary:active:not(:disabled)"],
    ["button.css", "button.quiet", "button.quiet:active:not(:disabled)"],
    ["button.css", "button.play", "button.play:active:not(:disabled)"],
    ["segmented.css", ".segmented button", ".segmented button:active:not(:disabled)"],
  ])("%s %s keeps its words at 4.5:1 or more", (sheet, rest, pressed) => {
    const look = { ...drawn(sheet, rest), ...plain, ...drawn(sheet, pressed) };
    expect(look.grounds?.length).toBeGreaterThan(0);
    for (const ground of look.grounds as string[]) {
      expect(contrast(look.color as string, ground)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("an Approve pressed down looks like neither rest nor the pointer over it", () => {
    const grounds = ["", ":hover:not(:disabled)", ":active:not(:disabled)"].map((state) =>
      drawn("button.css", `button.primary${state}`).grounds?.join(" "),
    );
    expect(new Set(grounds).size).toBe(3);
  });
});

describe("a button that is pressed whole", () => {
  test("gets no face under the mouse, held down or pressed: every rule of a face leaves it out", () => {
    const css = readFileSync(join(UI, "button.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const faces = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, , body = ""]) => /background|box-shadow/.test(body))
      .flatMap(([, selectors = ""]) => selectors.split(/,(?![^(]*\))/).map((one) => one.trim()))
      // The rules of every button, not of a kind of them.
      .filter((one) => /^button(?=[:[])/.test(one) && one !== "button:disabled");
    expect(faces.length).toBeGreaterThan(4);
    expect(faces.filter((one) => !one.includes(".bare"))).toEqual([]);
    expect(drawn("button.css", "button.bare").grounds).toEqual([]);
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
