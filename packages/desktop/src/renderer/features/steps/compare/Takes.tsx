/**
 * Two or three voices or songs under each other. A press on a sentence plays the same sentence of
 * each, one after the other; to go from one to the other keeps the place, so that he hears the
 * difference and nothing else.
 */
import type { SheetTake, ShownMedia, TakenParts } from "@framevise/spec";
import { stamp } from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import { bars } from "../../../shared/player/Timeline.tsx";
import type { Source } from "../../../shared/review/Files.tsx";
import { Icon, Play } from "../../../shared/ui/index.ts";
import { useWave } from "../explore/media.ts";
import { groupsOf, lineAt, sameLine } from "./choices.ts";

/** Between a sentence of one and the same of the next. */
const BREATH_MS = 320;
/** What the arrow keys go by in a song, seconds. */
const HOP = 5;

interface Now {
  id: string;
  playing: boolean;
  /** It plays this one sentence, of each. */
  line?: number | undefined;
}

export function Takes(props: {
  takes: readonly SheetTake[];
  /** What was shown: how long each of them is. */
  media: readonly ShownMedia[];
  source: Source;
  /** Names the files as they are now. */
  version: string;
  /** Those he has, and those he picked and has not sent. */
  taken: TakenParts;
  picked: TakenParts;
  onPick: ((take: SheetTake) => void) | undefined;
  /** The keys of the page are theirs while they are there. */
  keys: boolean;
  /** One begins to play: what else plays on the page stops. */
  onPlay?: (() => void) | undefined;
  /** The one he hears now. */
  onHear?: ((take: SheetTake) => void) | undefined;
}) {
  const { takes, source, version, taken, picked, onPick } = props;
  const groups = useMemo(() => groupsOf(takes), [takes]);
  const all = groups.flatMap((group) => group.takes);
  const tags = useRef(new Map<string, HTMLAudioElement>());
  const [now, setNow] = useState<Now>();
  const next = useRef<{ take: SheetTake; line: number }[]>([]);
  const breath = useRef<ReturnType<typeof setTimeout>>(undefined);
  const rows = useRef<HTMLDivElement>(null);

  const stop = () => {
    clearTimeout(breath.current);
    next.current = [];
    for (const tag of tags.current.values()) tag.pause();
  };
  const start = (take: SheetTake, second: number, line?: number) => {
    const tag = tags.current.get(take.id);
    if (!tag) return;
    clearTimeout(breath.current);
    props.onPlay?.();
    for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) {
      if (other !== tag) other.pause();
    }
    tag.currentTime = Math.min(second, Math.max(0, (tag.duration || second) - 0.05));
    tag.play().catch(() => {});
    setNow({ id: take.id, playing: true, line });
    props.onHear?.(take);
  };
  /** The place of the one before, in this one: the same sentence of a voice, the same second of a song. */
  const placeIn = (take: SheetTake): number => {
    const before = takes.find(({ id }) => id === now?.id);
    const tag = before && tags.current.get(before.id);
    if (!before || !tag || before.part !== take.part) {
      return tags.current.get(take.id)?.currentTime ?? 0;
    }
    if (before.id === take.id) return tag.ended ? 0 : tag.currentTime;
    if (before.lines && take.lines) return take.lines[lineAt(before, tag.currentTime)]?.from ?? 0;
    return tag.currentTime;
  };
  const toggle = (take: SheetTake) => {
    if (now?.id === take.id && now.playing) return stop();
    const second = placeIn(take);
    stop();
    start(take, second);
  };
  const playLine = (take: SheetTake, line: number) => {
    const [first, ...others] = sameLine(takes, take, line);
    stop();
    next.current = others.map((one) => ({ take: one, line }));
    const from = first?.lines?.[line]?.from;
    if (first && from !== undefined) start(first, from, line);
  };

  // The played part and the second are written as it goes; nothing is drawn anew for them.
  const paint = (id: string) => {
    const tag = tags.current.get(id);
    const row = rows.current?.querySelector<HTMLElement>(`[data-take="${id}"]`);
    if (!tag || !row || !tag.duration) return;
    row.style.setProperty("--played", String(tag.currentTime / tag.duration));
    const says = row.querySelector(".reading-second");
    if (says) says.textContent = stamp(tag.currentTime);
    const take = takes.find((one) => one.id === id);
    const line = take?.lines
      ? ((now?.id === id ? now.line : undefined) ?? lineAt(take, tag.currentTime))
      : -1;
    for (const [i, one] of row.querySelectorAll<HTMLElement>("[data-line]").entries()) {
      one.toggleAttribute("data-now", i === line);
    }
    const words = row.parentElement?.parentElement?.querySelector(".reading-words");
    const text = take?.lines?.[line]?.text;
    if (words && text && words.textContent !== text) words.textContent = text;
  };
  const painter = useRef(paint);
  painter.current = paint;
  const playing = now?.playing ? now : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one loop for each start
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const look = () => {
      const tag = tags.current.get(playing.id);
      const take = takes.find(({ id }) => id === playing.id);
      painter.current(playing.id);
      const end = playing.line === undefined ? undefined : take?.lines?.[playing.line]?.to;
      if (tag && end !== undefined && tag.currentTime >= end) {
        tag.pause();
        const [then, ...rest] = next.current;
        next.current = rest;
        const from = then?.take.lines?.[then.line]?.from;
        if (then && from !== undefined) {
          breath.current = setTimeout(() => {
            const kept = next.current;
            start(then.take, from, then.line);
            next.current = kept;
          }, BREATH_MS);
        }
        return;
      }
      frame = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as they go
  useEffect(() => () => clearTimeout(breath.current), []);

  const press = useRef<(event: KeyboardEvent) => void>(() => {});
  press.current = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const on = event.target as HTMLElement;
    const field = on instanceof HTMLTextAreaElement ? on : undefined;
    // Among words and on a list the keys are not theirs.
    if ((field && field.value !== "") || on.closest("input, select, [role=menu]")) return;
    const at = all.findIndex(({ take }) => take.id === now?.id);
    const one = all[Math.max(0, at)]?.take;
    if (!one) return;
    const { key } = event;
    const digit = all.find(({ number }) => String(number) === key);
    if (digit) {
      if (event.repeat || !onPick) return;
      onPick(digit.take);
    } else if (key === " ") {
      if (field || on.closest("button, a, summary") || event.repeat) return;
      toggle(one);
    } else if (field) return;
    else if (key === "ArrowDown" || key === "ArrowUp") {
      const other = all[at + (key === "ArrowUp" ? -1 : 1)];
      if (other && other.take.id !== now?.id) toggle(other.take);
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      const by = key === "ArrowLeft" ? -1 : 1;
      const second = tags.current.get(one.id)?.currentTime ?? 0;
      const line = one.lines?.[Math.max(0, lineAt(one, second) + by)];
      const goes = one.lines ? line?.from : Math.max(0, second + by * HOP);
      if (goes !== undefined) {
        stop();
        start(one, goes);
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  useEffect(() => {
    if (!props.keys) return;
    const listen = (event: KeyboardEvent) => press.current(event);
    addEventListener("keydown", listen, true);
    return () => removeEventListener("keydown", listen, true);
  }, [props.keys]);

  return (
    <div
      ref={rows}
      className="readings"
      style={
        {
          "--lanes": all.length,
          "--rest": groups.length > 1 ? `${groups.length * 48}px` : "40px",
        } as React.CSSProperties
      }
    >
      {groups.map(({ part, name, takes }) => (
        <section key={part} aria-label={name}>
          {groups.length > 1 && <h3>{name}</h3>}
          <ul>
            {takes.map(({ take, number }) => (
              <Lane
                key={take.id}
                {...{ take, number, source, version }}
                seconds={props.media.find(({ path }) => path === take.file)?.seconds}
                playing={now?.id === take.id && now.playing}
                line={now?.id === take.id && now.playing ? now.line : undefined}
                taken={taken[part] === take.id}
                picked={picked[part] === take.id}
                left={picked[part] !== undefined && picked[part] !== take.id}
                onTag={(tag) => {
                  if (tag) tags.current.set(take.id, tag);
                  else tags.current.delete(take.id);
                }}
                onToggle={() => toggle(take)}
                onLine={(line) => playLine(take, line)}
                onSecond={(second) => {
                  stop();
                  start(take, second);
                }}
                onState={(playing) =>
                  setNow((last) => (last?.id === take.id ? { ...last, playing } : last))
                }
                onSeen={() => paint(take.id)}
                onPick={onPick && (() => onPick(take))}
              />
            ))}
          </ul>
          {takes.some(({ take }) => take.lines) && (
            <p className="reading-words" dir="auto">
              {takes.length > 1
                ? "Press a sentence: you hear the same one of each."
                : "Press a sentence to hear it."}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

function Lane(props: {
  take: SheetTake;
  number: number;
  seconds: number | undefined;
  source: Source;
  version: string;
  playing: boolean;
  /** The one sentence that it plays. */
  line: number | undefined;
  taken: boolean;
  picked: boolean;
  /** He picked another. */
  left: boolean;
  onTag(tag: HTMLAudioElement | null): void;
  onToggle(): void;
  onLine(line: number): void;
  onSecond(second: number): void;
  onState(playing: boolean): void;
  onSeen(): void;
  onPick: (() => void) | undefined;
}) {
  const { take, number, source, version, playing, taken, picked, onPick } = props;
  const { title, lines } = take;
  const [read, setLong] = useState(0);
  const long = read || (props.seconds ?? 0);
  const [failed, setFailed] = useState(false);
  const wave = useWave(source, { path: take.file }, version);
  const drawn = useMemo(() => (wave ? bars(wave) : undefined), [wave]);
  const share = (seconds: number) => `${long > 0 ? Math.min(100, (seconds / long) * 100) : 0}%`;
  const shape = drawn && (
    <svg viewBox={`0 0 ${drawn.count} 100`} preserveAspectRatio="none" aria-hidden="true">
      <path d={drawn.d} />
    </svg>
  );
  return (
    <li
      className="reading"
      data-take={take.id}
      data-playing={playing ? "" : undefined}
      data-picked={picked ? "" : undefined}
      data-left={props.left ? "" : undefined}
    >
      {/* biome-ignore lint/a11y/useMediaCaption: a voice with its sentences beside it, or a song */}
      <audio
        ref={props.onTag}
        src={source.client.mediaUrl(source.film, take.file, version)}
        crossOrigin="anonymous"
        preload="auto"
        onLoadedMetadata={({ currentTarget }) => setLong(currentTarget.duration || 0)}
        onPlay={() => props.onState(true)}
        onPause={() => props.onState(false)}
        onSeeked={props.onSeen}
        onError={() => setFailed(true)}
      />
      <Play name={title} playing={playing} disabled={failed} onClick={props.onToggle} />
      <span className="board-number" aria-hidden="true">
        {number}
      </span>
      <p className="reading-name">
        <b dir="auto">{title}</b>
        {(take.line || failed) && (
          <small dir="auto">{failed ? "It did not load" : take.line}</small>
        )}
      </p>
      <span className="reading-second" aria-hidden="true">
        0:00
      </span>
      {onPick ? (
        <button
          type="button"
          className="bare reading-use"
          aria-pressed={picked}
          aria-keyshortcuts={String(number)}
          aria-label={`${picked ? "Leave" : taken ? "You have" : "Use"} ${title}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onPick}
        >
          {(picked || taken) && <Icon name="done" />}
          {picked ? "Your pick" : taken ? "Yours" : "Use this"}
        </button>
      ) : (
        taken && (
          <span className="reading-use" data-taken="">
            <Icon name="done" />
            Yours
          </span>
        )
      )}
      <div className="reading-wave">
        {shape}
        <div className="reading-played">{shape}</div>
        {lines && long > 0 ? (
          lines.map(({ text, from, to }, i) => (
            <button
              key={`${from}`}
              type="button"
              className="bare reading-line"
              data-line={i}
              data-only={props.line === i ? "" : undefined}
              style={{ left: share(from), width: share(to - from) }}
              title={text}
              aria-label={`Hear this sentence of each: ${text}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => props.onLine(i)}
            >
              <span dir="auto">{text}</span>
            </button>
          ))
        ) : (
          <button
            type="button"
            className="bare reading-any"
            aria-label={`Play ${title} from where you press`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              const { left, width } = event.currentTarget.getBoundingClientRect();
              const at = event.detail === 0 ? 0 : (event.clientX - left) / width;
              props.onSecond(Math.max(0, at) * long);
            }}
          />
        )}
      </div>
    </li>
  );
}
