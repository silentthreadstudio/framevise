/**
 * The runner versions framevise seeds a new film with. A film pins its own (`film.runners`) and
 * renders at that pin; this is only the value an importer or `framevise new` writes first. The
 * release manifest's `requirements.hyperframes` is a separate per-release value.
 */

/** The HyperFrames version a new film pins (hyperframes 0.10.52, Apache-2.0). */
export const DEFAULT_HYPERFRAMES_VERSION = "0.10.52";

/**
 * The version of framevise's own pages: what a page has to set, and the browser it is drawn in.
 * No new film pins it yet.
 */
export const DEFAULT_PAGE_VERSION = "1.0.0";
