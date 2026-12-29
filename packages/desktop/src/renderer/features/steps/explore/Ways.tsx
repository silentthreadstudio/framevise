/**
 * The two or three films it could be, shown like the looks: one large, the others in the strip,
 * each with what it grew from.
 */
import type { SheetAnswer } from "@framevise/spec";
import { type CSSProperties, type ReactNode, useState } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Icon } from "../../../shared/ui/index.ts";
import { type Files, fileOf } from "../files.ts";
import { letterOf } from "../mix.ts";
import { Page } from "../parts/Page.tsx";
import { Say } from "../Say.tsx";
import { Sight } from "../Stage.tsx";
import { Letters, Look } from "./Look.tsx";
import { fontOf, looksOf, signOf, type Thing } from "./things.ts";

const COUNTS = ["one", "two", "three"];

export function Ways(props: {
  answers: readonly SheetAnswer[];
  /** The one that is large. */
  at: number;
  things: readonly Thing[];
  files: Files;
  source: Source;
  sample: string;
  say: string;
  weak: string | undefined;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onOpen(id: string): void;
  above: ReactNode;
  /** How he answered, or what he asked for. */
  answered: ReactNode;
  /** He looks back: only what was answered stands here. */
  looked: ReactNode;
}) {
  const { answers, at, things, files, source, heading } = props;
  const [told, setTold] = useState(false);
  /** The picture's own shape, once it is here: what was measured of it can be missing. */
  const [own, setOwn] = useState<{ of: string; ratio: number }>();
  const one = answers[at] as SheetAnswer;
  const { id, title, line, file, suggested, weak } = one;
  const media = files.media.find(({ path }) => path === file);
  const there = media !== undefined;
  const url = there ? source.client.mediaUrl(source.film, media.path, source.revision) : undefined;
  const measured = media?.w && media.h ? media.w / media.h : undefined;
  const ratio = own && own.of === url ? own.ratio : measured;
  const shaped = (of: Element) => {
    const w =
      of instanceof HTMLVideoElement ? of.videoWidth : (of as HTMLImageElement).naturalWidth;
    const h =
      of instanceof HTMLVideoElement ? of.videoHeight : (of as HTMLImageElement).naturalHeight;
    if (url && w && h) setOwn({ of: url, ratio: w / h });
  };
  const found = media === undefined ? undefined : fileOf(files, media.path);
  const from = (one.from ?? []).flatMap(
    (id) => things.find((thing) => thing.id === id && !thing.gone) ?? [],
  );
  return (
    <Page
      picture={url && found?.kind === "image" ? { src: url, alt: "", wash: 0.85 } : undefined}
      see={
        <div
          className="way-see"
          key={id}
          style={ratio ? ({ "--ratio": ratio } as CSSProperties) : undefined}
          onLoadCapture={({ target }) => shaped(target as Element)}
          onLoadedMetadataCapture={({ target }) => shaped(target as Element)}
        >
          {url && found ? (
            found.kind === "image" ? (
              <img src={url} crossOrigin="anonymous" alt={`The sketch of ${title}`} />
            ) : (
              <Sight file={found} url={url} />
            )
          ) : (
            <p dir="auto">
              <b>{title}</b>
              {file !== undefined && <span>The sketch comes here</span>}
            </p>
          )}
        </div>
      }
    >
      {props.above}
      {props.answered}
      {props.looked ?? (
        <>
          <p className="see-n">
            {answers.length > 1
              ? `Way ${letterOf(at)} of ${COUNTS[answers.length - 1] ?? answers.length}`
              : "One way to tell it"}
            {suggested && <b>Suggested</b>}
          </p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="see-title"
            data-long={title.length > 28 ? "" : undefined}
            dir="auto"
          >
            {title}
          </h1>
          {line && (
            <p className="see-p" dir="auto">
              {line}
            </p>
          )}
          {from.length > 0 && (
            <section className="way-grew" aria-label="It grew from">
              <h2>It grew from</h2>
              <ul>
                {from.map((thing) => {
                  const [look] = looksOf(thing);
                  const font = fontOf(thing);
                  return (
                    <li key={thing.id}>
                      <button
                        type="button"
                        className="bare"
                        title={thing.title}
                        data-like={thing.mark === "like" ? "" : undefined}
                        onClick={() => props.onOpen(thing.id)}
                      >
                        <span className="way-grew-face" aria-hidden="true">
                          {look ? (
                            <Look file={look} version={thing.version} source={source} w={160} />
                          ) : font ? (
                            <Letters {...{ thing, source }} sample={props.sample} file={font} />
                          ) : (
                            <Icon name={signOf(thing.kind)} />
                          )}
                        </span>
                        <b dir="auto">{thing.title}</b>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {weak && (
            <p className="see-quiet" dir="auto">
              Not sure yet: {weak}
            </p>
          )}
          {props.weak && (
            <p className="see-quiet" dir="auto">
              The Director is not sure: {props.weak}
            </p>
          )}
          {props.say && (
            <button
              type="button"
              className="bare look-more"
              aria-expanded={told}
              onClick={() => setTold(!told)}
            >
              {told ? "Show less" : "What the Director says"}
            </button>
          )}
          {told && <Say text={props.say} />}
        </>
      )}
    </Page>
  );
}
