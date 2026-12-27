/** What he pressed on the finds, shown at once and as the engine has it from then on. */
import type { FindMark } from "@framevise/spec";
import { useMemo, useState } from "react";
import type { Thing } from "./things.ts";

export function useMarks(
  things: readonly Thing[],
  tell: ((find: string, mark: FindMark) => Promise<boolean>) | undefined,
): { things: readonly Thing[]; mark?: (id: string, mark: FindMark) => void } {
  const [mine, setMine] = useState<Record<string, FindMark>>({});
  const shown = useMemo(
    () =>
      things.map((one): Thing => {
        const mark = mine[one.id];
        return mark ? { ...one, mark: mark === "none" ? undefined : mark } : one;
      }),
    [things, mine],
  );
  if (!tell) return { things };
  return {
    things: shown,
    mark: (id, mark) => {
      setMine((all) => ({ ...all, [id]: mark }));
      const drop = () =>
        setMine(({ [id]: last, ...all }) =>
          last === mark || !last ? all : { ...all, [id]: last },
        );
      void tell(id, mark).then((done) => {
        // The film is read again as soon as the engine has it.
        if (done) setTimeout(drop, KNOWN_MS);
        else drop();
      });
    },
  };
}

/** By then the table was read again: it is looked at every few seconds. */
const KNOWN_MS = 7_000;
