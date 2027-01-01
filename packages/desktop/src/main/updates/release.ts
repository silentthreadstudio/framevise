/**
 * Where a new version is looked for, and what of GitHub's answer is used: its number and up to three
 * lines of what is new, as plain text. Everything else the answer says, addresses included, is left
 * unread: where the files lie follows from the number.
 */

export interface Source {
  /** Answers with the latest release, as GitHub's API tells it. */
  latest: string;
  /** What the addresses of a version's files begin with. */
  files(version: string): string;
  /** Where a person reads what is new. */
  page(version: string): string;
  /** Whether a request, or what one is sent on to, may go there. */
  allows(url: URL): boolean;
}

const REPOSITORY = "silentthreadstudio/framevise";

export const GITHUB: Source = {
  latest: `https://api.github.com/repos/${REPOSITORY}/releases/latest`,
  files: (version) => `https://github.com/${REPOSITORY}/releases/download/v${version}`,
  page: (version) => `https://github.com/${REPOSITORY}/releases/tag/v${version}`,
  // GitHub sends a download on to its own file servers.
  allows: ({ protocol, hostname }) =>
    protocol === "https:" &&
    (/^(api\.)?github\.com$/.test(hostname) || hostname.endsWith(".githubusercontent.com")),
};

/** What he pastes into his terminal where the app cannot be replaced from here. */
export const INSTALL = `curl -fsSL https://github.com/${REPOSITORY}/releases/latest/download/install.sh | sh`;

/** The same three below one address on this Mac. */
const local = (base: string): Source => ({
  latest: `${base}/latest`,
  files: (version) => `${base}/download/v${version}`,
  page: (version) => `${base}/tag/v${version}`,
  allows: ({ origin }) => origin === new URL(base).origin,
});

/**
 * Put in by the build of a test and by nothing else (`bun build --define`): no setting, file or
 * variable of a Mac changes where the shipped app looks.
 */
declare const FRAMEVISE_TEST_RELEASES: string | undefined;

export const SOURCE: Source =
  typeof FRAMEVISE_TEST_RELEASES === "string" ? local(FRAMEVISE_TEST_RELEASES) : GITHUB;

export const SUMS = "SHA256SUMS";
/** The app as `scripts/pack/release.ts` names it. */
export const zipOf = (version: string) => `Framevise-${version}-arm64-mac.zip`;

const VERSION = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;
const numbers = (version: string) => VERSION.exec(version)?.slice(1).map(Number);

/** Whether `one` comes after `other`; never where one of them is no plain version. */
export function isNewer(one: string, other: string): boolean {
  const [a, b] = [numbers(one), numbers(other)];
  if (!a || !b) return false;
  const at = a.findIndex((part, i) => part !== b[i]);
  return at >= 0 && (a[at] ?? 0) > (b[at] ?? 0);
}

/** As it is said: 0.2 for 0.2.0. */
export const short = (version: string) => version.replace(/^(\d+\.\d+)\.0$/, "$1");

export interface Release {
  version: string;
  news: string[];
}

/** The release an answer tells of; undefined when it is a draft, a trial or not whole yet. */
export function readRelease(answer: unknown): Release | undefined {
  const { tag_name, draft, prerelease, body, assets } = (answer ?? {}) as Record<string, unknown>;
  if (typeof tag_name !== "string" || draft !== false || prerelease !== false) return undefined;
  const version = tag_name.replace(/^v/, "");
  if (!VERSION.test(version) || !Array.isArray(assets)) return undefined;
  const names = new Set(assets.map((asset) => (asset as { name?: unknown } | null)?.name));
  if (!names.has(SUMS) || !names.has(zipOf(version))) return undefined;
  return { version, news: typeof body === "string" ? newsIn(body) : [] };
}

const LINES = 3;
/** About two lines of the card. */
const LINE_MAX = 90;

/** The first points of the notes, each as one short line of plain text. */
export function newsIn(notes: string): string[] {
  const points = notes.split(/\r?\n/).flatMap((line) => /^[-*+] +(.+)$/.exec(line)?.[1] ?? []);
  return points.map(plain).filter(Boolean).slice(0, LINES);
}

/** What a reader would see of a line of Markdown, in letters alone. */
function plain(line: string): string {
  const text = line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/\*\*|__|~~|`/g, "")
    // Control letters and those that turn the direction of a line.
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = /^.+?[.!?](?= )/.exec(text)?.[0] ?? text;
  if (sentence.length <= LINE_MAX) return sentence.replace(/\.$/, "");
  return `${sentence.slice(0, LINE_MAX).replace(/[\s,;:]*\S*$/, "")}…`;
}
