/**
 * Deep links: `framevise://gate/<id>`. A link is untrusted input, so anything else is ignored.
 */

export const SCHEME = "framevise";

/** One path segment: letters, digits, `.`, `_` and `-`, starting with a letter or digit. */
const GATE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** The gate id a deep link names, or undefined when the string is not a gate link. */
export function gateIdFromUrl(link: string): string | undefined {
  if (!URL.canParse(link)) return undefined;
  const url = new URL(link);
  if (url.protocol !== `${SCHEME}:` || url.host !== "gate" || url.search || url.hash) {
    return undefined;
  }
  const id = url.pathname.slice(1);
  return GATE_ID.test(id) ? id : undefined;
}

/** The deep link for a gate id. */
export function gateUrl(gateId: string): string {
  return `${SCHEME}://gate/${gateId}`;
}

/** The deep links in a command line: how Windows and Linux hand a link to the app. */
export function deepLinksIn(argv: readonly string[]): string[] {
  return argv.filter((arg) => arg.startsWith(`${SCHEME}://`));
}
