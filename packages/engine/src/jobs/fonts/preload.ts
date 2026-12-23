/** What framevise loads into the CLI's process while it draws. */

/** Loaded into the CLI's process: its font requests go to the job's server. */
export const FONT_PRELOAD = `
const to = process.env.FRAMEVISE_FONT_PROXY;
if (to) {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    let url;
    const written = String(input?.url ?? input);
    try { url = new URL(written); } catch {}
    if (!/^fonts\\.(googleapis|gstatic)\\.com$/.test(url?.hostname)) return real(input, init);
    const headers = { ...init?.headers, "x-framevise-url": written };
    return real(to + "/" + url.hostname + url.pathname + url.search, { ...init, headers });
  };
}
`;
