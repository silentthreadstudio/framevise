/**
 * "Add to it": the watermark and the outro, each with one switch. Nothing here has to be chosen; who
 * presses the row of the watermark finds its three designs and its corner in the same place.
 */
import type { ExportAdds, MarkLook, WatermarkDesign } from "@framevise/spec";
import { type CSSProperties, type ReactNode, useRef } from "react";
import { useStanding } from "../../../shared/player/use-transport.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { reload } from "../../../shared/ui/loads.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import type { Done } from "./use-done.ts";
import { useLong } from "./use-long.ts";
import { CORNER, DESIGN, percent, QUEUED } from "./words.ts";

/** What the watermark is put back to when it is switched on again. */
const FIRST: WatermarkDesign = "moving";

export function AddToIt(props: {
  done: Done;
  /** The shape of the film. */
  ratio: number;
  open: boolean;
  onOpen(open: boolean): void;
  online: boolean;
  /** What stands under the two, and gives way to the designs. */
  children?: ReactNode;
}) {
  const { done, ratio, open, onOpen, online, children } = props;
  const { as, adds, choose } = done;
  const { page, looks, making, lost } = adds;
  const last = useRef<WatermarkDesign>(FIRST);
  if (!page) return null;
  const original = as === "original";
  const { chosen, first } = page;
  if (chosen.watermark !== "none") last.current = chosen.watermark;
  const design = last.current;
  const has = chosen.watermark !== "none" && !original;
  const mark = looks?.marks.find((one) => one.design === design);
  const shows = open && !original;
  let say = "";
  if (original) say = "The original stays as it was made.";
  else if (lost) say = "That did not reach framevise. Press it again.";
  else if (first) say = "Both are on. Switch off what you do not want.";

  return (
    <fieldset
      className="export-adds"
      data-tall={ratio < 0.8 ? "" : undefined}
      disabled={original || !online}
    >
      <legend>Add to it</legend>
      <p className="adds-say" role="status">
        {say}
      </p>
      <div className="adds-row" data-on={has ? "" : undefined}>
        <button
          type="button"
          className="bare adds-open"
          aria-expanded={shows}
          onClick={() => onOpen(!open)}
        >
          <Crop mark={mark} ratio={ratio} url={done.url} wide={1.72} />
          <span>
            <strong>
              Watermark
              <Icon name={shows ? "up" : "down"} />
            </strong>
            <Where {...{ has, making, mark, chosen }} />
          </span>
        </button>
        <Switch
          name="Watermark"
          on={has}
          onSwitch={(on) => choose({ watermark: on ? design : "none" })}
        />
      </div>
      {making?.state === "failed" && !original && (
        <p className="adds-failed" role="alert">
          <Icon name="alert" />
          What it looks like could not be shown.
          <button type="button" className="bare" onClick={() => choose({})}>
            Try again
          </button>
        </p>
      )}
      {shows ? (
        <Designs done={done} ratio={ratio} mark={has ? mark : undefined} />
      ) : (
        <>
          <Outro done={done} on={chosen.outro && !original} waits={Boolean(making) && !looks} />
          {children}
        </>
      )}
    </fieldset>
  );
}

/** Under the name of the watermark: which one, and where, or how far it is. */
function Where(props: {
  has: boolean;
  making: Done["adds"]["making"];
  mark: MarkLook | undefined;
  chosen: ExportAdds;
}) {
  const { has, making, mark, chosen } = props;
  const queued = useLong(making?.state === "waiting");
  if (!has) return <small>Off</small>;
  if (queued) return <small data-making="">{QUEUED}</small>;
  if (making && making.state !== "failed") {
    const done = making.done ? `, ${percent(making.done)}` : "";
    return (
      <small data-making="">
        {chosen.corner === "auto" ? "Looks for a calm corner" : "Goes to that corner"}
        {done}
      </small>
    );
  }
  if (mark && !mark.corner) return <small>No room for it in this film</small>;
  const design = DESIGN[chosen.watermark as WatermarkDesign];
  return <small>{mark?.corner ? `${design}, ${CORNER[mark.corner].toLowerCase()}` : design}</small>;
}

function Switch({
  name,
  on,
  onSwitch,
}: {
  name: string;
  on: boolean;
  onSwitch(on: boolean): void;
}) {
  return (
    <button
      type="button"
      className="bare adds-switch"
      role="switch"
      aria-label={name}
      aria-checked={on}
      onClick={() => onSwitch(!on)}
    >
      <span />
    </button>
  );
}

/** How far into the outro the name stands whole; at its very end all is dark. */
const NAMED = 0.75;

/** The outro small: it plays under the pointer, and a press plays it large, in the film's place. */
function Outro({ done, on, waits }: { done: Done; on: boolean; waits: boolean }) {
  const { player, choose, adds, url } = done;
  const clip = useRef<HTMLVideoElement>(null);
  const plays = useStanding(player, (p) => player.after() && p.playing);
  const { outro } = adds.looks ?? {};
  const small = (play: boolean) => {
    const video = clip.current;
    if (!video) return;
    if (play) {
      video.currentTime = 0;
      void video.play().catch(() => {});
    } else {
      video.pause();
      video.currentTime = (video.duration || 0) * NAMED;
    }
  };
  return (
    <div className="adds-row" data-on={on ? "" : undefined}>
      <button
        type="button"
        className="bare adds-open"
        aria-label={`Outro: ${plays ? "stop it" : "play it"}`}
        disabled={!on || !outro}
        onPointerEnter={() => small(true)}
        onPointerLeave={() => small(false)}
        onClick={() => (plays ? player.pause() : player.playAfter())}
      >
        <span className="adds-picture">
          {outro && (
            <video
              ref={clip}
              src={url(outro.path)}
              crossOrigin="anonymous"
              preload="auto"
              muted
              playsInline
              tabIndex={-1}
              aria-hidden="true"
              onLoadedMetadata={() => small(false)}
              onError={reload}
            />
          )}
        </span>
        <span>
          <strong>Outro</strong>
          {on && waits ? (
            <small data-making="">Is drawn from your last picture</small>
          ) : (
            <small>{on ? `${outro?.seconds ?? 2.5} seconds after your own ending` : "Off"}</small>
          )}
        </span>
      </button>
      <Switch name="Outro" on={on} onSwitch={(outro) => choose({ outro })} />
    </div>
  );
}

/** A piece of his own film with the watermark in its middle, `wide` times as wide as the longest one. */
function Crop(props: {
  mark: MarkLook | undefined;
  ratio: number;
  url(path: string): string;
  wide: number;
}) {
  const { mark, ratio, url, wide } = props;
  const { room, path } = mark ?? {};
  if (!room || !path) return <span className="adds-picture" />;
  // The longest is 330 units wide and each unit is as large in all three, so they stay comparable.
  const unit = room.h / { mark: 53, name: 78, moving: 86 }[mark?.design ?? "moving"];
  const w = Math.min(1, (330 * unit * wide) / ratio);
  const h = Math.min(1, (w * ratio) / PICTURE);
  const from = (at: number, size: number, seen: number) =>
    Math.max(0, Math.min(1 - seen, at + size / 2 - seen / 2));
  const style = {
    width: `${100 / w}%`,
    left: `${(-100 * from(room.x, room.w, w)) / w}%`,
    top: `${(-100 * from(room.y, room.h, h)) / h}%`,
  };
  return (
    <span className="adds-picture">
      <Picture key={path} src={url(path)} alt="" style={style} draggable={false} />
    </span>
  );
}
/** Of the small pictures: how much wider than high. */
const PICTURE = 1.6;

/** The three designs, and the corner on a small picture of the film's shape. */
function Designs({
  done,
  ratio,
  mark,
}: {
  done: Done;
  ratio: number;
  mark?: MarkLook | undefined;
}) {
  const { adds, choose, url } = done;
  const { page, looks } = adds;
  if (!page) return null;
  const { chosen, watermarks, corners } = page;
  const [auto, ...places] = corners;
  const corner = (one: ExportAdds["corner"], more: object, children: ReactNode) => (
    <label key={one} className="adds-corner" data-corner={one} {...more}>
      <input
        type="radio"
        name="export-corner"
        checked={chosen.corner === one}
        onChange={() => choose({ corner: one })}
        aria-label={CORNER[one]}
      />
      {children}
    </label>
  );
  return (
    <div className="adds-designs">
      <div className="adds-three" role="radiogroup" aria-label="The watermark">
        {watermarks.map((design) => (
          <label key={design} className="adds-design">
            <input
              type="radio"
              name="export-watermark"
              checked={chosen.watermark === design}
              onChange={() => choose({ watermark: design })}
            />
            <Crop
              mark={looks?.marks.find((one) => one.design === design)}
              {...{ ratio, url }}
              wide={1.3}
            />
            <span>{DESIGN[design]}</span>
          </label>
        ))}
      </div>
      <div className="adds-corners" role="radiogroup" aria-label="Its corner">
        {auto && corner(auto, {}, <span>{CORNER[auto]}</span>)}
        <div className="adds-film" style={{ "--ratio": ratio } as CSSProperties}>
          {done.bare && <Picture src={url(done.bare)} alt="" draggable={false} />}
          {places.map((one) =>
            corner(one, { "data-now": mark?.corner === one ? "" : undefined }, <i />),
          )}
        </div>
        <p>
          {mark?.why ??
            (chosen.watermark === "none"
              ? "The watermark is off. Choose one to put it on."
              : "It goes where the fewest words come.")}
        </p>
      </div>
    </div>
  );
}
