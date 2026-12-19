/**
 * The shell's only page until the room exists: the last gate routed and the last file dropped. In check mode it
 * also draws the sRGB test pattern the native checks capture.
 */

/** Solid patches at 1x: `columns` per row, `patch` CSS px square, from the top-left corner of a `width`×`height` page. */
export const PATTERN = {
  width: 640,
  height: 480,
  patch: 80,
  columns: 4,
  // Primaries, secondaries, greys and a few mid-saturation colours: P3 and sRGB part most on the saturated ones.
  colors: [
    "#ff0000",
    "#00ff00",
    "#0000ff",
    "#ffff00",
    "#00ffff",
    "#ff00ff",
    "#ff8000",
    "#8000ff",
    "#ffffff",
    "#c0c0c0",
    "#808080",
    "#000000",
    "#e06040",
    "#2080c0",
    "#80c040",
    "#404040",
  ],
} as const;

function patches(): string {
  const { patch, columns, colors } = PATTERN;
  return colors
    .map((color, i) => {
      const left = (i % columns) * patch;
      const top = Math.floor(i / columns) * patch;
      return `<div style="position:absolute;left:${left}px;top:${top}px;width:${patch}px;height:${patch}px;background:${color}"></div>`;
    })
    .join("");
}

const SCRIPT = `
const show = (id, text) => { document.getElementById(id).textContent = text; };
window.framevise.onGate((gateId) => show("gate", gateId));
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file) show("drop", window.framevise.pathForFile(file));
});`;

/** The page as a data URL. */
export function shellPage(options: { pattern: boolean }): string {
  const left = options.pattern ? PATTERN.patch * PATTERN.columns + 24 : 24;
  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>framevise</title></head>
<body style="margin:0;background:#111;color:#ddd;font:14px -apple-system,sans-serif">
${options.pattern ? patches() : ""}
<div style="position:absolute;left:${left}px;top:24px;right:24px">
<p>Gate: <b id="gate">none</b></p>
<p>Dropped: <code id="drop" style="word-break:break-all">drop a file here</code></p>
</div>
<script>${SCRIPT}</script></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
