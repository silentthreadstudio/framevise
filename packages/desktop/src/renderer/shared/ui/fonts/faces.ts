/**
 * Geist and Geist Mono, from files in the app (SOURCE.md). Declared here and not in a style sheet:
 * the bundler writes a font a sheet names into the sheet itself, which the page's policy refuses.
 */

import sans500 from "./Geist-Medium.woff2" with { type: "file" };
import sans400 from "./Geist-Regular.woff2" with { type: "file" };
import sans600 from "./Geist-SemiBold.woff2" with { type: "file" };
import mono500 from "./GeistMono-Medium.woff2" with { type: "file" };
import mono400 from "./GeistMono-Regular.woff2" with { type: "file" };
import mono600 from "./GeistMono-SemiBold.woff2" with { type: "file" };

const FACES = [
  ["Geist", "400", sans400],
  ["Geist", "500", sans500],
  ["Geist", "600", sans600],
  ["Geist Mono", "400", mono400],
  ["Geist Mono", "500", mono500],
  ["Geist Mono", "600", mono600],
] as const;

/** Each is fetched when first drawn with; until then, and for other alphabets, the system's font. */
export function addFonts(fonts: FontFaceSet): void {
  for (const [family, weight, url] of FACES) {
    fonts.add(new FontFace(family, `url("${url}")`, { weight }));
  }
}
