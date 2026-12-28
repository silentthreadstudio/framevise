/** The sketch of the second that plays, large, with the one before and the one after at its sides. */
import type { MomentNow } from "@framevise/spec";
import { GAP } from "./Board.tsx";
import { useSize } from "./use-size.ts";

export function Playing(props: {
  now: readonly MomentNow[];
  current: number;
  ratio: number;
  picture(file: string): string | undefined;
  onPress(): void;
  playing: boolean;
}) {
  const { now, current, ratio, picture, onPress, playing } = props;
  const [{ w, h }, box] = useSize<HTMLDivElement>();
  const high = Math.min(h, w / ratio);
  const beside = high * 0.86;
  const x = (i: number) => {
    const off = i - current;
    if (off === 0) return (w - high * ratio) / 2;
    const step = beside * ratio + GAP;
    return off > 0
      ? (w + high * ratio) / 2 + GAP + (off - 1) * step
      : (w - high * ratio) / 2 + off * step;
  };
  return (
    <div className="playing" ref={box}>
      {now.map((one, i) => {
        if (Math.abs(i - current) > 2) return null;
        const own = i === current ? high : beside;
        const url = one.moment && picture(one.moment.file);
        return (
          <div
            key={one.of ?? `new-${one.at}`}
            className="playing-one"
            data-now={i === current ? "" : undefined}
            style={{
              width: own * ratio,
              height: own,
              transform: `translate(${x(i)}px, ${(h - own) / 2}px)`,
            }}
          >
            {url ? (
              <img src={url} crossOrigin="anonymous" alt="" />
            ) : (
              <p className="moment-words" dir="auto">
                <span>{one.see}</span>
              </p>
            )}
            {i === current && <span dir="auto">{one.title}</span>}
          </div>
        );
      })}
      <button
        type="button"
        className="bare playing-key"
        aria-label={playing ? "Stop" : "Go on playing"}
        onClick={onPress}
      />
    </div>
  );
}
