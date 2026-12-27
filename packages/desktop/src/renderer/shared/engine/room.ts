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
  type RoomRevealRequest,
  RoomTimelineResponse,
} from "@framevise/spec";
import type { RoomHandover } from "../../../preload/bridge.ts";

/** The most of a text file the room reads, in bytes; a longer one is shown as cut short. */
export const TEXT_BYTES_MAX = 2_000_000;

/** A read that has not answered by now is not going to. */
export const READ_MS = 30_000;

export const NO_ANSWER = "the engine did not answer";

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
  /**
   * The lanes and small pictures of a video of the film: `making` until there are lanes, and with
   * neither `pictures` nor `why` the pictures are on their way; ask again for both. The sheet's
   * `url` can be loaded as it is.
   */
  timeline(film: string, path: string): Promise<RoomTimelineResponse>;
  decide(gateId: string, request: RoomDecideRequest): Promise<GateDecideResponse>;
  note(request: RoomNoteRequest): Promise<Note>;
  /** Shows one of a finished film's files in the Finder. */
  reveal(film: string, what: RoomRevealRequest["what"]): Promise<void>;
  eventsUrl(): string;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function createRoomClient(
  { origin, token }: RoomHandover,
  fetcher: Fetch = (url, init) => fetch(url, init),
  readMs = READ_MS,
): RoomClient {
  const at = (path: string) => `${origin}/room/v0/${path}?token=${encodeURIComponent(token)}`;

  const ask = async (url: string, init?: RequestInit): Promise<Response> => {
    let response: Response;
    try {
      response = await fetcher(url, init);
    } catch {
      throw new Error(NO_ANSWER);
    }
    if (response.ok) return response;
    const refusal = ApiError.safeParse(await response.json().catch(() => undefined));
    const why = refusal.success ? (refusal.data.message ?? refusal.data.hint) : undefined;
    throw new Error(why ?? `the engine refused the request (${response.status})`);
  };
  /** A read, answer and body, that gives up: whoever waits on it can go on to the next one. */
  const read = async <T>(
    url: string,
    body: (response: Response) => Promise<T>,
    init?: RequestInit,
  ): Promise<T> => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(NO_ANSWER));
        abort.abort();
      }, readMs);
    });
    try {
      const answer = ask(url, { ...init, signal: abort.signal }).then(body);
      return await Promise.race([answer, late]);
    } finally {
      clearTimeout(timer);
    }
  };
  const get = (path: string) => read(at(path), (response): Promise<unknown> => response.json());
  // Not timed out: a decision given up on may still have been made.
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    };
    return (await ask(at(path), init)).json();
  };
  const filePath = (film: string, path: string) =>
    `${encodeURIComponent(film)}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const mediaUrl = (film: string, path: string, revision = "0") =>
    `${at(`media/${filePath(film, path)}`)}&rev=${encodeURIComponent(revision)}`;

  return {
    films: async () => RoomFilmsResponse.parse(await get("films")).films,
    film: async (slug) => RoomFilmResponse.parse(await get(`films/${encodeURIComponent(slug)}`)),
    mediaUrl,
    bytes: async (film, path, revision, range) => {
      const init = range && { headers: { range: `bytes=${range[0]}-${range[1] - 1}` } };
      const url = mediaUrl(film, path, revision);
      return new Uint8Array(await read(url, (response) => response.arrayBuffer(), init));
    },
    text: async (film, path, revision) => {
      const url = mediaUrl(film, path, revision);
      const bytes = await read(url, (response) => response.arrayBuffer());
      return {
        text: new TextDecoder().decode(bytes.slice(0, TEXT_BYTES_MAX)),
        cut: bytes.byteLength > TEXT_BYTES_MAX,
      };
    },
    timeline: async (film, path) => {
      const found = RoomTimelineResponse.parse(await get(`timeline/${filePath(film, path)}`));
      if (found === "making" || !found.pictures) return found;
      const url = `${origin}${found.pictures.url}&token=${encodeURIComponent(token)}`;
      return { ...found, pictures: { ...found.pictures, url } };
    },
    decide: async (gateId, request) =>
      GateDecideResponse.parse(await post(`gates/${encodeURIComponent(gateId)}/decide`, request)),
    note: async (request) => Note.parse(await post("notes", request)),
    reveal: async (film, what) => {
      await post(`films/${encodeURIComponent(film)}/reveal`, { what });
    },
    eventsUrl: () => at("events"),
  };
}
