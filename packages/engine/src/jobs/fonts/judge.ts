/**
 * What the page said of its text, joined to what the job's server gave and could not give. A
 * text's first named family F is what it asks for: a font drawn in F's place is a stand-in. A
 * letter F never held (an arrow, an emoji) falls to another font online and offline alike, and is
 * not one.
 */
import type { Said } from "./page.ts";

export interface Heard {
  said: readonly Said[];
  unseen: readonly string[];
  web: readonly string[];
  /** Families the server gave a stylesheet for, none of whose files failed. */
  served: readonly string[];
  /** Families of which something could not be downloaded. */
  failed: readonly string[];
}

export interface Verdict {
  /** A sentence for each font a stand-in was drawn for: the render is not done. */
  standIns: string[];
  /** What the author should know of a render that is done. */
  notes: string[];
  /** Families the server gave that the browser could not read. */
  broken: string[];
}

const BESIDE = "put the font file in look/fonts/ beside the page and name it with @font-face";
const notFetched = (font: string) =>
  `drawn with a stand-in because ${font} could not be fetched: connect and render again, or ${BESIDE}`;
const notThere = (family: string) =>
  `${family} is on neither this Mac nor in the film, so its text was drawn in another font: name ` +
  "it in a <style> of the page, with the exact spelling and capitals its source uses, and " +
  "framevise fetches it, or put its file in look/fonts/ beside the page with @font-face";
const unreadable = (font: string, files: string[]) =>
  `${font} could not be read from ${files.join(" or ") || "its @font-face src"}, so its text was ` +
  "drawn in another font: put a whole font file there, or take that @font-face out";
const skipping = (family: string) =>
  `${family} was not drawn: its @font-face says font-display: optional, which lets the browser ` +
  "skip a font that is not there at once: write font-display: block";

export function judge({ said, unseen, web, served, failed }: Heard): Verdict {
  const standIns = new Set<string>();
  const notes = new Set<string>();
  const broken = new Set<string>();
  const among = (list: readonly string[], family: string) =>
    list.some((f) => f.toLowerCase() === family.toLowerCase());
  for (const { named, weight, style, there, exact, own, skipped, by, ...text } of said) {
    const [first] = named;
    if (first === undefined) continue;
    const face = (family: string) =>
      `${family} ${weight}${style === "normal" ? "" : ` ${style.split(" ")[0]}`}`;
    /** The letters that none of the first `n` named families holds. */
    const past = (n: number) =>
      Object.entries(by)
        .filter(([family]) => !named.slice(0, n).includes(family))
        .map(([, letters]) => letters)
        .join("");
    if (text.broken) {
      // A family the server gave is dropped, so the next render fetches it again.
      if (among(served, first)) broken.add(first);
      const fetched = among(served, first) || among(failed, first);
      standIns.add(fetched ? notFetched(face(first)) : unreadable(face(first), text.broken));
      continue;
    }
    if (!there) {
      if (among(served, first)) broken.add(first);
      const asked = among(served, first) || among(failed, first);
      standIns.add(asked ? notFetched(face(first)) : notThere(first));
      continue;
    }
    if (skipped) {
      standIns.add(skipping(first));
      continue;
    }
    // The renderer's own faces of a family it could not complete: Inter for Helvetica 600. An
    // arrow or a tick they lack is drawn by another font online too.
    const short = !exact || past(1).replace(/[\p{Sm}\p{So}]/gu, "") !== "";
    if (own && !among(served, first) && failed.length > 0 && short) {
      standIns.add(notFetched(face(first)));
      continue;
    }
    const next = named.findIndex((family, n) => n > 0 && among(failed, family) && past(n) !== "");
    if (next > 0) {
      standIns.add(notFetched(face(named[next] as string)));
      continue;
    }
    if (!exact) notes.add(`${face(first)} has no face of its own, so the browser made one up`);
    const lacking = past(1)
      .replace(/[^\p{L}\p{N}\p{Co}]/gu, "")
      .replace(/\p{Co}/gu, (c) => `U+${c.codePointAt(0)?.toString(16).toUpperCase()}`);
    if (lacking) notes.add(`${first} has no ${lacking}, drawn in another font`);
  }
  for (const host of web) {
    standIns.add(
      `the page loads a font from ${host}, which may change or be offline: put the file in ` +
        "look/fonts/ beside the page and name it with @font-face",
    );
  }
  for (const where of unseen) notes.add(`framevise could not check the fonts of ${where}`);
  return { standIns: [...standIns], notes: [...notes], broken: [...broken] };
}
