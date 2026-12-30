/**
 * What the exported film carries, over the film at the left: a still of it with the watermark until
 * he plays it, then the watermark itself at its seconds, and after the last picture the outro.
 */
import type { MarkLook } from "@framevise/spec";
import type { CSSProperties } from "react";
import { useStanding } from "../../../shared/player/use-transport.ts";
import { BOX, NAME, WORD } from "../../../shared/ui/index.ts";
import { reload } from "../../../shared/ui/loads.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import type { Done } from "./use-done.ts";

export function Worn({ done }: { done: Done }) {
  const { player, mark, still, bare, outro, url } = done;
  const after = useStanding(player, () => player.after());
  return (
    <>
      {outro && (
        // biome-ignore lint/a11y/useMediaCaption: the name of framevise and one sound, no words said
        <video
          ref={outro.onVideo}
          className="worn-outro"
          data-on={after ? "" : undefined}
          src={outro.src}
          crossOrigin="anonymous"
          preload="auto"
          playsInline
          tabIndex={-1}
          aria-label="The outro of framevise"
          onError={reload}
          onClick={() => player.toggle()}
        />
      )}
      {mark?.path && !after && <Mark done={done} mark={mark} />}
      {bare && (
        <Picture
          key={bare}
          className="worn-still"
          data-on={still ? "" : undefined}
          src={url(bare)}
          alt=""
          draggable={false}
        />
      )}
      {mark?.path && (
        <Picture
          key={mark.path}
          className="worn-still"
          data-on={still ? "" : undefined}
          src={url(mark.path)}
          alt={still ? "Your film with the watermark" : ""}
          draggable={false}
        />
      )}
    </>
  );
}

/** The outro's own piece of the line of time, at its end. */
export function AfterFilm({ done: { player } }: { done: Done }) {
  const from = useStanding(player, ({ frames }) => {
    const film = player.film().frames;
    return frames > film ? (film / (frames - 1)) * 100 : undefined;
  });
  const on = useStanding(player, () => player.after());
  if (from === undefined) return null;
  return (
    <>
      <i className="time-after" style={{ left: `${from}%` }} />
      <button
        type="button"
        className="bare time-outro"
        aria-label="Play the outro"
        data-on={on ? "" : undefined}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => player.playAfter()}
      >
        Outro
      </button>
    </>
  );
}

type Shape = NonNullable<MarkLook["plan"]>[number][1];

/** The room each takes, in units, and how large the sign is in it (`mark/watermark.ts` of the engine). */
const ROOMS = { mark: [60, 53], name: [330, 78], moving: [300, 86] } as const;
const SIGN = 53 / 49;

function Mark({ done, mark }: { done: Done; mark: MarkLook }) {
  const { player } = done;
  const { plan = [], room, design, corner = "", dark } = mark;
  const shape = useStanding(
    player,
    ({ wanted }): Shape =>
      plan.findLast(([from]) => from <= wanted / Math.max(1, player.rate()))?.[1] ?? "none",
  );
  const playing = useStanding(player, (p) => p.playing);
  if (!room) return null;
  const [w, h] = ROOMS[design];
  return (
    <svg
      className="worn-mark"
      viewBox={`0 0 ${w} ${h}`}
      data-shape={shape}
      data-dark={dark && design !== "name" && shape !== "open" ? "" : undefined}
      data-moves={playing ? "" : undefined}
      style={{
        left: `${room.x * 100}%`,
        top: `${room.y * 100}%`,
        width: `${room.w * 100}%`,
        height: `${room.h * 100}%`,
      }}
      aria-hidden="true"
    >
      {design === "moving" ? (
        <Opening open={shape === "open"} corner={corner} />
      ) : design === "name" ? (
        <Named />
      ) : (
        <Sign at={[0, 0]} size={SIGN} edge />
      )}
    </svg>
  );
}

function Sign({ at: [x, y], size, edge }: { at: [number, number]; size: number; edge?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      {edge && (
        <g className="worn-edge">
          <path d={BOX} transform="translate(4 4)" strokeWidth="11.6" />
          <circle cx="47" cy="40" r="10.8" strokeWidth="0" />
        </g>
      )}
      <path className="worn-line" d={BOX} transform="translate(4 4)" strokeWidth="8" />
      <circle className="worn-dot" cx="47" cy="40" r="9" />
    </g>
  );
}

/** The name with its left edge at `x`, standing on `base`, its f `high`. */
const Word = ({ x, base, high }: { x: number; base: number; high: number }) => {
  const k = high / NAME.high;
  return (
    <path
      className="worn-word"
      d={WORD}
      transform={`translate(${x - NAME.left * k} ${base - NAME.base * k}) scale(${k})`}
    />
  );
};
const wide = (high: number) => (high / NAME.high) * NAME.width;

function Named() {
  const [w, h] = ROOMS.name;
  const high = 32;
  const size = high / 44;
  const sign = 56 * size + high * 0.36;
  const x = (w - sign - wide(high)) / 2;
  const base = (h + high) / 2 - 1;
  return (
    <>
      <rect className="worn-ground" width={w} height={h} rx="16" />
      <Sign at={[x, base - 44 * size]} size={size} />
      <Word x={x + sign} base={base} high={high} />
    </>
  );
}

/** The box whose dot is a handle: it opens over the name, away from the corner it stands in. */
function Opening({ open, corner }: { open: boolean; corner: string }) {
  const [wideRoom, highRoom] = ROOMS.moving;
  const room = {
    ...{ left: 4 * SIGN, top: 4 * SIGN, right: wideRoom - 9, bottom: highRoom - 10 },
  };
  const w = open ? room.right - room.left : 43 * SIGN;
  const h = open ? room.bottom - room.top : 36 * SIGN;
  const left = corner.endsWith("right") ? room.right - w : room.left;
  const top = corner.startsWith("bottom") ? room.bottom - h : room.top;
  const [right, bottom] = [left + w, top + h];
  const q = 4.5 * SIGN;
  const gap = 13 * SIGN;
  const line = {
    d:
      `path("M${right} ${bottom - gap}V${top + q}A${q} ${q} 0 0 0 ${right - q} ${top}H${left + q}` +
      `A${q} ${q} 0 0 0 ${left} ${top + q}V${bottom - q}A${q} ${q} 0 0 0 ${left + q} ${bottom}H${right - gap}")`,
  };
  const thick = open ? 5.6 : 8;
  const inside = { x: `${left}px`, y: `${top}px`, width: `${w}px`, height: `${h}px` };
  const dot = { cx: `${right}px`, cy: `${bottom}px` };
  const high = 30;
  return (
    <>
      <clipPath id="worn-inside">
        <rect className="worn-moves" style={inside as CSSProperties} rx={q} />
      </clipPath>
      <g clipPath="url(#worn-inside)" className="worn-open" data-on={open ? "" : undefined}>
        <rect className="worn-ground" width={wideRoom} height={highRoom} />
        <Word
          x={room.left + (room.right - room.left - wide(high)) / 2 - 1}
          base={(room.top + room.bottom + high) / 2 - 1}
          high={high}
        />
      </g>
      <g className="worn-edge">
        <path
          className="worn-moves"
          style={{ ...line, strokeWidth: (thick + 3.6) * SIGN } as CSSProperties}
        />
        <circle
          className="worn-moves"
          style={dot as CSSProperties}
          r={10.8 * SIGN}
          strokeWidth="0"
        />
      </g>
      <path
        className="worn-line worn-moves"
        style={{ ...line, strokeWidth: thick * SIGN } as CSSProperties}
      />
      <circle className="worn-dot worn-moves" style={dot as CSSProperties} r={9 * SIGN} />
    </>
  );
}
