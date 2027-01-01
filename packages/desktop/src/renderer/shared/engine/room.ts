/** The client of the engine's room API (`/room/v0/*`). Every answer is parsed with the spec's schema. */
import {
  ApiError,
  GateDecideResponse,
  Note,
  type RoomDecideRequest,
  RoomExport,
  type RoomExportRequest,
  RoomFilmResponse,
  type RoomFilmSummary,
  RoomFilmsResponse,
  type RoomMessageRequest,
  RoomMessageResponse,
  type RoomNoteRequest,
  RoomTimelineResponse,
  type RoomUnopenedFilm,
  Tool,
  type ToolId,
  ToolSuggest,
  ToolsResponse,
} from "@framevise/spec";
import type { RoomHandover } from "../../../preload/bridge.ts";
import { named } from "../words.ts";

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
  /** The films, and those that could not be opened, with why. */
  list(): Promise<{ films: RoomFilmSummary[]; unopened?: RoomUnopenedFilm[] | undefined }>;
  /** What films need that framevise does not ship; `again` looks anew. */
  tools(again?: boolean): Promise<Tool[]>;
  /** Runs what installs one. Only his press calls it. */
  install(id: ToolId): Promise<Tool>;
  stop(id: ToolId): Promise<Tool>;
  /** His no to the tool that the Director suggests for a film. */
  decline(film: string, tool: ToolId): Promise<ToolSuggest>;
  film(slug: string): Promise<RoomFilmResponse>;
  /** What a finished film can carry when it is exported, once what is asked there was done. */
  exported(film: string, request?: RoomExportRequest): Promise<RoomExport>;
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
  /** How long a file is that no list names, in bytes. */
  size(film: string, path: string, revision?: string): Promise<number>;
  /**
   * The lanes and small pictures of a video of the film: `making` until there are lanes, and with
   * neither `pictures` nor `why` the pictures are on their way; ask again for both. The sheet's
   * `url` can be loaded as it is.
   */
  timeline(film: string, path: string): Promise<RoomTimelineResponse>;
  decide(gateId: string, request: RoomDecideRequest): Promise<GateDecideResponse>;
  note(request: RoomNoteRequest): Promise<Note>;
  /** Sends all that he wrote to the team at once, or nothing of it. The same `id` again adds nothing. */
  message(request: RoomMessageRequest): Promise<Note[]>;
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

  const list = async () => {
    const { films, ...more } = RoomFilmsResponse.parse(await get("films"));
    return { ...more, films: films.map(named) };
  };

  return {
    films: async () => (await list()).films,
    list,
    tools: async (again) => {
      const url = again ? `${at("tools")}&again=1` : at("tools");
      return ToolsResponse.parse(await read(url, (response) => response.json())).tools;
    },
    install: async (id) => Tool.parse(await post(`tools/${id}/install`, {})),
    stop: async (id) => Tool.parse(await post(`tools/${id}/stop`, {})),
    decline: async (film, tool) =>
      ToolSuggest.parse(await post(`films/${encodeURIComponent(film)}/suggests/decline`, { tool })),
    film: async (slug) => RoomFilmResponse.parse(await get(`films/${encodeURIComponent(slug)}`)),
    exported: async (film, request) => {
      const path = `films/${encodeURIComponent(film)}/export`;
      return RoomExport.parse(await (request ? post(path, request) : get(path)));
    },
    mediaUrl,
    bytes: async (film, path, revision, range) => {
      const init = range && { headers: { range: `bytes=${range[0]}-${range[1] - 1}` } };
      const url = mediaUrl(film, path, revision);
      return new Uint8Array(await read(url, (response) => response.arrayBuffer(), init));
    },
    size: async (film, path, revision) => {
      // The first byte of it is answered with the length of all of them.
      const init = { headers: { range: "bytes=0-0" } };
      const url = mediaUrl(film, path, revision);
      const all = await read(url, async ({ headers }) => headers.get("content-range"), init);
      const size = Number(/\/(\d+)$/.exec(all ?? "")?.[1]);
      if (!(size > 0)) throw new Error("the engine did not say how long the file is");
      return size;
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
    message: async (request) => RoomMessageResponse.parse(await post("messages", request)).notes,
    eventsUrl: () => at("events"),
  };
}
