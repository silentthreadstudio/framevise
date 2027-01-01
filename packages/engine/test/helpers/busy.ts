/**
 * How much is done in one go, before the engine turns to what else waits for it. Work that holds the
 * engine is counted, never timed: a slow machine is longer over it and does no more of it.
 */
import { Hash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

export interface PerTurn {
  /** The most that was done between two turns of the event loop. */
  most(): number;
  stop(): void;
}

/** Counts what `watch` tells of by turns; what `watch` returns ends its telling. */
function perTurn(watch: (did: (n: number) => void) => () => void): PerTurn {
  let now = 0;
  let most = 0;
  const end = watch((n) => {
    now += n;
    most = Math.max(most, now);
  });
  let next = setImmediate(function turn() {
    now = 0;
    next = setImmediate(turn);
  });
  return {
    most: () => most,
    stop: () => {
      clearImmediate(next);
      end();
    },
  };
}

/** How many bytes this process hashes in one go. */
export const hashedInOneGo = (): PerTurn =>
  perTurn((did) => {
    const real = Hash.prototype.update;
    Hash.prototype.update = function (this: Hash, ...of: Parameters<typeof real>) {
      did(typeof of[0] === "string" ? of[0].length : of[0].byteLength);
      return real.apply(this, of);
    } as typeof real;
    return () => {
      Hash.prototype.update = real;
    };
  });

/** How many files this process looks up in one go. */
export const lookedUpInOneGo = (): PerTurn =>
  perTurn((did) => {
    const real = fs.statSync;
    fs.statSync = ((...of: Parameters<typeof real>) => {
      did(1);
      return real(...of);
    }) as typeof real;
    syncBuiltinESMExports();
    return () => {
      fs.statSync = real;
      syncBuiltinESMExports();
    };
  });
