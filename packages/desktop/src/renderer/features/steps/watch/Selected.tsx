/** The second he stands on, drawn as the clip goes. */
import { useRef } from "react";
import type { Player } from "../../../shared/player/transport.ts";
import { usePaint } from "../../../shared/player/use-transport.ts";
import { clock } from "../../../shared/words.ts";

export function Now({ transport, rate }: { transport: Player; rate: number }) {
  const out = useRef<HTMLSpanElement>(null);
  usePaint(transport, ({ wanted, frames }) => {
    if (out.current) out.current.textContent = clock(frames > 0 ? wanted / rate : 0);
  });
  return <span ref={out} />;
}
