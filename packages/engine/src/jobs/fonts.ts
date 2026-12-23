/**
 * The web fonts of a film, kept with it in `fonts/kept/`. While the CLI draws, its requests to the
 * two font hosts come to a server of this job on 127.0.0.1, which answers from the film's own
 * copy, else from the renderer's cache (copied, so a film drawn before keeps its bytes), else from
 * the network: a whole family, so a later change of text draws offline. A family of more than
 * `MOST_FILES` font files is kept for the letters asked, as the renderer asks. What it could not
 * fetch is told to the caller, who draws with the stand-in and does not keep it as done.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { filmPath, inside } from "../film/confine.ts";

/** The film's copy of what was fetched. */
export const KEPT_FONTS = "fonts/kept";
/** A family of more font files than this is kept letter by letter. */
export const MOST_FILES = 200;
const CSS_MAX = 4 * 2 ** 20;
const FONT_MAX = 8 * 2 ** 20;
const ANSWER_MS = 20_000;
const CSS_HOST = "fonts.googleapis.com";
const FONT_HOST = "fonts.gstatic.com";

/** Loaded into the CLI's process: its font requests go to the job's server. */
export const FONT_PRELOAD = `
const to = process.env.FRAMEVISE_FONT_PROXY;
if (to) {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    let url;
    const written = String(input?.url ?? input);
    try { url = new URL(written); } catch {}
    if (!/^fonts\\.(googleapis|gstatic)\\.com$/.test(url?.hostname)) return real(input, init);
    const headers = { ...init?.headers, "x-framevise-url": written };
    return real(to + "/" + url.hostname + url.pathname + url.search, { ...init, headers });
  };
}
`;

/** What a job's drawing did with fonts. */
export interface FontUse {
  /** Families drawn from letter-by-letter copies, which a whole copy later replaces. */
  letters: string[];
  /** A sentence for each family a stand-in may have been drawn for. */
  standIns: string[];
  /** Families asked for that neither the source nor this Mac has. */
  unknown: string[];
}

export type FontFetch = (url: string, init: RequestInit) => Promise<Response>;

/** The weights the renderer's own package holds, by the family it asks the source for. */
const BUNDLED: Record<string, number[]> = {
  "league gothic": [400],
  "archivo black": [400],
};
for (const name of ["inter", "montserrat", "outfit", "nunito", "playfair display", "roboto"]) {
  BUNDLED[name] = [400, 700, 900];
}
for (const name of ["lato", "poppins"]) BUNDLED[name] = [400, 700, 900];
for (const name of [
  ...["oswald", "space mono", "ibm plex mono", "jetbrains mono", "eb garamond"],
  ...["source code pro", "open sans", "noto sans", "noto sans jp"],
]) {
  BUNDLED[name] = [400, 700];
}
/** The letters those bundled weights hold, as ranges of code points. */
const BUNDLED_LETTERS = [
  [0, 0xff],
  [0x131, 0x131],
  [0x152, 0x153],
  [0x2bb, 0x2bc],
  [0x2c6, 0x2c6],
  [0x2da, 0x2dc],
  [0x304, 0x304],
  [0x308, 0x308],
  [0x329, 0x329],
  [0x2000, 0x206f],
  [0x2074, 0x2074],
  [0x20ac, 0x20ac],
  [0x2122, 0x2122],
  [0x2191, 0x2191],
  [0x2193, 0x2193],
  [0x2212, 0x2212],
  [0x2215, 0x2215],
  [0xfeff, 0xfeff],
  [0xfffd, 0xfffd],
] as const;
const bundledLetters = (text: string) =>
  [...text].every((c) => {
    const at = c.codePointAt(0) as number;
    return BUNDLED_LETTERS.some(([from, to]) => at >= from && at <= to);
  });

const slugOf = (family: string) =>
  family
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "font";
const sha = (kind: "sha1" | "sha256", text: string) => createHash(kind).update(text).digest("hex");
const fontName = (url: string) => `${sha("sha1", url).slice(0, 12)}.woff2`;

const isFont = (b: Buffer) =>
  b.length >= 48 && b.readUInt32BE(0) === 0x774f4632 && b.readUInt32BE(8) === b.length;

/** The font files a stylesheet names; undefined when it is not one that names only those. */
function filesOf(css: string): string[] | undefined {
  if (!/@font-face/i.test(css) || /@import/i.test(css)) return undefined;
  const urls = [...css.matchAll(/url\(\s*['"]?([^'")]*)/gi)].map((m) => m[1] as string);
  return urls.every((u) => u.startsWith(`https://${FONT_HOST}/`)) ? [...new Set(urls)] : undefined;
}

/** A regular file of at most `max` bytes, no link followed to it. */
function read(path: string, max: number): Buffer | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    return stat.isFile() && stat.size <= max ? readFileSync(fd) : undefined;
  } finally {
    closeSync(fd);
  }
}

/** The renderer's own cache, and its read-only seed when one is set. */
const rendererCaches = () =>
  [
    process.env.HYPERFRAMES_FONT_CACHE_DIR || join(homedir(), ".cache/hyperframes/fonts"),
    process.env.HYPERFRAMES_FONT_SEED_CACHE_DIR,
  ].filter((dir): dir is string => !!dir);

const MAC_FONTS = [
  "/System/Library/Fonts",
  "/System/Library/Fonts/Supplemental",
  "/Library/Fonts",
  join(homedir(), "Library/Fonts"),
];

/** Whether a font file of this Mac is named for the family, as the renderer looks for one. */
function onMac(family: string): boolean {
  const want = family.toLowerCase().replace(/[^a-z0-9]/g, "");
  return MAC_FONTS.some((dir) => {
    try {
      return readdirSync(dir).some((f) =>
        f
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "")
          .startsWith(want),
      );
    } catch {
      return false;
    }
  });
}

/** Whether the film holds a whole copy of the family. */
export function hasWhole(film: string, family: string): boolean {
  const path = join(film, KEPT_FONTS, slugOf(family), "whole.css");
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

/** What a page's text files say of fonts. */
export interface Pages {
  /** The first family of each list they write, lower case. */
  first: Set<string>;
  weights: number[];
  /** Whether they hold a letter the bundled weights lack. */
  letters: boolean;
}

const TEXT = /\.(html?|css|[cm]?[jt]sx?|svg|json)$/i;
const SKIPPED = /^(node_modules|\.hyperframes|\.fv|renders|\.git)$/i;

function textFiles(project: string): [string, string][] {
  const found: [string, string][] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED.test(entry.name)) walk(path);
      } else if (entry.isFile() && TEXT.test(extname(entry.name))) {
        const bytes = read(path, 2 * 2 ** 20);
        if (bytes) found.push([path, bytes.toString("utf8")]);
      }
    }
  };
  walk(project);
  return found;
}

/** A web address of a font, as a link, an `@import`, a `url()` or a script writes one. */
const WEB_FONT =
  /fonts\.(?:googleapis\.com|bunny\.net)\/(?:css|icon)|fonts\.gstatic\.com\/s\/|use\.typekit\.net\/\w|url\(\s*\\?['"]?https?:\/\/[^)'"\s]+\.(?:woff2?|ttf|otf)/i;
const UPWARD_FONT = /(?:\.\.\/)+[^'"()\s]*\.(?:woff2?|ttf|otf)/gi;

/**
 * Reads a project's pages, styles and scripts, and refuses, by file and line, a font the renderer
 * would ask the web for by its address, or one outside the project folder, which it cannot read.
 */
export function readPages(project: string): Pages {
  const first = new Set<string>();
  const weights = new Set<number>();
  let letters = false;
  const root = resolve(project);
  for (const [path, text] of textFiles(root)) {
    const name = relative(root, path);
    for (const [i, line] of text.split("\n").entries()) {
      const where = `${name} line ${i + 1}`;
      if (WEB_FONT.test(line)) {
        throw new Error(
          `${where} names a font by its web address: put the font file in fonts/ beside the page ` +
            "and name it with @font-face, or name only the family",
        );
      }
      for (const [up] of line.matchAll(UPWARD_FONT)) {
        if (inside(root, resolve(dirname(path), up))) continue;
        throw new Error(
          `${where} names ${up}, outside this page's folder, which the renderer cannot read: ` +
            "put the font file in fonts/ beside the page and name it there",
        );
      }
    }
    for (const m of text.matchAll(/font-family\s*[:=]\s*\\?(['"]?)\s*\\?(['"]?)([^'",;}\\<]+)/gi)) {
      first.add((m[3] as string).trim().toLowerCase());
    }
    for (const m of text.matchAll(/font(?:-weight)?\s*[:=]\s*[^;{}<>\n]*?\b([1-9]00|bold)\b/gi)) {
      weights.add(m[1] === "bold" ? 700 : Number(m[1]));
    }
    if (/<(?:b|strong|h[1-6]|th)[\s>]/i.test(text)) weights.add(700);
    if (/\.html?$/i.test(path) && !bundledLetters(text)) letters = true;
  }
  return { first, weights: [...weights, 400].sort(), letters };
}

/** The sentence for a family that could not be fetched; undefined where the renderer has it all. */
function standIn(family: string, pages: Pages): string | undefined {
  const bundled = BUNDLED[family.toLowerCase()];
  const lacking = pages.weights.filter((w) => !bundled?.includes(w));
  if (bundled && lacking.length === 0 && !pages.letters) return undefined;
  const weights = [...new Set(lacking.length > 0 ? lacking : pages.weights)].join(" and ");
  return (
    `drawn with a stand-in because ${family} ${weights} could not be fetched; it will be drawn ` +
    "again when it can: connect and render again, or put the font file in the film's fonts/ (for " +
    "a beat's page, in the beat's folder) and name it with @font-face"
  );
}

/**
 * The server a job's CLI asks for fonts. `use` tells what has been asked since it began; `close`
 * ends it.
 */
export async function fontServer(film: string, pages: Pages, fetcher: FontFetch = fetch) {
  const letters = new Set<string>();
  const failed = new Set<string>();
  const unknown = new Set<string>();
  /** The family each font file was asked for under, and its weights. */
  const owners = new Map<string, { family: string; weights: string }>();
  const token = randomBytes(16).toString("hex");

  const kept = (slug: string, name: string) => filmPath(film, `${KEPT_FONTS}/${slug}/${name}`);
  const keep = (slug: string, name: string, bytes: Buffer | string) => {
    const path = kept(slug, name);
    mkdirSync(dirname(path), { recursive: true });
    const part = `${path}.${randomBytes(6).toString("hex")}.part`;
    writeFileSync(part, bytes, { flag: "wx" });
    renameSync(part, path);
  };

  /** A download of at most `max` bytes; a status, or 0 when there was no whole answer. */
  const get = async (url: string, max: number, headers: Record<string, string>) => {
    try {
      const response = await fetcher(url, {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      if (!response.ok) return { status: response.status };
      const parts: Uint8Array[] = [];
      let length = 0;
      for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
        length += part.length;
        if (length > max) return { status: 0 };
        parts.push(part);
      }
      return { status: 200, body: Buffer.concat(parts) };
    } catch {
      return { status: 0 };
    }
  };

  /** The film's copy of a font file, else the renderer's, copied; undefined when neither has it. */
  const localFont = (slug: string, url: string): Buffer | undefined => {
    const name = fontName(url);
    const own = read(kept(slug, name), FONT_MAX);
    if (own && isFont(own)) return own;
    for (const root of rendererCaches()) {
      const theirs = read(join(root, slug, name), FONT_MAX);
      if (theirs && isFont(theirs)) {
        note(slug, name, url, "copied from the renderer's cache");
        keep(slug, name, theirs);
        return theirs;
      }
    }
    return undefined;
  };

  const note = (slug: string, file: string, url: string, how: string) => {
    const of = owners.get(url);
    const line =
      `${file}: ${of?.family ?? slug}, weight ${of?.weights ?? "unknown"}, ${url}, ${how} on ` +
      `${new Date().toISOString().slice(0, 10)}\n`;
    const before = read(kept(slug, "from.txt"), CSS_MAX)?.toString("utf8") ?? "";
    keep(slug, "from.txt", before + line);
  };

  const owning = (family: string, css: string) => {
    for (const [block] of css.matchAll(/@font-face\s*\{[^}]*\}/gi)) {
      const url = /url\(\s*['"]?([^'")]*)/i.exec(block)?.[1];
      if (!url) continue;
      const weight = /font-weight:\s*([\d ]+)/i.exec(block)?.[1]?.trim() ?? "400";
      const held = owners.get(url)?.weights.split(" ") ?? [];
      owners.set(url, { family, weights: [...new Set([...held, weight])].join(" ") });
    }
  };

  /** A letter-by-letter stylesheet, the film's or the renderer's, with every file it names. */
  const byLetters = (slug: string, url: string): string | undefined => {
    const name = sha("sha256", url);
    const candidates = [
      read(kept(slug, `${name}.css`), CSS_MAX)?.toString("utf8"),
      ...rendererCaches().map((root) => {
        const bytes = read(join(root, "_css", `${name}.json`), CSS_MAX * 2);
        try {
          return bytes && (JSON.parse(bytes.toString("utf8")) as { body?: string }).body;
        } catch {
          return undefined;
        }
      }),
    ];
    for (const css of candidates) {
      const files = typeof css === "string" ? filesOf(css) : undefined;
      if (!css || !files) continue;
      owning(slug, css);
      if (!files.every((file) => localFont(slug, file))) continue;
      keep(slug, `${name}.css`, css);
      return css;
    }
    return undefined;
  };

  const stylesheet = async (
    url: URL,
    asked: string,
    agent: string,
  ): Promise<{ status: number; body?: string }> => {
    const family = url.searchParams.get("family")?.split(":")[0] ?? "";
    const slug = slugOf(family);
    const whole = read(kept(slug, "whole.css"), CSS_MAX)?.toString("utf8");
    if (whole && filesOf(whole)) {
      owning(family, whole);
      return { status: 200, body: whole };
    }
    const before = byLetters(slug, asked);
    if (before) {
      letters.add(family);
      return { status: 200, body: before };
    }
    const all = new URL(asked);
    all.searchParams.delete("text");
    let found = await get(all.href, CSS_MAX, { "User-Agent": agent });
    let css = found.body?.toString("utf8") ?? "";
    let files = found.body ? filesOf(css) : undefined;
    let name = "whole.css";
    if (files && files.length > MOST_FILES) {
      found = await get(asked, CSS_MAX, { "User-Agent": agent });
      css = found.body?.toString("utf8") ?? "";
      files = found.body ? filesOf(css) : undefined;
      name = `${sha("sha256", asked)}.css`;
    }
    if (files) {
      owning(family, css);
      keep(slug, name, css);
      if (name !== "whole.css") letters.add(family);
      return { status: 200, body: css };
    }
    // The source has no such family: the renderer goes on to the Mac's own.
    if (found.status === 400 || onMac(family)) {
      if (!onMac(family)) unknown.add(family);
      return { status: 400 };
    }
    failed.add(family);
    return { status: 503 };
  };

  const font = async (url: string): Promise<{ status: number; body?: Buffer }> => {
    const { family } = owners.get(url) ?? { family: new URL(url).pathname.split("/")[2] ?? "" };
    const slug = slugOf(family);
    const local = localFont(slug, url);
    if (local) return { status: 200, body: local };
    const found = await get(url, FONT_MAX, {});
    if (found.body && isFont(found.body)) {
      note(slug, fontName(url), url, "fetched");
      keep(slug, fontName(url), found.body);
      return { status: 200, body: found.body };
    }
    failed.add(family);
    return { status: 503 };
  };

  const server = createServer((request, response) => {
    const [, given, host, ...rest] = (request.url ?? "").split("/");
    const url = new URL(`https://${host}/${rest.join("/")}`);
    // As the renderer wrote it: its cache and the film's are keyed by that very string.
    const written = String(request.headers["x-framevise-url"] ?? url.href);
    const answer =
      given !== token
        ? Promise.resolve({ status: 404, body: undefined })
        : host === CSS_HOST && url.pathname === "/css2"
          ? stylesheet(url, written, String(request.headers["user-agent"] ?? ""))
          : host === FONT_HOST
            ? font(written)
            : Promise.resolve({ status: 404, body: undefined });
    answer.then(
      ({ status, body }) => {
        response.statusCode = status;
        response.end(body);
      },
      () => {
        // A link or a full disk where the film keeps its fonts.
        failed.add(url.searchParams.get("family")?.split(":")[0] ?? "a font");
        response.statusCode = 503;
        response.end();
      },
    );
  });
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  server.unref();

  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${token}`,
    use: (): FontUse => ({
      letters: [...letters],
      standIns: [...failed].flatMap((family) => standIn(family, pages) ?? []),
      unknown: [...unknown].filter((family) => pages.first.has(family.toLowerCase())),
    }),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Where the fonts a frame folder was drawn with are recorded. */
const recordOf = (film: string, part: string, format: string) =>
  filmPath(film, `.fv/frames/${part}/${format}.fonts`);
/** Where the stand-ins a video was made with are recorded. */
const videoRecord = (film: string, video: string) => filmPath(film, `.fv/stand-ins/${video}.json`);

type Drawn = Pick<FontUse, "letters" | "standIns">;

function recorded(path: string): Drawn {
  try {
    const { letters = [], standIns = [] } = JSON.parse(
      read(path, CSS_MAX)?.toString("utf8") ?? "{}",
    ) as Partial<Drawn>;
    return { letters, standIns };
  } catch {
    return { letters: [], standIns: [] };
  }
}

export const drawnWith = (film: string, part: string, format: string) =>
  recorded(recordOf(film, part, format));

/** Adds what a job drew to the record of its frame folder. */
export function recordDrawn(film: string, part: string, format: string, use: Drawn): void {
  const path = recordOf(film, part, format);
  const before = recorded(path);
  const join_ = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  writeFileSync(
    path,
    JSON.stringify({
      letters: join_(before.letters, use.letters),
      standIns: join_(before.standIns, use.standIns),
    }),
  );
}

export function forgetDrawn(film: string, part: string, format: string): void {
  const path = recordOf(film, part, format);
  if (lstatSync(path, { throwIfNoEntry: false })) writeFileSync(path, "{}");
}

/** Whether frames were drawn letter by letter from a family the film has since got whole. */
export const replacedSince = (film: string, part: string, format: string) =>
  drawnWith(film, part, format).letters.some((family) => hasWhole(film, family));

/** Notes, or clears, that a video holds frames drawn with a stand-in. */
export function recordVideo(film: string, video: string, standIns: string[]): void {
  const path = videoRecord(film, video);
  if (standIns.length === 0 && !lstatSync(path, { throwIfNoEntry: false })) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ standIns }));
}

export const videoStandIns = (film: string, video: string) =>
  recorded(videoRecord(film, video)).standIns;
