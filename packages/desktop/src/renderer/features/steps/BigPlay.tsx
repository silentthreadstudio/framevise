/** The light circle over a clip that stands at its start. It is gone once he has begun to watch. */
import { useStanding } from "../../shared/player/use-transport.ts";
import { Play } from "../../shared/ui/index.ts";
import type { Clips } from "./use-clips.tsx";

export function BigPlay({ clips, name }: { clips: Clips; name: string }) {
  const { group, ready, checking } = clips;
  const rests = useStanding(group, (now) => !now.playing && now.wanted === 0);
  if (!rests || !ready || checking) return null;
  return (
    <Play
      large
      name={name}
      // The keyboard has the key on the line of time, and Space.
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => group.toggle()}
    />
  );
}
