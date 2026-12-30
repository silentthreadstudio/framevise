/** What a finished film can carry when it is exported, and what of it is on. */
import type { ExportAdds, ExportAddsAsked, RoomCopy, RoomExport } from "@framevise/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomClient } from "../../../shared/engine/index.ts";

/** How often what is under way is asked for. */
const LOOK_MS = 700;
/** And after no answer. */
const SILENT_MS = 3_000;

export type Looks = Extract<RoomExport["looks"], { marks: unknown }>;

export interface Adds {
  /** None until the engine has answered. */
  page: RoomExport | undefined;
  /** What was last there to show: it stays while that of another corner is made. */
  looks: Looks | undefined;
  /** How far what is to show is, where it is not there yet. */
  making: Exclude<RoomExport["looks"], { marks: unknown }> | undefined;
  /** The last choice did not reach the engine. */
  lost: boolean;
  choose(adds: Partial<ExportAdds>): void;
  /** Asks again: an export has made a file that was not there. */
  read(): void;
}

export const carries = ({ watermark, outro }: ExportAdds): boolean => watermark !== "none" || outro;

const underWay = (state: { state: string } | object) =>
  "state" in state && (state.state === "waiting" || state.state === "making");

/** One that was stopped or failed is made anew by the next Export, so it stands as not made. */
const again = (copy: RoomCopy, adds: ExportAdds): RoomCopy =>
  carries(adds) && "state" in copy && copy.state === "failed"
    ? { state: "unmade", ...(copy.about === undefined ? {} : { about: copy.about }) }
    : copy;

export function useAdds(props: {
  client: RoomClient;
  film: string;
  /** The film is done and its page is open. */
  on: boolean;
  /** Changes when its files are other ones. */
  version: string;
}): Adds {
  const { client, film, on, version } = props;
  const [page, setPage] = useState<RoomExport>();
  const [looks, setLooks] = useState<Looks>();
  const [lost, setLost] = useState(false);
  /** Counts what was asked: an answer to an earlier question is no news. */
  const turn = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const ask = useCallback(
    (choose?: ExportAddsAsked) => {
      const mine = ++turn.current;
      clearTimeout(timer.current);
      client.exported(film, choose && { choose }).then(
        (now) => {
          if (mine !== turn.current) return;
          setLost(false);
          setPage({
            ...now,
            publish: again(now.publish, now.chosen),
            send: again(now.send, now.chosen),
          });
          if ("marks" in now.looks) setLooks(now.looks);
          const goesOn = [now.looks, now.publish, now.send].some(underWay);
          if (goesOn) timer.current = setTimeout(ask, LOOK_MS);
        },
        () => {
          if (mine !== turn.current) return;
          if (choose) setLost(true);
          timer.current = setTimeout(ask, SILENT_MS);
        },
      );
    },
    [client, film],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: another version is asked for again
  useEffect(() => {
    if (!on) return;
    ask();
    return () => {
      turn.current++;
      clearTimeout(timer.current);
    };
  }, [on, ask, version]);

  return {
    ...{ page, looks, lost, read: ask },
    making: page && "state" in page.looks ? page.looks : undefined,
    choose: (adds) => {
      // The switch turns under his hand; what the engine says of it comes after.
      setPage((was) => was && { ...was, chosen: { ...was.chosen, ...adds } });
      ask(adds);
    },
  };
}
