/** The client of the engine's room API (`/room/v0/*`). Every answer is parsed with the spec's schema. */
import {
  ApiError,
  GateDecideResponse,
  Note,
  type RoomDecideRequest,
  RoomFilmResponse,
  type RoomFilmSummary,
  RoomFilmsResponse,
  type RoomNoteRequest,
} from "@framevise/spec";
import type { RoomHandover } from "../../../preload/bridge.ts";

/** The most of a text file the room reads, in bytes; a longer one is shown as cut short. */
export const TEXT_BYTES_MAX = 2_000_000;

export interface FilmText {
  text: string;
  /** The file is longer than `text`. */
  cut: boolean;
}

export interface RoomClient {
  films(): Promise<RoomFilmSummary[]>;
  film(slug: string): Promise<RoomFilmResponse>;
  /** Where a film file is served. `revision` makes the page load it again. */
  mediaUrl(film: string, path: string, revision?: string): string;
  text(film: string, path: string, revision?: string): Promise<FilmText>;
  /** The file's bytes, or those from `range[0]` up to `range[1]`. */
  bytes(
    film: string,
    path: string,
    revision?: string,
    range?: readonly [number, number],
  ): Promise<Uint8Array>;
  decide(gateId: string, request: RoomDecideRequest): Promise<GateDecideResponse>;
  note(request: RoomNoteRequest): Promise<Note>;
  eventsUrl(): string;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function createRoomClient(
  { origin, token }: RoomHandover,
  fetcher: Fetch = (url, init) => fetch(url, init),
): RoomClient {
  const at = (path: string) => `${origin}/room/v0/${path}?token=${encodeURIComponent(token)}`;

  const ask = async (url: string, init?: RequestInit): Promise<Response> => {
    let response: Response;
    try {
      response = await fetcher(url, init);
    } catch {
      throw new Error("the engine did not answer");
    }
    if (response.ok) return response;
    const refusal = ApiError.safeParse(await response.json().catch(() => undefined));
    const why = refusal.success ? (refusal.data.message ?? refusal.data.hint) : undefined;
    throw new Error(why ?? `the engine refused the request (${response.status})`);
  };
  const json = async (path: string, body?: unknown): Promise<unknown> => {
    const init =
      body === undefined
        ? undefined
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          };
    return (await ask(at(path), init)).json();
  };
  const mediaUrl = (film: string, path: string, revision = "0") =>
    `${at(`media/${encodeURIComponent(film)}/${path.split("/").map(encodeURIComponent).join("/")}`)}&rev=${encodeURIComponent(revision)}`;

  return {
    films: async () => RoomFilmsResponse.parse(await json("films")).films,
    film: async (slug) => RoomFilmResponse.parse(await json(`films/${encodeURIComponent(slug)}`)),
    mediaUrl,
    bytes: async (film, path, revision, range) => {
      const init = range && { headers: { range: `bytes=${range[0]}-${range[1] - 1}` } };
      return new Uint8Array(await (await ask(mediaUrl(film, path, revision), init)).arrayBuffer());
    },
    text: async (film, path, revision) => {
      const bytes = await (await ask(mediaUrl(film, path, revision))).arrayBuffer();
      return {
        text: new TextDecoder().decode(bytes.slice(0, TEXT_BYTES_MAX)),
        cut: bytes.byteLength > TEXT_BYTES_MAX,
      };
    },
    decide: async (gateId, request) =>
      GateDecideResponse.parse(await json(`gates/${encodeURIComponent(gateId)}/decide`, request)),
    note: async (request) => Note.parse(await json("notes", request)),
    eventsUrl: () => at("events"),
  };
}
