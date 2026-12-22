/**
 * The minimal gate page (D5): the owner approves a gate or asks for changes, with a text note,
 * until the room's gate board lands in M1. It is served on 127.0.0.1 only, separately from the
 * API, and answers nothing without the engine's per-session token (ADR 001), so another local
 * page or process cannot decide a gate. It also refuses any Host but its own loopback address (a
 * rebound DNS name), and a decision posted from another origin, since the token travels in a URL
 * that hosts print. The decision goes through the film's one process, so it wakes the clients
 * waiting on the gate. The room's origin is refused here: it is allowed on `/room/v0/*` only.
 */
import { timingSafeEqual } from "node:crypto";
import { type Gate, GateDecideRequest, ROOM_ORIGIN } from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import type { Films } from "./films.ts";
import { refusalStatus } from "./status.ts";
import type { Handler } from "./transport/index.ts";

export interface PageOptions {
  journal: Journal;
  films: Films;
  token: string;
  /** The page's TCP port, known once it listens. */
  port: () => number;
  /** The largest body a decision may hold, in bytes. */
  maxBody: number;
}

/** The page for `gateId`, as `gate open` returns it. */
export function pageUrl(origin: string, gateId: string, token: string): string {
  return `${origin}/gate/${encodeURIComponent(gateId)}?token=${encodeURIComponent(token)}`;
}

const ROUTE = /^\/gate\/([^/]+)(\/decide)?$/;

/** The Host values the listener answers: its own loopback address, never a rebound name. */
export function loopbackHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`];
}

/**
 * The request's body, or undefined when it is over `max` bytes. It is read to its end either way,
 * holding no more than `max`, so the client is there to take the answer; the listener's own limit
 * bounds how much that is.
 */
export async function readBody(request: Request, max: number): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size <= max) chunks.push(chunk);
  }
  return size > max ? undefined : Buffer.concat(chunks).toString("utf8");
}

/** Whether a given token is the session's, compared in constant time. */
export function tokenCheck(token: string): (given: string | null) => boolean {
  return (given) => {
    if (given === null) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };
}

export function createPage({ journal, films, token, port, maxBody }: PageOptions): Handler {
  const allowed = tokenCheck(token);
  const hosts = () => loopbackHosts(port());
  /**
   * A decision posted from a page of another origin; absent headers (curl, old browsers) pass.
   * The page's same-origin referrer policy lets a browser send the page's real Origin on its own
   * form. A browser that still sends `Origin: null` (one that strips referrers) passes only when
   * its Sec-Fetch-Site vouches for the same origin.
   */
  const crossOrigin = (request: Request) => {
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if (origin === "null") return site !== "same-origin";
    if (origin !== null && !hosts().some((h) => origin === `http://${h}`)) return true;
    return site === "cross-site";
  };
  const refused = () =>
    html(403, "Not allowed", "<p>This page needs the link the engine gave out.</p>");

  return async (request) => {
    if (!hosts().includes(request.headers.get("host") ?? "")) return refused();
    // The room has its own routes (room/); this page is never its to read.
    if (request.headers.get("origin") === ROOM_ORIGIN) return refused();
    const url = new URL(request.url);
    if (!allowed(url.searchParams.get("token"))) return refused();
    const match = ROUTE.exec(url.pathname);
    const id = match?.[1] === undefined ? undefined : safeDecode(match[1]);
    const decide = match?.[2] !== undefined;
    if (id === undefined || request.method !== (decide ? "POST" : "GET")) {
      return html(404, "Not found", "<p>No such page.</p>");
    }
    if (decide && crossOrigin(request)) return refused();
    try {
      const film = films.byGate(id);
      if (decide) {
        const body = await readBody(request, maxBody);
        if (body === undefined) {
          return html(413, "Too large", "<p>The note is too long for one decision.</p>");
        }
        const form = new URLSearchParams(body);
        const note = form.get("note")?.trim();
        const { verdict } = parseRecord(
          GateDecideRequest,
          { gate_id: id, verdict: form.get("verdict"), ...(note ? { note } : {}) },
          "decision",
        );
        film.process.decide(id, verdict, note || undefined);
      }
      const gate = journal.gates(film.slug).find((g) => g.gate_id === id);
      if (!gate) throw new RefusalError({ error: "not_found", message: `no gate ${id}` });
      return html(200, `Gate ${id}`, gateBody(gate, url.search));
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      const status = refusalStatus(e.body);
      const hint = e.body.hint ? `<p>${escapeHtml(e.body.hint)}</p>` : "";
      return html(status, `Gate ${id}`, `<p>${escapeHtml(e.message)}</p>${hint}`);
    }
  };
}

function gateBody(gate: Gate, search: string): string {
  const head = `<p>Stage <b>${escapeHtml(gate.stage)}</b>: ${escapeHtml(gate.status)}</p>`;
  if (gate.status === "skipped") return `${head}<p>Skipped in lab mode.</p>`;
  if (gate.status === "decided") {
    const note = gate.decision.note
      ? `<blockquote>${escapeHtml(gate.decision.note)}</blockquote>`
      : "";
    return `${head}<p>Decided: <b>${escapeHtml(gate.decision.verdict)}</b></p>${note}`;
  }
  const action = `/gate/${encodeURIComponent(gate.gate_id)}/decide${search}`;
  return `${head}
<form method="post" action="${escapeHtml(action)}">
  <label for="note">Note</label>
  <textarea id="note" name="note" rows="6"></textarea>
  <div>
    <button type="submit" name="verdict" value="approve">Approve</button>
    <button type="submit" name="verdict" value="changes">Ask for changes</button>
  </div>
</form>`;
}

function html(status: number, title: string, body: string): Response {
  const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>framevise · ${escapeHtml(title)}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 1rem; }
  textarea { display: block; width: 100%; margin: 0.25rem 0 1rem; font: inherit; }
  button { font: inherit; padding: 0.5rem 1rem; margin-right: 0.5rem; }
</style>
<h1>${escapeHtml(title)}</h1>
${body}
</html>
`;
  return new Response(page, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // The token rides in the URL: a Referer may carry it to this origin only, never another.
      "referrer-policy": "same-origin",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function safeDecode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}
