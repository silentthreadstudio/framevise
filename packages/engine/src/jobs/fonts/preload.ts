/**
 * What framevise loads into the CLI's process while it draws (Node takes it from `NODE_OPTIONS`,
 * Bun from `BUN_OPTIONS`). Font requests go to the job's server. Chrome is kept from the two font
 * hosts, so a page's `<link>` draws what the film holds or nothing; a font it asks another web
 * host for is told; and before each picture the page is asked about its text. No file of the CLI
 * is changed: `fonts-cli.test.ts` holds this to the real one, at each upgrade.
 */
export const FONT_PRELOAD = String.raw`
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";

const to = process.env.FRAMEVISE_FONT_PROXY;
if (to) {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const written = String(input?.url ?? input);
    let url;
    try { url = new URL(written); } catch {}
    if (!/^fonts\.(googleapis|gstatic)\.com$/.test(url?.hostname)) return real(input, init);
    const headers = { ...init?.headers, "x-framevise-url": written };
    return real(to + "/" + url.hostname + url.pathname + url.search, { ...init, headers });
  };
  const tell = (what) => real(to + "/said", { method: "POST", body: JSON.stringify(what) });
  if (process.argv[2] === "render") {
    try {
      const found = createRequire(realpathSync(process.argv[1])).resolve("puppeteer-core");
      const { CdpCDPSession } = await import(found);
      const source = await (await real(to + "/page.js")).text();
      const send = CdpCDPSession.prototype.send;
      const heard = new WeakSet();
      const blocked = ["*://fonts.googleapis.com/*", "*://fonts.gstatic.com/*"];
      CdpCDPSession.prototype.send = async function (method, params, ...rest) {
        if (method === "Page.navigate" && !heard.has(this)) {
          heard.add(this);
          this.on("Network.requestWillBeSent", (e) => {
            if (e.type !== "Font" || !/^https?:/.test(e.request.url)) return;
            const at = new URL(e.request.url);
            if (/^fonts\.(googleapis|gstatic)\.com$/.test(at.hostname)) return;
            if (at.origin !== new URL(e.documentURL).origin) tell({ web: at.host }).catch(() => {});
          });
          await send.call(this, "Network.enable");
          await send.call(this, "Network.setBlockedURLs", { urls: blocked });
          await send.call(this, "Page.addScriptToEvaluateOnNewDocument", { source });
        }
        if (method === "Page.captureScreenshot") {
          const asked = await send.call(this, "Runtime.evaluate", {
            expression: "window.__fvFonts?.()",
            returnByValue: true,
          });
          const taken = await send.call(this, method, params, ...rest);
          const shot = createHash("sha1").update(taken.data, "base64").digest("hex");
          if (asked.result?.value) await tell({ answer: asked.result.value, shot });
          return taken;
        }
        return send.call(this, method, params, ...rest);
      };
    } catch (e) {
      console.error("framevise could not ask the page about its fonts: " + e.message);
    }
  }
}
`;
