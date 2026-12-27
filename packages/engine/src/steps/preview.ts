/**
 * The picture that a public page shows of itself where somebody links to it. The page's address comes
 * from a helper, who has it from the web: so it is read once, without a sign-in or a cookie, only
 * over https, only from public addresses, at every redirect again, and never more than a little.
 */
import { lookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

export interface PagePicture {
  bytes: Buffer;
  /** With its dot. */
  extension: string;
}
/** The picture of the page at `url`; undefined when it has none that may be read. */
export type PictureOf = (url: string) => Promise<PagePicture | undefined>;

const MAX_MS = 10_000;
/** The site's first page is only asked to compare, so it may not use up the time. */
const FRONT_MS = 3_000;
const PAGE_MAX = 3 * 1024 * 1024;
const PICTURE_MAX = 8 * 1024 * 1024;
const REDIRECTS = 5;

/** Every range that is not the public internet: this machine, its network, and what is reserved. */
const closed = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  closed.addSubnet(net, bits, "ipv4");
}
/** Of IPv6 only what is given out is open, without the ranges in it that lead to an IPv4 address. */
const open6 = new BlockList();
open6.addSubnet("2000::", 3, "ipv6");
const closed6 = new BlockList();
for (const [net, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  closed6.addSubnet(net, bits, "ipv6");
}

/** Whether `address` is one of the public internet. */
export function isPublic(address: string): boolean {
  if (isIP(address) === 4) return !closed.check(address, "ipv4");
  return isIP(address) === 6 && open6.check(address, "ipv6") && !closed6.check(address, "ipv6");
}

/** The address as it may be asked: https on its usual port, without a name and a password in it. */
export function askable(address: string, base?: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(address, base);
  } catch {
    return undefined;
  }
  if (url.protocol === "http:" && url.port === "") url.protocol = "https:";
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password)
    return undefined;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return isIP(host) !== 0 && !isPublic(host) ? undefined : url;
}

/** Asks for `url`; its name is looked up here, and the connection goes to what was looked at. */
function ask(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const asked = request(
      url,
      {
        agent: false,
        signal,
        headers: {
          accept: "text/html,image/*;q=0.9",
          "accept-encoding": "identity",
          "user-agent": "Mozilla/5.0 (compatible; link-preview/1.0)",
        },
        lookup: (host, options, done) => {
          lookup(host, { ...options, all: true }, (error, found) => {
            const all = Array.isArray(found) ? found : [];
            const [first] = all;
            if (error || !first) return done(error ?? new Error(`${host} is unknown`), "", 4);
            if (!all.every(({ address }) => isPublic(address))) {
              return done(new Error(`${host} is not a public address`), "", 4);
            }
            if (options.all) return done(null, all);
            done(null, first.address, first.family);
          });
        },
      },
      resolve,
    );
    asked.on("error", reject);
    asked.end();
  });
}

/** What `url` answers after its redirects, or undefined when it is no answer to read. */
async function answerOf(start: URL, signal: AbortSignal) {
  let url: URL | undefined = start;
  for (let i = 0; url && i <= REDIRECTS; i++) {
    const answer: IncomingMessage = await ask(url, signal);
    const { statusCode = 0, headers } = answer;
    if (statusCode === 200 && /^(?:identity)?$/.test(headers["content-encoding"] ?? "")) {
      return { answer, url, type: headers["content-type"] ?? "" };
    }
    answer.destroy();
    url =
      statusCode >= 300 && statusCode < 400 && headers.location
        ? askable(headers.location, url.href)
        : undefined;
  }
  return undefined;
}

/** All of it, or undefined when it is longer than `most`. */
async function allOf(answer: IncomingMessage, most: number): Promise<Buffer | undefined> {
  const parts: Buffer[] = [];
  let length = 0;
  for await (const part of answer) {
    length += part.length;
    if (length > most) {
      answer.destroy();
      return undefined;
    }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

const NAMED = [/^og:image(?::secure_url|:url)?$/i, /^twitter:image(?::src)?$/i];
const attribute = (tag: string, name: string) => {
  const [, , quoted, bare] =
    new RegExp(`\\s${name}\\s*=\\s*(?:(["'])(.*?)\\1|([^\\s"'>]+))`, "is").exec(tag) ?? [];
  return quoted ?? bare;
};
/** Some pages write the sign & as a sign, and then once more. */
const plain = (text: string) =>
  text
    .replace(/&(?:amp;)+/gi, "&")
    .replace(/&#x2f;|&#47;/gi, "/")
    .trim();

/** The address of the picture that the page `html` names for itself. */
export function pictureIn(html: string, base: string): string | undefined {
  const tags = html.match(/<(?:meta|link)\s[^>]*>/gi) ?? [];
  const named = NAMED.map((name) =>
    tags.find(
      (tag) =>
        name.test(attribute(tag, "property") ?? attribute(tag, "name") ?? "") &&
        attribute(tag, "content"),
    ),
  );
  const link = tags.find((tag) => /^image_src$/i.test(attribute(tag, "rel") ?? ""));
  const [tag] = [...named, link].filter((one) => one !== undefined);
  const address = tag && (attribute(tag, "content") ?? attribute(tag, "href"));
  return address ? askable(plain(address), base)?.href : undefined;
}

/** The address as it is meant: some pages name a picture inside the address of one that resizes it. */
function meant(address: string): string {
  try {
    const { pathname } = new URL(address);
    return decodeURIComponent(decodeURIComponent(pathname));
  } catch {
    return address;
  }
}

/** Whether a picture's address says that it is the site's own sign, and not what is on the page. */
export const isSign = (address: string): boolean => {
  const name = meant(address).split("/").pop() ?? "";
  return /(?:^|[^a-z])(?:logo|logotype|favicon|icon|placeholder)s?(?:[^a-z]|$)/i.test(name);
};

/** Whether the site led to another page than the one asked for: its consent, sign-in or first page. */
export const isAside = (asked: URL, got: URL): boolean =>
  /^(?:consent|guce|login|signin|accounts?)\./i.test(got.hostname) ||
  /(?:^|\/)(?:consent|collectconsent|sorry|login|signin|sign-in)(?:\/|$)/i.test(got.pathname) ||
  (got.pathname === "/" && asked.pathname !== "/");

/** What the page names, as soon as that part of it is here. */
async function namedIn(answer: IncomingMessage, base: string): Promise<string | undefined> {
  let html = "";
  for await (const part of answer) {
    html += part.toString("latin1");
    const found = pictureIn(html.slice(Math.max(0, html.length - part.length - 4096)), base);
    if (found || html.length > PAGE_MAX) {
      answer.destroy();
      return found;
    }
  }
  return undefined;
}

/** The picture of the site's first page: one that a page has in common with it says nothing of it. */
async function frontOf(
  { origin, pathname }: URL,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (pathname === "/") return undefined;
  try {
    const got = await answerOf(new URL(origin), signal);
    if (got && /^text\/html/i.test(got.type)) return await namedIn(got.answer, got.url.href);
    got?.answer.destroy();
  } catch {
    // A first page that does not answer tells nothing.
  }
  return undefined;
}

const SIGNS: readonly (readonly [extension: string, sign: RegExp])[] = [
  [".jpg", /^\xff\xd8\xff/],
  [".png", /^\x89PNG\r\n/],
  [".webp", /^RIFF[\s\S]{4}WEBP/],
  [".gif", /^GIF8[79]a/],
];

export const pictureOfPage: PictureOf = async (address) => {
  const start = askable(address);
  if (!start) return undefined;
  const signal = AbortSignal.timeout(MAX_MS);
  try {
    let got = await answerOf(start, signal);
    if (got && /^text\/html|^application\/xhtml/i.test(got.type)) {
      const page = got.url;
      if (isAside(start, page)) {
        got.answer.destroy();
        return undefined;
      }
      const named = await namedIn(got.answer, page.href);
      if (!named || isSign(named)) return undefined;
      const front = await frontOf(page, AbortSignal.any([signal, AbortSignal.timeout(FRONT_MS)]));
      if (front && meant(front) === meant(named)) return undefined;
      got = await answerOf(new URL(named), signal);
    }
    if (!got) return undefined;
    if (!/^image\//i.test(got.type)) {
      got.answer.destroy();
      return undefined;
    }
    const bytes = await allOf(got.answer, PICTURE_MAX);
    const start16 = bytes?.subarray(0, 16).toString("latin1") ?? "";
    const extension = SIGNS.find(([, sign]) => sign.test(start16))?.[0];
    return bytes && extension ? { bytes, extension } : undefined;
  } catch {
    return undefined;
  }
};
