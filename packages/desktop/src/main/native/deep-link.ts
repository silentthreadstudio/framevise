/**
 * Deep links: `framevise://gate/<id>`. A link is untrusted input, so anything else is ignored.
 * The link is matched as written, never through a URL parser, so normalisation (user info, dot segments,
 * stripped control characters) can never turn a different string into a gate id.
 */

export const SCHEME = "framevise";

const PREFIX = `${SCHEME}://`;

/** One path segment: letters, digits, `.`, `_` and `-`, starting with a letter or digit. */
const GATE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** True when the string starts with the scheme, in any case (URL schemes are case-insensitive). */
function hasScheme(link: string): boolean {
  return link.slice(0, PREFIX.length).toLowerCase() === PREFIX;
}

/** The gate id a deep link names, or undefined when the string is not exactly a gate link. */
export function gateIdFromUrl(link: string): string | undefined {
  if (!hasScheme(link)) return undefined;
  const rest = link.slice(PREFIX.length);
  if (!rest.startsWith("gate/")) return undefined;
  const id = rest.slice("gate/".length);
  return GATE_ID.test(id) ? id : undefined;
}

/** The deep link for a gate id. */
export function gateUrl(gateId: string): string {
  return `${PREFIX}gate/${gateId}`;
}

/** The deep links in a command line: how Windows and Linux hand a link to the app. */
export function deepLinksIn(argv: readonly string[]): string[] {
  return argv.filter(hasScheme);
}
