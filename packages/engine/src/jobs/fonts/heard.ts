/**
 * What the CLI's process tells a job's server of the pictures it takes: what the page said before
 * each, and which picture that was. The renderer takes fewer pictures than frames where a timeline
 * holds still, so a frame is held to the question by its bytes: it is a picture that was asked
 * about, or it is not kept as done.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Said } from "./page.ts";

/** What the page said of the pictures taken since `begin`. */
export interface Asked {
  /** The SHA-1 of each picture it was asked before, `fv-none` there to measure with. */
  shots: ReadonlySet<string>;
  said: Said[];
  unseen: string[];
  /** The other web hosts it asked for a font. */
  web: string[];
}

export function hearing() {
  const shots = new Set<string>();
  const said = new Map<string, Said>();
  const unseen = new Set<string>();
  const web = new Set<string>();
  return {
    /** One message of the preload; throws where it is not one. */
    hear(body: string): void {
      const told = JSON.parse(body) as {
        web?: unknown;
        shot?: unknown;
        answer?: { blankOk?: boolean; said?: Said[]; unseen?: string[] };
      };
      if (typeof told.web === "string") web.add(told.web);
      if (!told.answer?.blankOk) return;
      if (typeof told.shot === "string") shots.add(told.shot);
      for (const text of told.answer.said ?? []) said.set(JSON.stringify(text), text);
      for (const where of told.answer.unseen ?? []) unseen.add(where);
    },
    begin(): void {
      shots.clear();
      said.clear();
      unseen.clear();
      web.clear();
    },
    asked: (): Asked => ({ shots, said: [...said.values()], unseen: [...unseen], web: [...web] }),
  };
}

/** Whether each of these files is, byte for byte, a picture the page was asked about. */
export const allAsked = (files: readonly string[], { shots }: Asked): boolean =>
  files.every((file) => shots.has(createHash("sha1").update(readFileSync(file)).digest("hex")));
