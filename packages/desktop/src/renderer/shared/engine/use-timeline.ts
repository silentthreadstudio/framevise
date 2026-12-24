/**
 * The timelines of the videos on screen. The engine answers `making` until the lanes are ready, and
 * sends no event for it, so each is asked again until it answers. One answer is kept for each
 * version of a file, so going back to a format is at once.
 */
import type { RoomTimeline } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import { NO_ANSWER, type RoomClient } from "./room.ts";

/** How long until a timeline still being made is asked for again. */
export const TIMELINE_MS = 1000;
const SILENT_MS = 5000;

export type TimelineState = "making" | { timeline: RoomTimeline } | { why: string };

export interface TimelineFile {
  path: string;
  /** Changes when the file must be read again. */
  revision: string;
}

const keyOf = (film: string, file: TimelineFile) => `${film}\n${file.path}\n${file.revision}`;

export function useTimelines(
  client: Pick<RoomClient, "timeline">,
  film: string,
  files: readonly TimelineFile[],
): ReadonlyMap<string, TimelineState> {
  const kept = useRef(new Map<string, TimelineState>());
  const [, setAnswers] = useState(0);
  const wanted = files.map((file) => keyOf(film, file)).join("\n\n");
  const held = useRef(files);
  held.current = files;

  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (ms: number, run: () => void) => timers.add(setTimeout(run, ms));
    const answer = (at: string, state: TimelineState) => {
      kept.current.set(at, state);
      setAnswers((n) => n + 1);
    };
    const ask = (file: TimelineFile) => {
      const at = keyOf(film, file);
      client.timeline(film, file.path).then(
        (found) => {
          if (gone) return;
          if (found !== "making") return answer(at, { timeline: found });
          later(TIMELINE_MS, () => ask(file));
        },
        (error: Error) => {
          if (gone) return;
          answer(at, { why: error.message });
          if (error.message === NO_ANSWER) later(SILENT_MS, () => ask(file));
        },
      );
    };
    for (const file of held.current) {
      const known = kept.current.get(keyOf(film, file));
      if (!known || typeof known !== "object" || !("timeline" in known)) ask(file);
    }
    return () => {
      gone = true;
      for (const timer of timers) clearTimeout(timer);
    };
  }, [client, film, wanted]);

  return new Map(files.map((file) => [file.path, kept.current.get(keyOf(film, file)) ?? "making"]));
}
