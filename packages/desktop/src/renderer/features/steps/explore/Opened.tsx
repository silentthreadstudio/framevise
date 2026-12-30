/** One thing of the table, over all of the window: large, with where it is from. */
import type { Note } from "@framevise/spec";
import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Button, Icon } from "../../../shared/ui/index.ts";
import { clock } from "../../../shared/words.ts";
import { sourceOf } from "../model.ts";
import { PlayKey } from "../PlayKey.tsx";
import { Stage } from "../Stage.tsx";
import { teamName } from "../team/team.ts";
import type { Pen } from "../use-pen.ts";
import { useSpace } from "../use-space.ts";
import { NUMBER } from "./Card.tsx";
import { Letters, Wave } from "./Look.tsx";
import { fewer, useWave } from "./media.ts";
import { FindPlayer } from "./Player.tsx";
import { Says, type SaysProps } from "./Says.tsx";
import { fontOf, looksOf, soundOf, type Thing, type ThingFile } from "./things.ts";

export interface OpenedProps {
  thing: Thing;
  /** All of its kind, in the order of the table. */
  same: readonly Thing[];
  /** What it was made because of. */
  parent: Thing | undefined;
  source: Source;
  sample: string;
  onOpen(id: string): void;
  onBack(): void;
  /** Where Back leads, in words. */
  to: string;
  onAnswer?: ((mark: "again" | "leave") => void) | undefined;
  onSay?: SaysProps["onSay"];
  onComment?: SaysProps["onComment"];
  comments: number;
  pen: Pen;
  notes: readonly Note[];
  /** Where a clip has its line of time. */
  foot: HTMLElement | null;
}

export function Opened(props: OpenedProps & { above: React.ReactNode }) {
  const { thing, parent, onOpen, onBack } = props;
  const { title, line, by, licence, kind, failed } = thing;
  const heading = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another thing is seen from its top
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest(".step-page")?.scrollTo(0, 0);
  }, [thing.id]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onBack();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [onBack]);
  const page = sourceOf(thing.source);
  return (
    <>
      <div className="table-side pane thing-page">
        {props.above}
        <Button className="side-back" onClick={onBack}>
          <Icon name="left" />
          {props.to}
        </Button>
        <h1 ref={heading} tabIndex={-1} dir="auto">
          {title}
        </h1>
        <Says
          thing={thing}
          comments={props.comments}
          onSay={props.onSay}
          onComment={props.onComment}
        />
        {thing.elsewhere && page && (
          <p>
            <a href={page.href} target="_blank" rel="noreferrer">
              {kind === "picture" ? "See" : "Watch"} it on {page.site}
            </a>
          </p>
        )}
        {failed && <p dir="auto">It did not open. {failed}</p>}
        {line && !inWords(thing) && <p dir="auto">{line}</p>}
        {(by || (page ? !thing.elsewhere : thing.source)) && (
          <>
            <h2 className="side-name">Where it is from</h2>
            {by && <p dir="auto">{by}</p>}
            {/* A file of the film is no address: it is said, not linked. */}
            {!page && thing.source && <p dir="auto">{thing.source}</p>}
            {page && !thing.elsewhere && (
              <p>
                <a href={page.href} target="_blank" rel="noreferrer">
                  {page.site}
                </a>
              </p>
            )}
          </>
        )}
        {licence && (
          <>
            <h2 className="side-name">May we use it?</h2>
            <p dir="auto">{licence}</p>
          </>
        )}
        <More key={thing.id} {...{ thing, parent, onOpen }} />
      </div>
      <Large {...props} />
    </>
  );
}

/** What the helper wrote down for the team, who it was, and what sent him: there for who asks. */
function More({ thing, parent, onOpen }: Pick<OpenedProps, "thing" | "parent" | "onOpen">) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { text, who, kind } = thing;
  if (!text && !who && !parent) return null;
  return (
    <>
      <Button
        variant="quiet"
        className="thing-more"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {open ? "Less" : "More"}
        <span className="sr-only"> about {thing.title}</span>
        <Icon name={open ? "up" : "down"} />
      </Button>
      <div id={id} hidden={!open}>
        {text && (
          <p dir="auto" className="thing-text">
            {text}
          </p>
        )}
        {who && (
          <>
            <h2 className="side-name">{kind === "test" ? "Who made it" : "Who found it"}</h2>
            <p>{teamName(who)}</p>
          </>
        )}
        {parent && (
          <>
            <h2 className="side-name">Because of</h2>
            <p>
              <Button variant="quiet" className="thing-parent" onClick={() => onOpen(parent.id)}>
                {parent.title}
              </Button>
            </p>
          </>
        )}
      </div>
    </>
  );
}

/** A thing of words alone: they stand large, and once. */
const inWords = (thing: Thing) =>
  !thing.failed && looksOf(thing).length === 0 && !soundOf(thing) && !fontOf(thing);

const NUMBERS = ["", "one", "two", "three", "four", "five"];

function Large(props: OpenedProps) {
  const { thing, same, source, sample, onOpen, onAnswer } = props;
  const at = same.findIndex(({ id }) => id === thing.id);
  const beyond = (by: number) => {
    const next = same[(at + by + same.length) % same.length];
    if (next) onOpen(next.id);
  };
  const looks = looksOf(thing);
  const clip = thing.failed ? undefined : looks.find((file) => file.kind === "video");
  if (clip) {
    const { pen, notes, foot } = props;
    return (
      <FindPlayer
        key={`${thing.id} ${clip.path}`}
        {...{ thing, source, pen, notes, foot }}
        file={clip}
      >
        {same.length > 1 && <Beyond onGo={beyond} />}
      </FindPlayer>
    );
  }
  if (looks.length > 0) {
    // The clip first, and then its moments.
    return (
      <Stage
        key={thing.id}
        items={looks.map((file) => ({ title: "", file, w: file.w, h: file.h }))}
        source={{ ...source, revision: thing.version }}
        ratio={16 / 9}
        empty="It comes here"
        onBeyond={same.length > 1 ? beyond : undefined}
      />
    );
  }
  const sound = soundOf(thing);
  const font = fontOf(thing);
  const others = same.filter(({ id }) => id !== thing.id);
  const some = others.length > 0 && (sound || font) && (
    <section className="open-others" aria-labelledby="the-others">
      <h2 id="the-others" className="side-name">
        {others.length === 1
          ? "The other one"
          : `The other ${NUMBERS[others.length] ?? others.length}`}
      </h2>
      <ul>
        {others.map((one) => (
          <Other key={one.id} {...{ source, sample }} thing={one} onOpen={() => onOpen(one.id)} />
        ))}
      </ul>
    </section>
  );
  return (
    <section className="sight open-thing" aria-label={thing.title}>
      {thing.failed ? (
        <div className="open-words">
          <p>The team could not open this source.</p>
          {onAnswer && (
            <p className="thing-keys">
              <Button onClick={() => onAnswer("again")}>Try again</Button>
              <Button onClick={() => onAnswer("leave")}>Leave it</Button>
            </p>
          )}
        </div>
      ) : sound ? (
        <Song key={thing.id} {...{ thing, source }} file={sound} />
      ) : font ? (
        <div className="open-letters">
          <Letters {...{ thing, source, sample }} file={font} />
          <Letters {...{ thing, source }} file={font} sample="ABCDEFGHIJKLMNOPQRSTUVWXYZ" />
          <Letters
            {...{ thing, source }}
            file={font}
            sample="abcdefghijklmnopqrstuvwxyz 0123456789"
          />
        </div>
      ) : (
        <div className="open-words" data-number={thing.title.length <= NUMBER ? "" : undefined}>
          <p dir="auto">{thing.title}</p>
          {thing.line && <p dir="auto">{thing.line}</p>}
        </div>
      )}
      {some}
    </section>
  );
}

/** To the one before and the next: beside a clip the arrow keys go through its pictures. */
function Beyond({ onGo }: { onGo(by: number): void }) {
  return (
    <div className="open-beyond">
      <Button className="sight-key" aria-label="Before" onClick={() => onGo(-1)}>
        <Icon name="left" />
      </Button>
      <Button className="sight-key" aria-label="Next" onClick={() => onGo(1)}>
        <Icon name="right" />
      </Button>
    </div>
  );
}

function Other(props: { thing: Thing; source: Source; sample: string; onOpen(): void }) {
  const { thing, source, sample, onOpen } = props;
  const sound = soundOf(thing);
  const font = fontOf(thing);
  return (
    <li
      className="thing"
      data-shape={sound ? "sound" : "font"}
      style={{ "--high": sound ? "64px" : "110px" } as CSSProperties}
    >
      <div className="thing-face">
        {sound ? (
          <>
            <PlayKey
              url={source.client.mediaUrl(source.film, sound.path, thing.version)}
              name={thing.title}
            />
            <span className="thing-sound">
              <OpenKey thing={thing} onOpen={onOpen} />
              <Wave {...{ thing, source }} file={sound} n={65} />
            </span>
          </>
        ) : (
          font && <Letters {...{ thing, source, sample }} file={font} />
        )}
      </div>
      {!sound && <OpenKey thing={thing} onOpen={onOpen} />}
    </li>
  );
}

const OpenKey = ({ thing, onOpen }: { thing: Thing; onOpen(): void }) => (
  <button type="button" className="bare thing-open" onClick={onOpen}>
    <span dir="auto">{thing.title}</span>
  </button>
);

/** How many bars the large wave has. */
const BARS = 220;

/** A song or a voice: all of it as a wave, and in it the seconds the film would use. */
function Song({ thing, source, file }: { thing: Thing; source: Source; file: ThingFile }) {
  const sound = useRef<HTMLAudioElement>(null);
  const wave = useWave(source, file, thing.version);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [read, setRead] = useState(0);
  const [failed, setFailed] = useState(false);
  const length = file.seconds ?? read;
  const bars = wave ? fewer(wave, BARS) : Array.from({ length: BARS }, () => 0.04);
  const [from, to] = thing.use ?? [0, 0];
  const used =
    thing.use && length > 0 ? ([from / length, Math.min(1, to / length)] as const) : undefined;
  const toggle = () => {
    const tag = sound.current;
    if (!tag) return;
    if (!tag.paused) return tag.pause();
    for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) other.pause();
    // It starts where the film would.
    if (tag.currentTime === 0 && thing.use) tag.currentTime = from;
    tag.play().catch(() => setPlaying(false));
  };
  useSpace(toggle);
  const past = length ? at / length : 0;
  return (
    <div className="open-song">
      {/* biome-ignore lint/a11y/useMediaCaption: a song, with its name beside it */}
      <audio
        ref={sound}
        src={source.client.mediaUrl(source.film, file.path, thing.version)}
        crossOrigin="anonymous"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
        onLoadedMetadata={({ currentTarget: { duration } }) =>
          setRead(Number.isFinite(duration) ? duration : 0)
        }
        onError={() => setFailed(true)}
      />
      <div className="open-wave">
        {used && (
          <p style={{ "--from": used[0], "--to": used[1] } as CSSProperties}>
            <span>The {Math.round(to - from)} seconds we would use</span>
          </p>
        )}
        <svg viewBox={`0 0 ${BARS * 4} 100`} preserveAspectRatio="none" aria-hidden="true">
          {bars.map((bar, i) => {
            const here = (i + 0.5) / BARS;
            const from = used && past >= used[0] ? used[0] : 0;
            const mine = used && here >= used[0] && here <= used[1];
            return (
              <path
                // biome-ignore lint/suspicious/noArrayIndexKey: always the same bars
                key={i}
                d={`M${i * 4 + 2} ${50 - Math.max(bar * 49, 1)}V${50 + Math.max(bar * 49, 1)}`}
                data-used={mine ? "" : undefined}
                data-past={here >= from && here <= past ? "" : undefined}
              />
            );
          })}
        </svg>
        <input
          type="range"
          aria-label={`Where in ${thing.title}`}
          aria-valuetext={`${clock(at)} of ${clock(length)}`}
          min={0}
          max={length || 1}
          step="any"
          value={at}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (sound.current) sound.current.currentTime = next;
            setAt(next);
          }}
        />
      </div>
      <p className="open-keys">
        <Button
          variant="light"
          className="play-key"
          aria-label={`${playing ? "Stop" : "Play"} ${thing.title}`}
          disabled={failed}
          onClick={toggle}
        >
          <Icon name={playing ? "pause" : "play"} />
        </Button>
        <span>{failed ? "Did not load" : clock(at)}</span>
        <span>{clock(length)}</span>
      </p>
    </div>
  );
}
