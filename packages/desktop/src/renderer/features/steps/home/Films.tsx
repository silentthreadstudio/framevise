/**
 * All films: those waiting for him, then those being made, then the finished ones. The chosen one
 * gives the page its colour. The field finds a film, and words that find none are a new idea.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Connection } from "../../../shared/engine/index.ts";
import { FullName, Icon } from "../../../shared/ui/index.ts";
import { WRITES } from "../NoteBar.tsx";
import { Bar, type Suggestion } from "../parts/Bar.tsx";
import { Page } from "../parts/Page.tsx";
import { type Part, Strip } from "../parts/Strip.tsx";
import { type Face, useFaces } from "./face.ts";
import { HOSTS, readHost, readyLine } from "./host.ts";
import { found, type Listed, says, stands } from "./listed.ts";

/** A longer name is not put on the main button. */
const NAMED_MAX = 18;

export function Films({
  connection,
  films,
  onOpen,
}: {
  connection: Connection;
  films: readonly Listed[];
  onOpen(gateId: string | null): void;
}) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string>();
  const [pick, setPick] = useState(0);
  const [copied, setCopied] = useState<{ line: string; by: boolean }>();
  const field = useRef<HTMLTextAreaElement>(null);
  const faces = useFaces(connection, films);
  const host = HOSTS[readHost()];

  const words = query.trim();
  const shown = words ? found(films, words) : films;
  const one = shown.find(({ key }) => key === chosen) ?? shown[0];
  const none = words !== "" && shown.length === 0;
  const face = one && faces.get(one.key);

  // A film that was not there before is the one he has just asked for in the chat.
  const before = useRef<Set<string>>(undefined);
  useEffect(() => {
    const had = before.current;
    before.current = new Set(films.map(({ key }) => key));
    const fresh = had && films.find(({ key }) => !had.has(key));
    if (!fresh || !copied) return;
    setCopied(undefined);
    setQuery("");
    setChosen(fresh.key);
  }, [films, copied]);

  useEffect(() => {
    // A letter anywhere goes into the field.
    const type = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!WRITES.test(event.key) || field.current?.closest("[inert]")) return;
      if ((event.target as Element).closest("textarea, input, select, [role=menu]")) return;
      field.current?.focus({ preventScroll: true });
    };
    addEventListener("keydown", type);
    return () => removeEventListener("keydown", type);
  }, []);

  const open = useCallback(
    (key: string) => {
      const gateId = films.find((film) => film.key === key)?.gateId;
      if (gateId) onOpen(gateId);
    },
    [films, onOpen],
  );
  const copy = () => {
    const line = readyLine(words);
    navigator.clipboard.writeText(line).then(
      () => setCopied({ line, by: false }),
      () => setCopied({ line, by: true }),
    );
  };

  const suggestions: Suggestion[] | undefined =
    words && one?.gateId
      ? [
          { icon: "right", label: `Open ${one.title}`, onPress: () => open(one.key) },
          { icon: "plus", label: "Copy as a new idea", onPress: copy },
        ]
      : undefined;

  const name = one && one.title.length <= NAMED_MAX ? `Open ${one.title}` : "Open it";

  return (
    <>
      <FullName />
      <Page
        fill
        picture={
          face?.src && !none
            ? {
                src: face.src,
                alt: "",
                ...(face.video === undefined ? {} : { video: face.video }),
              }
            : undefined
        }
        instead={
          !none && one && faces.has(one.key) && !face?.src ? (
            <p className="home-letter" aria-hidden="true">
              {[...one.title][0]?.toUpperCase()}
            </p>
          ) : null
        }
      >
        {none ? (
          <Idea words={words} host={host} copied={copied} />
        ) : (
          one && <Words one={one} face={face} />
        )}
      </Page>
      <div className="step-dock">
        <FilmStrip
          films={shown}
          faces={faces}
          chosen={one?.key}
          onChoose={setChosen}
        />
        <Bar
          selected={
            none
              ? { name: "A new film", icon: "plus" }
              : {
                  name: one?.title ?? "Films",
                  picture: face?.src && <Thumbnail face={face} />,
                }
          }
          writing={none}
          field={{
            ref: field,
            value: query,
            placeholder: "Find a film, or write an idea for a new one",
            label: "Find a film, or write an idea for a new one",
            hint: "Return opens the first film found, or copies a new idea.",
            max: 2000,
            onText: (next) => {
              setQuery(next);
              setPick(0);
              setCopied(undefined);
            },
            onKeyDown: (event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                if (words) return setQuery("");
                return field.current?.blur();
              }
              if (suggestions && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                event.preventDefault();
                return setPick((was) => 1 - was);
              }
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              if (suggestions) return suggestions[pick]?.onPress();
              if (none) return copy();
              if (one) open(one.key);
            },
          }}
          suggestions={suggestions && { items: suggestions, at: pick }}
          actions={[
            {
              id: "new",
              icon: "plus",
              label: "Start a new film",
              onPress: () => {
                setQuery("");
                requestAnimationFrame(() => field.current?.focus());
              },
            },
            { id: "tools", icon: "flask", label: "Tools", onPress: () => onOpen("tools") },
          ]}
          main={
            none
              ? { label: copied ? "Copy it again" : "Copy it", tone: "write", onPress: copy }
              : suggestions && pick === 1
                ? { label: "Copy it", tone: "write", onPress: copy }
                : one?.gateId
                  ? { label: name, tone: "go", onPress: () => open(one.key) }
                  : undefined
          }
        />
      </div>
    </>
  );
}

function Words({ one, face }: { one: Listed; face: Face | undefined }) {
  const long = one.title.length > 28 ? "very" : one.title.length > 10 ? "" : undefined;
  return (
    <div className="home-words" key={one.key}>
      <p className="see-n" data-state={one.state}>
        {stands(one)}
      </p>
      <h2 className="home-title" data-long={long} dir="auto">
        {one.title}
      </h2>
      {one.why ? (
        <p className="see-p" dir="auto">
          {one.why}
        </p>
      ) : (
        (face?.say || face?.shape) && (
          <p className="see-p" dir="auto">
            {face.say}
            {face.shape && <span>{face.shape}</span>}
          </p>
        )
      )}
      {one.state === "stopped" && (
        <p className="see-quiet">Nobody works on it now. Write “go on” in the chat.</p>
      )}
      {one.state !== "gone" && !one.gateId && (
        <p className="see-quiet">Nothing of it waits to be looked at here.</p>
      )}
    </div>
  );
}

/** Words that find no film: what they would start. */
function Idea(props: {
  words: string;
  host: string;
  copied: { line: string; by: boolean } | undefined;
}) {
  const { words, host, copied } = props;
  return (
    <div className="home-words" role="status">
      <p className="see-n">No film by that name</p>
      <h2 className="home-title" data-long="">
        {copied ? (copied.by ? "Copy this line." : "Copied. Now paste it.") : "A new film?"}
      </h2>
      <p className="see-p" dir="auto">
        {copied
          ? `Open ${host} in your films folder and paste it. The new film appears here by itself.`
          : `Copy it and paste it into ${host}: that starts a new film about it.`}
      </p>
      <p className="home-line" dir="auto">
        {copied?.line ?? readyLine(words)}
      </p>
    </div>
  );
}

/** Its picture, or the first letter of its name. */
function Thumbnail({ face }: { face: Face }) {
  return (
    <span className="bar-thing">
      {face.video === undefined ? (
        <img src={face.src} crossOrigin="anonymous" alt="" />
      ) : (
        <video
          src={`${face.src}#t=${face.video}`}
          crossOrigin="anonymous"
          muted
          preload="metadata"
        />
      )}
    </span>
  );
}

function FilmStrip(props: {
  films: readonly Listed[];
  faces: ReadonlyMap<string, Face>;
  chosen: string | undefined;
  onChoose(key: string): void;
}) {
  const { films, faces, chosen } = props;
  const box = useRef<HTMLDivElement>(null);
  /** How many stand past the right end, out of sight. */
  const [more, setMore] = useState(0);
  const count = useCallback(() => {
    const list = box.current?.querySelector(".parts-strip");
    if (!list) return setMore(0);
    const end = list.getBoundingClientRect().right;
    setMore(
      [...list.children].filter((part) => part.getBoundingClientRect().left > end - 48).length,
    );
  }, []);
  const inSight = useCallback(() => {
    box.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  useEffect(() => {
    const list = box.current?.querySelector(".parts-strip");
    if (!list) return;
    // A narrower window leaves the chosen one in sight.
    const watch = new ResizeObserver(() => {
      inSight();
      count();
    });
    watch.observe(list);
    list.addEventListener("scroll", count);
    return () => {
      watch.disconnect();
      list.removeEventListener("scroll", count);
    };
  }, [count]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what stands there changes what is past
  useEffect(() => {
    inSight();
    count();
  }, [chosen, films.length, faces.size]);

  const parts = films.map((film): Part => {
    const face = faces.get(film.key);
    const shape = Math.min(Math.max(face?.ratio ?? 16 / 9, 0.56), 1.78);
    return {
      key: film.key,
      name: film.title,
      sub: says(film),
      label: `${film.title}. ${says(film)}`,
      ratio: shape,
      ...(film.state === "making" ? { tone: "agent" as const } : {}),
      node: face?.src ? (
        face.video === undefined ? (
          <img src={face.src} crossOrigin="anonymous" alt="" draggable={false} />
        ) : (
          <video
            src={`${face.src}#t=${face.video}`}
            crossOrigin="anonymous"
            muted
            preload="metadata"
          />
        )
      ) : (
        <span className="strip-blank">
          {film.state === "gone" ? <Icon name="warn" /> : [...film.title][0]?.toUpperCase()}
        </span>
      ),
    };
  });

  return (
    <div ref={box} className="films-row">
      {parts.length === 0 ? (
        <p className="films-row-none">Clear the field to see all films again.</p>
      ) : (
        <Strip
          label="Your films"
          ratio={16 / 9}
          chosen={chosen}
          parts={parts}
          onChoose={props.onChoose}
        />
      )}
      {more > 0 && (
        <button
          type="button"
          className="bare film-more"
          aria-label={`${more} more films. Show them`}
          onClick={() =>
            box.current
              ?.querySelector(".parts-strip")
              ?.scrollBy({ left: box.current.clientWidth * 0.7, behavior: "smooth" })
          }
        >
          {more} more
          <Icon name="right" />
        </button>
      )}
    </div>
  );
}
