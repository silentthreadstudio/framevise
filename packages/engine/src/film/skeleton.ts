/** What a new film's `film.json` holds: its one format, and the skeleton around it. */
import type { Format, FormatId, Runners, WindowedFilm } from "@framevise/spec";

/**
 * What a new film declares for its format, and the file its composition goes in.
 *
 * Margins are 7 % of each side in the older formats. 4:5 takes the sides' 75.6 px (7 % of 1080)
 * on all four: a feed post's name and caption sit outside the picture, though a player may lay a
 * small control over a corner. Chosen for now, until the safe areas are measured on the apps; so
 * is leaving out `decorationBelowY`. Its captions box ends where the title box does and holds two
 * lines. It has no `camera.minScale`: nothing reads it, and no 4:5 film has given a value.
 *
 * Text floors are cap heights (D89: 40 px at 1080). 9:16 is 54 and 1:1 is 50 because both are
 * watched at phone width, and 1:1 also in desktop feeds. 4:5 is 1080 wide, so a phone shows it at
 * the scale of the other two, and it is a feed post like 1:1: 50.
 */
export const NEW_FORMATS: Record<FormatId, { root: string; format: Format }> = {
  "16x9": {
    root: "index.html",
    format: {
      w: 1920,
      h: 1080,
      safe: {
        title: { x: 134.4, y: 75.6, w: 1651.2, h: 928.8 },
        action: { x: 0, y: 0, w: 1920, h: 1080 },
        captions: { x: 134.4, y: 864, w: 1651.2, h: 140.4 },
      },
      floors: { textPx: 40, labelCapPx: 40 },
      camera: { minScale: 0.55 },
    },
  },
  "9x16": {
    root: "vertical.html",
    format: {
      w: 1080,
      h: 1920,
      safe: {
        title: { x: 75.6, y: 134.4, w: 928.8, h: 1651.2 },
        action: { x: 0, y: 0, w: 1080, h: 1920 },
        captions: { x: 75.6, y: 1536, w: 928.8, h: 249.6 },
        decorationBelowY: 1330,
      },
      floors: { textPx: 54, labelCapPx: 54 },
      camera: { minScale: 0.62 },
    },
  },
  "1x1": {
    root: "square.html",
    format: {
      w: 1080,
      h: 1080,
      safe: {
        title: { x: 75.6, y: 75.6, w: 928.8, h: 928.8 },
        action: { x: 0, y: 0, w: 1080, h: 1080 },
        captions: { x: 75.6, y: 864, w: 928.8, h: 140.4 },
      },
      floors: { textPx: 50, labelCapPx: 50 },
      camera: { minScale: 0.5 },
    },
  },
  "4x5": {
    root: "portrait.html",
    format: {
      w: 1080,
      h: 1350,
      safe: {
        title: { x: 75.6, y: 75.6, w: 928.8, h: 1198.8 },
        action: { x: 0, y: 0, w: 1080, h: 1350 },
        captions: { x: 75.6, y: 1074.4, w: 928.8, h: 200 },
      },
      floors: { textPx: 50, labelCapPx: 50 },
    },
  },
};

/**
 * The `film.json` a new film starts from, designed in one format; others are added on request. The
 * schema needs a beat or a window, so it has one placeholder window. It lists no source yet.
 */
export function skeleton(
  slug: string,
  id: FormatId,
  runners: Runners,
  { title = slug, after }: { title?: string | undefined; after?: string | undefined } = {},
): WindowedFilm {
  const { root, format } = NEW_FORMATS[id];
  return {
    $schema: "film.v0.json",
    specVersion: 0,
    id: slug,
    title,
    ...(after === undefined ? {} : { after }),
    fps: 30,
    runners,
    formats: { [id]: format },
    world: { seed: 0, tokens: {}, text: {} },
    composition: { roots: { [id]: root }, windows: [{ id: "film", from: 0, to: 1 }] },
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
  };
}
