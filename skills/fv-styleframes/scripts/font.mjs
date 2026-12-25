/**
 * Gives a look its own typeface: the font files and their licence, in look/fonts/.
 *
 *   node font.mjs "<Family>" <weights> <look folder>
 *   node font.mjs "Bricolage Grotesque" 800 looks/grain/look
 *   node font.mjs "Newsreader" 500,500i looks/night/look        (i: italic)
 *
 * framevise fetches a web family only when the page's own <style> names it, and the page is locked
 * once the animatic is approved. This asks the same place, Google Fonts, whose families all have a
 * free licence. Then write in look.css, as its first line: @import "fonts/<family>.css";
 * With no network it changes nothing and says so.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const [family, weights, look] = process.argv.slice(2);
const stop = (why) => {
  console.error(why);
  process.exit(1);
};
if (!family || !/^\d{3}i?(,\d{3}i?)*$/.test(weights ?? "") || basename(look ?? "") !== "look") {
  stop('usage: node font.mjs "<Family>" <weights, as 400,700i> <a folder that is called look>');
}
/** More files than this for one weight is a script of thousands of signs: only its Latin is taken. */
const MANY = 12;
// Google sends the small woff2 files only to a browser it knows.
const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
};
const get = async (url) => {
  try {
    return await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  } catch {
    return stop(`No answer from ${new URL(url).host}: connect, or take a font that you have.`);
  }
};

// A second call keeps the weights of the first.
const plain = family.toLowerCase().replace(/[^a-z0-9]/g, "");
const list = join(look, "fonts", `${plain}.css`);
const had = [
  ...(existsSync(list) ? readFileSync(list, "utf8") : "").matchAll(
    /font-style: (\w+);\s*font-weight: (\d+)/g,
  ),
].map(([, style, weight]) => weight + (style === "italic" ? "i" : ""));
const cuts = [...new Set([...had, ...weights.split(",")])].map((w) => [
  w.endsWith("i") ? 1 : 0,
  Number.parseInt(w, 10),
]);
cuts.sort(([a, b], [c, d]) => a - c || b - d);
const query = cuts.some(([italic]) => italic)
  ? `ital,wght@${cuts.map((c) => c.join(",")).join(";")}`
  : `wght@${cuts.map(([, w]) => w).join(";")}`;
const name = encodeURIComponent(family).replaceAll("%20", "+");
const sheet = await get(`https://fonts.googleapis.com/css2?family=${name}:${query}&display=block`);
if (!sheet.ok) {
  const any = await get(`https://fonts.googleapis.com/css2?family=${name}&display=block`);
  stop(
    any.ok
      ? `${family} has no ${weights}: ask for another weight, 400 is the usual one.`
      : `Google Fonts has no family "${family}": check its spelling and capitals.`,
  );
}

const kinds = [
  ["ofl", "OFL.txt"],
  ["apache", "LICENSE.txt"],
  ["ufl", "UFL.txt"],
];
let licence;
for (const [folder, file] of kinds) {
  const found = await get(
    `https://raw.githubusercontent.com/google/fonts/main/${folder}/${plain}/${file}`,
  );
  if (found.ok) licence ??= await found.text();
}
if (!licence) stop(`No licence text was found for ${family}, so it was not taken: choose another.`);

let faces = [...(await sheet.text()).matchAll(/\/\* ([^*]+) \*\/\s*(@font-face \{[^}]+\})/g)];
if (faces.length > MANY * cuts.length) {
  faces = faces.filter(([, script]) => script.startsWith("latin"));
  console.log(`${family} has thousands of signs: only its Latin letters were taken.`);
}
if (faces.length === 0) stop(`Google Fonts gave no file of ${family}: choose another.`);
const fonts = join(look, "fonts");
mkdirSync(fonts, { recursive: true });
const files = new Map();
let css = "";
let bytes = 0;
for (const [, , face] of faces) {
  const url = /url\(([^)]+)\)/.exec(face)?.[1] ?? "";
  if (!files.has(url)) {
    const font = await get(url);
    if (!font.ok) stop(`A file of ${family} did not come: run this again.`);
    const data = Buffer.from(await font.arrayBuffer());
    files.set(url, `${plain}-${files.size + 1}.woff2`);
    writeFileSync(join(fonts, files.get(url)), data);
    bytes += data.length;
  }
  css += `${face.replace(url, `"${files.get(url)}"`)}\n`;
}
writeFileSync(list, css);
writeFileSync(join(fonts, `${plain}-licence.txt`), licence);
console.log(
  `${files.size} files, ${Math.ceil(bytes / 1024)} KB, with the licence. First line of look.css:`,
);
console.log(`@import "fonts/${plain}.css";`);
