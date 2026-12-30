import { found, text } from "../lib/pages.ts";

export const GET = () =>
  text(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${found.map(({ url }) => `  <url><loc>${url}</loc></url>`).join("\n")}
</urlset>
`,
    "application/xml",
  );
