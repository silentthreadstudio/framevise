import { text } from "../lib/pages.ts";
import { SITE } from "../site.ts";

const icon = (size: number) => ({
  src: `/icon-${size}.png`,
  sizes: `${size}x${size}`,
  type: "image/png",
});

export const GET = () =>
  text(
    JSON.stringify({
      name: SITE.name,
      description: SITE.line,
      start_url: "/",
      display: "browser",
      background_color: "#121212",
      theme_color: "#121212",
      icons: [icon(192), icon(512)],
    }),
    "application/manifest+json",
  );
