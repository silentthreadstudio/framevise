/**
 * The server a job's CLI asks for fonts, and the film's copy of them in `fonts/kept/`. It answers
 * from that copy, else from the renderer's cache (copied, so a film drawn before keeps its bytes),
 * else from the network: a whole family, so a later change of text draws offline. A family of more
 * than `MOST_FILES` font files is kept for the letters asked, as the renderer asks. What it cannot
 * give it answers 400, so the renderer goes on to the Mac's own fonts, as it does online.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { filmPath } from "../../film/confine.ts";
import { pageScript, type Said } from "./page.ts";

/** The film's copy of what was fetched. */
export const KEPT_FONTS = "fonts/kept";
/** A family of more font files than this is kept letter by letter. */
export const MOST_FILES = 200;
const CSS_MAX = 4 * 2 ** 20;
const FONT_MAX = 8 * 2 ** 20;
const ANSWER_MS = 20_000;
/** The most an answer from the page may hold. */
const SAID_MAX = 2 ** 20;
const CSS_HOST = "fonts.googleapis.com";
const FONT_HOST = "fonts.gstatic.com";

export type FontFetch = (url: string, init: RequestInit) => Promise<Response>;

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

/** Whether the film holds a whole copy of the family. */
export function hasWhole(film: string, family: string): boolean {
  const path = join(film, KEPT_FONTS, slugOf(family), "whole.css");
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

/** What the page said of the pictures taken since `begin`. */
export interface Asked {
  /** How many pictures it was asked before, `fv-none` there to measure with. */
  pictures: number;
  said: Said[];
  unseen: string[];
  /** The other web hosts it asked for a font. */
  web: string[];
}

/**
 * One job's server: `use` tells what it gave and could not give, `asked` what the page said;
 * `close` ends it.
 */
export async function fontServer(film: string, fetcher: FontFetch = fetch) {
  const letters = new Set<string>();
  const served = new Set<string>();
  const failed = new Set<string>();
  /** Families this server made a whole copy of. */
  const whole = new Set<string>();
  let pictures = 0;
  const said = new Map<string, Said>();
  const unseen = new Set<string>();
  const web = new Set<string>();
  const hear = (body: string) => {
    const told = JSON.parse(body) as { web?: string; answer?: Partial<Asked> & { blankOk?: true } };
    if (typeof told.web === "string") web.add(told.web);
    if (!told.answer?.blankOk) return;
    pictures++;
    for (const text of told.answer.said ?? []) said.set(JSON.stringify(text), text);
    for (const where of told.answer.unseen ?? []) unseen.add(where);
  };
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
    const held = read(kept(slug, "whole.css"), CSS_MAX)?.toString("utf8");
    if (held && filesOf(held)) {
      owning(family, held);
      served.add(family);
      return { status: 200, body: held };
    }
    const before = byLetters(slug, asked);
    if (before) {
      letters.add(family);
      served.add(family);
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
      (name === "whole.css" ? whole : letters).add(family);
      served.add(family);
      return { status: 200, body: css };
    }
    // Where the source has no such family, nothing failed.
    if (found.status !== 400) failed.add(family);
    return { status: 400 };
  };

  /** A `<link>` may name several families in one address: one stylesheet for each. */
  const stylesheets = async (url: URL, written: string, agent: string) => {
    const families = url.searchParams.getAll("family");
    if (families.length < 2) return stylesheet(url, written, agent);
    const bodies: string[] = [];
    for (const family of families) {
      const one = new URL(written);
      one.searchParams.set("family", family);
      const found = await stylesheet(one, one.href, agent);
      if (found.body) bodies.push(found.body);
    }
    return bodies.length > 0 ? { status: 200, body: bodies.join("\n") } : { status: 400 };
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
    return { status: 400 };
  };

  /** Drops the film's copy of a family the browser could not read, so the next render fetches it. */
  const drop = (family: string) => {
    rmSync(filmPath(film, `${KEPT_FONTS}/${slugOf(family)}`), { recursive: true, force: true });
  };

  /** The address the renderer wrote, if it is one of the two hosts'; else the request's own. */
  const asWritten = (given: unknown, url: URL) => {
    const at = typeof given === "string" ? URL.parse(given) : null;
    const ours = at?.protocol === "https:" && (at.host === CSS_HOST || at.host === FONT_HOST);
    return ours ? (given as string) : url.href;
  };

  const refuse = (response: ServerResponse, status: number) => {
    response.statusCode = status;
    response.end();
  };
  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const [, given, host, ...rest] = (request.url ?? "").split("/");
    if (given !== token) return refuse(response, 404);
    if (host === "page.js") return void response.end(pageScript());
    if (host === "said") {
      const parts: Buffer[] = [];
      let length = 0;
      request.on("data", (part: Buffer) => {
        length += part.length;
        if (length <= SAID_MAX) parts.push(part);
      });
      request.on("end", () => {
        try {
          hear(Buffer.concat(parts).toString("utf8"));
        } catch {}
        response.end();
      });
      return;
    }
    const address = `https://${host}/${rest.join("/")}`;
    if (!URL.canParse(address)) return refuse(response, 400);
    const url = new URL(address);
    // As the renderer wrote it: its cache and the film's are keyed by that very string.
    const written = asWritten(request.headers["x-framevise-url"], url);
    const answer =
      host === CSS_HOST && url.pathname === "/css2"
        ? stylesheets(url, written, String(request.headers["user-agent"] ?? ""))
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
        refuse(response, 400);
      },
    );
  };
  // Any process of this Mac may ask: what it asks never ends the engine.
  const server = createServer((request, response) => {
    try {
      handle(request, response);
    } catch {
      refuse(response, 400);
    }
  });
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  server.unref();

  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${token}`,
    drop,
    begin: () => {
      pictures = 0;
      said.clear();
      unseen.clear();
      web.clear();
    },
    asked: (): Asked => ({
      pictures,
      said: [...said.values()],
      unseen: [...unseen],
      web: [...web],
    }),
    use: () => ({
      letters: [...letters],
      served: [...served].filter((family) => !failed.has(family)),
      failed: [...failed],
      whole: [...whole],
    }),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
