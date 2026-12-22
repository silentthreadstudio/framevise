/**
 * How long a film file is, or undefined when the film has no such file: a range of one byte, whose
 * answer states the whole. For the files the room knows by name and no listing gives.
 */
import { READ_MS } from "./room.ts";

export async function fileSize(
  url: string,
  fetcher: (url: string, init?: RequestInit) => Promise<Response> = (u, init) => fetch(u, init),
): Promise<number | undefined> {
  let response: Response;
  try {
    response = await fetcher(url, {
      headers: { range: "bytes=0-0" },
      signal: AbortSignal.timeout(READ_MS),
    });
  } catch {
    throw new Error("the engine did not answer");
  }
  await response.arrayBuffer();
  if (response.status === 404) return undefined;
  // An empty file has no first byte, and is answered with its length all the same.
  const total = /\/(\d+)$/.exec(response.headers.get("content-range") ?? "")?.[1];
  if (total !== undefined) return Number(total);
  throw new Error(`the engine refused the request (${response.status})`);
}
