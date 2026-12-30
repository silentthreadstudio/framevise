import { text } from "../lib/pages.ts";
import { SITE } from "../site.ts";

export const GET = () => text(`User-agent: *\nAllow: /\n\nSitemap: ${SITE.url}/sitemap.xml\n`);
