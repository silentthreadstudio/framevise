/**
 * The page of a finished film, kept in one place: which file he wants and what goes on it, so that
 * the film at the left, its line of time and the words at the right all tell of the same file.
 */
import type { ExportAdds, ExportAs, MarkLook, RoomFinished } from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import { createTransport } from "../../../shared/player/transport.ts";
import { useStanding } from "../../../shared/player/use-transport.ts";
import type { StepViewProps } from "../Around.tsx";
import type { Clips } from "../use-clips.tsx";
import { type Joined, join } from "./joined.ts";
import { type Adds, useAdds } from "./use-adds.ts";
import { type Exporting, useExport } from "./use-export.ts";

export interface Done {
  as: ExportAs;
  pick(as: ExportAs): void;
  exporting: Exporting;
  adds: Adds;
  /** Chooses what goes on the film; what is being made with something else is stopped. */
  choose(adds: Partial<ExportAdds>): void;
  /** The three files, those to publish and to send with what is on. */
  files: RoomFinished | undefined;
  /** How long the chosen file is. */
  seconds: number | undefined;
  /** The film and the outro after it. */
  player: Joined;
  /** The watermark that is on the chosen file. */
  mark: MarkLook | undefined;
  /** Before he plays it, one still of it stands for the film: with the watermark, and the same without. */
  still: boolean;
  bare: string | undefined;
  /** The outro that the chosen file ends with, once it can be shown. */
  outro: { src: string; onVideo(video: HTMLVideoElement | null): void } | undefined;
  url(path: string): string;
}

export function useDone(props: {
  page: Pick<StepViewProps, "client" | "detail" | "version">;
  clips: Pick<Clips, "group" | "rate">;
  on: boolean;
}): Done {
  const { page, clips, on } = props;
  const { client, detail, version } = page;
  const { film, finished } = detail;
  const exporting = useExport(film);
  const { state, busy } = exporting;
  const [picked, setPicked] = useState<ExportAs>();
  const as = (busy ? state?.as : undefined) ?? picked ?? state?.as ?? "publish";
  const adds = useAdds({ ...{ client, film }, on: on && finished !== undefined, version });
  const now = adds.page;
  const chosen = as === "original" ? undefined : now?.chosen;
  const { read } = adds;
  const exported = state?.state === "done";
  useEffect(() => {
    if (exported) read();
  }, [exported, read]);

  const transport = useMemo(() => createTransport(30), []);
  const player = useMemo(() => join(clips.group, transport), [clips.group, transport]);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const lasts = on && chosen?.outro && video ? (adds.looks?.outro.seconds ?? 0) : 0;
  useEffect(() => {
    const frames = Math.round(lasts * clips.rate);
    transport.attach(frames > 0 && video ? video : undefined, frames, clips.rate);
    player.lasts(lasts);
  }, [transport, player, video, lasts, clips.rate]);

  const still = useStanding(player, ({ playing, wanted }) => !playing && wanted === 0);

  /** What he had begun is stopped by another choice, and nothing is said of it any more. */
  const dropped = useRef(false);
  useEffect(() => {
    if (!dropped.current || state?.state !== "cancelled") return;
    dropped.current = false;
    exporting.again();
  }, [state, exporting]);
  const drop = () => {
    if (busy) {
      dropped.current = true;
      exporting.stop();
    } else if (state) exporting.again();
  };

  const url = (path: string) => client.mediaUrl(film, path, version);
  const mark = chosen && adds.looks?.marks.find(({ design }) => design === chosen.watermark);
  return {
    ...{ as, adds, player, still, url, mark },
    bare: (mark ?? adds.looks?.marks.find(({ bare }) => bare))?.bare,
    exporting: {
      ...exporting,
      // What is chosen stays so when the export that said it is forgotten.
      start: (one) => {
        setPicked(one);
        exporting.start(one);
      },
      again: () => {
        setPicked(as);
        exporting.again();
      },
    },
    pick: (next) => {
      drop();
      setPicked(next);
    },
    choose: (what) => {
      drop();
      setPicked(as);
      // The watermark steps out and in: the still shows him what he chose now.
      const chose = what.corner ?? (what.watermark !== "none" && what.watermark);
      if (chose && !player.current().playing) player.go(0);
      adds.choose(what);
    },
    files: finished && now ? { ...finished, publish: now.publish, send: now.send } : finished,
    seconds: (as === "original" ? undefined : now?.seconds) ?? finished?.original.seconds,
    outro:
      on && chosen?.outro && adds.looks
        ? { src: url(adds.looks.outro.path), onVideo: setVideo }
        : undefined,
  };
}
