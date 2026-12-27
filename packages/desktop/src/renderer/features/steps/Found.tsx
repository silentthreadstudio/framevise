/** What was found: heard, read in its own letters, looked at, and each with where it is from. */
import type { SheetFound } from "@framevise/spec";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { FileMedia, type Source } from "../../shared/review/Files.tsx";
import { count } from "../../shared/review/model.ts";
import { Button, Icon } from "../../shared/ui/index.ts";
import { clock } from "../../shared/words.ts";
import { type Files, fileOf } from "./files.ts";
import { KINDS, type Kind, kindOf, sourceOf } from "./model.ts";

export function Found(props: {
  found: readonly SheetFound[];
  files: Files;
  source: Source;
  /** What a font writes: the film's own name. */
  sample: string;
}) {
  const { found, files, source, sample } = props;
  const all = found.map((one, i) => ({ ...one, key: i, kind: kindOf(one, files.files) }));
  return (
    <section className="found" aria-labelledby="found">
      <h2 id="found">
        What was found <span className="muted">{count(found.length, "thing")}</span>
      </h2>
      {KINDS.map(([kind, heading]) => {
        const some = all.filter((one) => one.kind === kind);
        return (
          some.length > 0 && (
            <div key={kind} className="found-kind">
              <h3>{heading}</h3>
              <ul data-kind={kind}>
                {some.map((one) => (
                  <li key={one.key}>
                    <Thing kind={kind} one={one} files={files} source={source} sample={sample} />
                  </li>
                ))}
              </ul>
            </div>
          )
        );
      })}
    </section>
  );
}

function Thing(props: {
  kind: Kind;
  one: SheetFound;
  files: Files;
  source: Source;
  sample: string;
}) {
  const { kind, one, files, source, sample } = props;
  const { file = "" } = one;
  const words = (
    <div className="found-words">
      <h4 dir="auto">{one.title}</h4>
      <p dir="auto">{one.line}</p>
      <From one={one} />
    </div>
  );
  if (kind === "sound") {
    const seconds = files.media.find(({ path }) => path === file)?.seconds;
    return (
      <Sound path={file} title={one.title} seconds={seconds} source={source}>
        {words}
      </Sound>
    );
  }
  return (
    <>
      {kind === "font" && <Letters path={file} sample={sample} source={source} />}
      {(kind === "picture" || kind === "clip") && (
        <FileMedia file={fileOf(files, file)} source={source} alt={one.title} />
      )}
      {words}
    </>
  );
}

/** The page it was found on, and what its licence is called. A file without one says so. */
function From({ one: { file, source, licence, title } }: { one: SheetFound }) {
  const page = sourceOf(source);
  const allowed = licence ?? (file ? "No licence named" : undefined);
  if (!page && !allowed) return null;
  return (
    <p className="found-from">
      {page && (
        <a href={page.href} rel="noreferrer noopener" target="_blank">
          {page.site}
          <span className="sr-only">, the page of {title}, opens in your browser</span>
          <Icon name="out" />
        </a>
      )}
      {allowed && <span dir="auto">{allowed}</span>}
    </p>
  );
}

function Sound(props: {
  path: string;
  title: string;
  seconds: number | undefined;
  source: Source;
  children: React.ReactNode;
}) {
  const { path, title, source } = props;
  const element = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(props.seconds ?? 0);
  const [failed, setFailed] = useState(false);
  const url = source.client.mediaUrl(source.film, path, source.revision);
  const toggle = () => {
    const tag = element.current;
    if (!tag) return;
    if (!tag.paused) return tag.pause();
    // One at a time, so that two songs are compared and not mixed.
    for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) other.pause();
    tag.play().catch(() => setPlaying(false));
  };
  return (
    <div className="song" data-playing={playing ? "" : undefined}>
      {/* biome-ignore lint/a11y/useMediaCaption: a song, with its name beside it */}
      <audio
        ref={element}
        src={url}
        crossOrigin="anonymous"
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const { duration } = event.currentTarget;
          setFailed(false);
          if (Number.isFinite(duration)) setLength(duration);
        }}
        onError={() => setFailed(true)}
      />
      <Button
        variant="light"
        className="song-key"
        aria-label={`${playing ? "Pause" : "Play"} ${title}`}
        disabled={failed}
        onClick={toggle}
      >
        <Icon name={playing ? "pause" : "play"} />
      </Button>
      {props.children}
      {failed ? (
        <p className="file-mark song-line">Did not load</p>
      ) : (
        <div className="song-line">
          <input
            type="range"
            aria-label={`Position in ${title}`}
            aria-valuetext={`${clock(at)} of ${clock(length)}`}
            min={0}
            max={length || 1}
            step="any"
            value={at}
            style={{ "--at": `${length ? (at / length) * 100 : 0}%` } as CSSProperties}
            onChange={(event) => {
              const to = Number(event.target.value);
              if (element.current) element.current.currentTime = to;
              setAt(to);
            }}
          />
          <span className="song-time">
            {clock(at)} / {clock(length)}
          </span>
        </div>
      )}
    </div>
  );
}

/** The film's name in the font. The page's policy takes no font by address, so it comes as bytes. */
function Letters({ path, sample, source }: { path: string; sample: string; source: Source }) {
  const { client, film, revision } = source;
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const family = `found ${path.replace(/[^\w]+/g, " ").trim()} ${revision.replace(/\W+/g, " ")}`;
  useEffect(() => {
    let face: FontFace | undefined;
    let gone = false;
    setState("loading");
    client
      .bytes(film, path, revision)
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
  }, [client, film, path, revision, family]);
  if (state === "failed") return <p className="file-mark letters">Did not load</p>;
  return (
    <div
      className="letters"
      data-state={state}
      style={state === "ready" ? { fontFamily: `"${family}"` } : undefined}
    >
      <p className="letters-name" dir="auto">
        {sample}
      </p>
      <p className="letters-all" aria-hidden="true">
        Aa Bb Gg Rr 0123456789 ?!&
      </p>
    </div>
  );
}
