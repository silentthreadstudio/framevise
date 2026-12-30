/** What a thing looks like, small: its pictures or its clip, its letters, or how its sound runs. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { reload } from "../../../shared/ui/loads.ts";
import { still } from "../../../shared/ui/move.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import { fewer, seen, useSmall, useWave } from "./media.ts";
import type { Thing, ThingFile } from "./things.ts";
import { WHOLE } from "./view.ts";

export interface OfThing {
  thing: Thing;
  source: Source;
}

/** `w` is how wide it is on the table. */
export function Look(props: { file: ThingFile; version: string; source: Source; w: number }) {
  const { file, version, source, w } = props;
  if (file.kind === "video") {
    return <Clip url={source.client.mediaUrl(source.film, file.path, version)} />;
  }
  return <Small key={file.path} {...{ file, version, source, w }} />;
}

function Small(props: { file: ThingFile; version: string; source: Source; w: number }) {
  const { file, version, source, w } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const made = useSmall(source, file, version, Math.ceil((w * WHOLE * 2) / 100) * 100);
  useLayoutEffect(() => {
    if (!canvas.current || !made || made === "failed") return;
    canvas.current.width = made.width;
    canvas.current.height = made.height;
    canvas.current.getContext("2d")?.drawImage(made, 0, 0);
  }, [made]);
  if (made === "failed") {
    const url = source.client.mediaUrl(source.film, file.path, version);
    return <Picture src={url} alt="" draggable={false} />;
  }
  return <canvas ref={canvas} data-empty={made ? undefined : ""} />;
}

function Clip({ url }: { url: string }) {
  const clip = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const tag = clip.current;
    if (!tag || still()) return;
    const watch = new IntersectionObserver(([entry]) => {
      seen(tag, Boolean(entry?.isIntersecting));
    });
    watch.observe(tag);
    return () => {
      watch.disconnect();
      seen(tag, false);
    };
  }, []);
  return (
    <video
      ref={clip}
      src={url}
      crossOrigin="anonymous"
      muted
      loop
      playsInline
      preload="metadata"
      disablePictureInPicture
      tabIndex={-1}
      aria-hidden="true"
      onError={reload}
    />
  );
}

/** How a sound runs, in `n` bars; flat until it was read. */
export function Wave({ thing, source, file, n }: OfThing & { file: ThingFile; n: number }) {
  const bars = useWave(source, file, thing.version);
  const own = bars ? fewer(bars, n) : Array.from({ length: n }, () => 0.08);
  return (
    <svg
      className="thing-wave"
      viewBox={`0 0 ${n * 4} 20`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={own.map((bar, i) => `M${i * 4 + 1.5} ${10 - bar * 9.5}v${bar * 19}`).join("")} />
    </svg>
  );
}

/** Words in the font that was found. The page takes no font by its address, so it comes as bytes. */
export function Letters(props: OfThing & { file: ThingFile; sample: string }) {
  const { thing, source, file, sample } = props;
  const { client, film } = source;
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const family = `found ${`${file.path} ${thing.version}`.replace(/[^\w]+/g, " ").trim()}`;
  useEffect(() => {
    let face: FontFace | undefined;
    let gone = false;
    setState("loading");
    client
      .bytes(film, file.path, thing.version)
      .then((bytes) => new FontFace(family, bytes as Uint8Array<ArrayBuffer>).load())
      .then(
        (loaded) => {
          if (gone) return;
          face = loaded;
          document.fonts.add(loaded);
          setState("ready");
        },
        () => gone || setState("failed"),
      );
    return () => {
      gone = true;
      if (face) document.fonts.delete(face);
    };
  }, [client, film, file.path, thing.version, family]);
  return (
    <span
      className="thing-letters"
      data-state={state}
      dir="auto"
      style={state === "ready" ? { fontFamily: `"${family}"` } : undefined}
    >
      {state === "failed" ? "Did not load" : sample}
    </span>
  );
}
