/**
 * Stands in for the engine's room: answers for the invented films, keeps what the owner sends and
 * says when a film changes. What it gets and gives is read with the shared types, as the engine does.
 * Usage: bun room.ts <home> <file to write what was sent to> [a module with other `films`]
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { enginePaths } from "@framevise/engine/client";
import {
  type Decision,
  type Note,
  ROOM_ORIGIN,
  RoomDecideRequest,
  RoomFilmsResponse,
  RoomMessageRequest,
  RoomNoteRequest,
  STEP_IDS,
  type StepId,
} from "@framevise/spec";
import { type Film, films } from "./film.ts";

const [home = "", sent = "", other] = process.argv.slice(2);
const font = (name: string) =>
  new Uint8Array(
    readFileSync(join(import.meta.dirname, "../../../../src/renderer/shared/ui/fonts", name)),
  );
const all: Film[] = other
  ? (await import(other)).films()
  : films(font("Geist-Medium.woff2"), font("GeistMono-Medium.woff2"));
const bySlug = (slug: string) => all.find((film) => film.slug === slug);
const at = () => new Date().toISOString();
const tell = new Set<(event: unknown) => void>();
let seq = 0;
const say = (event: object) => {
  for (const one of tell) one({ ...event, seq: ++seq });
};

const summary = ({ slug, title, answer }: Film) => ({
  film: slug,
  title,
  mode: "film",
  stage: answer.stage,
  gate: answer.gates.find(({ gate }) => gate.status === "pending")?.gate ?? null,
  job: null,
  approvals: {
    done: answer.gates.filter(
      ({ gate }) => gate.status === "decided" && gate.decision.verdict === "approve",
    ).length,
    of: 6,
    now: answer.stage,
    steps: STEP_IDS.map((id) => ({
      id,
      approved: answer.gates.some(
        ({ gate }) =>
          gate.stage === id && gate.status === "decided" && gate.decision.verdict === "approve",
      ),
    })),
  },
  steps: true,
  ...(answer.work?.away ? { away: true } : {}),
});

const TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  wav: "audio/wav",
  mp4: "video/mp4",
  md: "text/plain; charset=utf-8",
};

function media(film: Film, path: string, request: Request): Response | undefined {
  const file = film.files[path];
  if (file === undefined) return undefined;
  const bytes = typeof file === "string" ? new TextEncoder().encode(file) : file;
  const headers = {
    "content-type": TYPES[path.split(".").pop() ?? ""] ?? "application/octet-stream",
    "accept-ranges": "bytes",
  };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (!range) return new Response(bytes.slice(), { headers });
  const from = Number(range[1]);
  const to = range[2] ? Math.min(Number(range[2]) + 1, bytes.length) : bytes.length;
  return new Response(bytes.slice(from, to), {
    status: 206,
    headers: { ...headers, "content-range": `bytes ${from}-${to - 1}/${bytes.length}` },
  });
}

async function answer(request: Request, path: string): Promise<Response | undefined> {
  const [head, ...rest] = path.split("/");
  if (head === "events") {
    let hear = (_: unknown) => {};
    return new Response(
      new ReadableStream({
        start(stream) {
          stream.enqueue(": open\n\n");
          hear = (event) => stream.enqueue(`data: ${JSON.stringify(event)}\n\n`);
          tell.add(hear);
        },
        // The page was loaded again.
        cancel: () => void tell.delete(hear),
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  }
  if (head === "films" && rest.length === 0) {
    return Response.json(RoomFilmsResponse.parse({ films: all.map(summary) }));
  }
  const film = bySlug((rest[0] ?? "").split(".")[0] ?? "");
  if (head === "films") return film && Response.json(film.answer);
  if (head === "media") return film && media(film, rest.slice(1).join("/"), request);
  if (head === "timeline") {
    const found = film?.timelines?.[rest.slice(1).join("/")];
    return found && Response.json(found);
  }
  if (request.method !== "POST") return undefined;
  const body = await request.json();
  appendFileSync(sent, `${JSON.stringify({ path, body })}\n`);
  if (head === "notes") {
    const { film: slug, text, ...where } = RoomNoteRequest.parse(body);
    const to = bySlug(slug)?.answer;
    const step = to?.gates.find(({ gate }) => gate.stage === where.at?.step);
    const round = step?.submission?.shown?.round ?? 1;
    const waits = to?.gates.some(({ gate }) => gate.status === "pending");
    if (text.includes("refuse")) {
      return Response.json({ error: "out_of_order", message: "nobody took this" }, { status: 409 });
    }
    const note: Note = {
      id: `n-${++seq}`,
      kind: "text",
      where: { ...where, ...(where.at ? { at: { ...where.at, round } } : {}) },
      text,
      state: "open",
      ...(waits ? {} : { to: "team" }),
    };
    const { find, mark } = where.at ?? {};
    const pressed = to?.table?.finds.find(({ id }) => id === find);
    if (pressed && mark) {
      delete pressed.mark;
      if (mark !== "none") pressed.mark = mark;
    }
    to?.notes.push(note);
    if (!waits) note.where.at ??= { step: to?.stage as StepId };
    say({ type: "note", film: slug, note });
    if (!waits && to?.work?.director !== "away") {
      setTimeout(() => {
        note.read = at();
        say({ type: "note", film: slug, note });
      }, 2_000);
    }
    return Response.json(note);
  }
  if (head === "messages") {
    const { film: slug, id, notes } = RoomMessageRequest.parse(body);
    const to = bySlug(slug)?.answer;
    if (notes.some(({ text }) => text?.includes("refuse"))) {
      return Response.json({ error: "out_of_order", message: "nobody took this" }, { status: 409 });
    }
    const taken = notes.map(({ text = "", ...where }): Note => {
      const row = to?.gates.find(({ gate }) => gate.stage === where.at?.step);
      const round = row?.submission?.shown?.round;
      return {
        id: `n-${++seq}`,
        kind: "text",
        where: { ...where, ...(where.at && round ? { at: { ...where.at, round } } : {}) },
        text,
        state: "open",
        to: "team",
        message: id,
        sent: at(),
      };
    });
    for (const note of taken) {
      to?.notes.push(note);
      say({ type: "note", film: slug, note });
    }
    return Response.json({ notes: taken });
  }
  // Not the engine's: the scenario says when the team has something to show.
  if (head === "show" && film?.next && film.answer.stage) {
    const { stage } = film.answer;
    const gate_id = `${film.slug}.${stage}`;
    film.answer.gates.push({ gate: { gate_id, stage, status: "pending" }, ...film.next });
    say({ type: "gate", film: film.slug, gate: { gate_id, stage, status: "pending" } });
    return Response.json({});
  }
  if (head === "turn" && film?.turn) {
    film.turn(body);
    say({ type: "work", film: film.slug });
    return Response.json({});
  }
  const gateId = rest[0] ?? "";
  const row = film?.answer.gates.find(({ gate }) => gate.gate_id === gateId);
  if (!film || !row) return undefined;
  // The round says what he looked at; it is no part of his answer.
  const { round: _, changes, ...answer } = RoomDecideRequest.parse(body);
  const rows = row.submission?.shown?.sheet.rows ?? [];
  const decision: Decision = {
    ...{ ...answer, at: at(), from: "app" },
    ...(changes
      ? {
          changes: changes.map(({ row, value }) => ({
            ...{ name: rows[row - 1]?.name ?? "", from: rows[row - 1]?.value ?? "", to: value },
          })),
        }
      : {}),
  };
  row.gate = { gate_id: gateId, stage: row.gate.stage, status: "decided", decision };
  film.answer.decisions.push({ gate_id: gateId, decision });
  if (answer.verdict === "approve") {
    film.answer.stage = STEP_IDS[STEP_IDS.indexOf(row.gate.stage as StepId) + 1] ?? null;
  }
  say({ type: "gate", film: film.slug, gate: row.gate });
  return Response.json({ gate_id: gateId, status: "decided", decision });
}

const HEADERS = {
  "access-control-allow-origin": ROOM_ORIGIN,
  "access-control-allow-methods": "GET, POST",
  "access-control-allow-headers": "content-type, range",
  "access-control-expose-headers": "accept-ranges, content-length, content-range",
  "cache-control": "no-store",
};

const server = createServer(async (incoming, out) => {
  if (incoming.method === "OPTIONS") {
    out.writeHead(204, HEADERS).end();
    return;
  }
  const { pathname } = new URL(incoming.url ?? "/", "http://127.0.0.1");
  const { range } = incoming.headers;
  const request = new Request(`http://127.0.0.1${pathname}`, {
    method: incoming.method ?? "GET",
    headers: range ? { range } : {},
    ...(incoming.method === "POST" ? { body: await text(incoming) } : {}),
  });
  const response =
    (await answer(request, decodeURIComponent(pathname.replace("/room/v0/", "")))) ??
    Response.json({ error: "not_found", message: "no such thing" }, { status: 404 });
  out.writeHead(response.status, { ...Object.fromEntries(response.headers), ...HEADERS });
  // The page leaves a song or the events in the middle: that is no fault here.
  if (response.body) await pipeline(response.body, out).catch(() => {});
  else out.end();
});
server.listen(0, "127.0.0.1", () => {
  const { lock, token } = enginePaths(home);
  mkdirSync(dirname(lock), { recursive: true });
  writeFileSync(sent, "");
  writeFileSync(token, "sample");
  const { port } = server.address() as AddressInfo;
  writeFileSync(lock, JSON.stringify({ pid: process.pid, page: port }));
});
