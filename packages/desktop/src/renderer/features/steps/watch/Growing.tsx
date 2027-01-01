/**
 * The film before the whole of it is there: it plays from the first sketches on, and each finished
 * scene takes the place of its sketch. He comments as on a finished film, and there is no yes yet.
 */
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import type { TimelineState } from "../../../shared/engine/use-timeline.ts";
import type { Group } from "../../../shared/player/group.ts";
import type { Pictures } from "../../../shared/player/pictures.ts";
import { type Scene, sceneAt } from "../../../shared/player/scenes.ts";
import type { Grown, Pin } from "../../../shared/player/Timeline.tsx";
import { useStanding } from "../../../shared/player/use-transport.ts";
import type { Draft, Update } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { useLoads } from "../../../shared/review/loads.ts";
import { still } from "../../../shared/ui/move.ts";
import { type StepViewProps, useHeading } from "../Around.tsx";
import { notesOn, threadOf } from "../comments.ts";
import type { Every } from "../layers/every.ts";
import { Frames, usePicked, type Way, Ways, Which } from "../layers/Frames.tsx";
import { Head } from "../page/Words.tsx";
import { Page } from "../parts/Page.tsx";
import { Adding } from "../parts/Places.tsx";
import { pointOut } from "../parts/point-out.ts";
import { StepBar } from "../parts/StepBar.tsx";
import { GENERAL } from "../parts/topic.ts";
import { useTopics } from "../parts/use-topics.ts";
import { talkOf } from "../talk.ts";
import { Figure } from "../team/Figure.tsx";
import { memberOf } from "../team/team.ts";
import { useArrival } from "../use-arrival.ts";
import { ratioOf, useClips } from "../use-clips.tsx";
import type { BarState, Pen } from "../use-pen.ts";
import {
  cameWith,
  type GrowingScene,
  type Growing as Grows,
  SAYS,
  scenesIn,
  seenOf,
  toldOf,
} from "./grow.ts";
import { Player } from "./Player.tsx";
import { Now } from "./Selected.tsx";
import { useGrowing } from "./use-growing.ts";
import { useLanes } from "./use-lanes.ts";
import { useLine } from "./use-line.ts";
import { stays } from "./Waits.tsx";
import { aroundOf, pinsOf, stretchesOf } from "./yours.ts";

const ASKS = "Ask, or say what to change";
/** On a sketch his words come in time. */
const EARLY = "Say it before it is made";
const NO_YES = "You can say yes when every scene is ready.";

const isSketch = (scene: GrowingScene | undefined) =>
  scene?.state === "sketch" || scene?.state === "making";

export function Growing(
  props: StepViewProps & {
    growing: Grows;
    draft: Draft;
    update: Update;
    pen: Pen;
    bar: BarState | undefined;
  },
) {
  const { growing, step, detail, client, version, pen, bar, draft, update, online } = props;
  const revision = `${version}.0`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film: detail.film, revision, report, loads };
  const { w = 1920, h = 1080 } = stays(detail, step)?.media ?? {};
  const { now, next, comes, arrive } = useGrowing(growing, source, { w, h });
  const item = now?.item;
  /** The film in its scenes, as the video on screen has them. */
  const seen = useMemo(() => seenOf(growing, now?.growing ?? growing), [growing, now]);
  const scenes = useMemo(() => scenesIn((now?.growing ?? growing).scenes), [growing, now]);

  const clips = useClips({
    ...{ step, round: 1, items: item ? [item] : [], source, pen, scenes },
    ...{ next: next?.item, comes },
    notes: notesOn(detail, step),
    inView: () => true,
    first: "film",
    chosen: "film",
    timed: true,
  });
  const { group } = clips;

  const [told, setTold] = useState("");
  const come = useRef(() => {});
  come.current = () => {
    if (!next || !now || comes) return;
    const came = cameWith(next.growing, now.growing);
    const here = sceneAt(scenes, group.current().wanted / group.rate())?.id;
    setTold(toldOf(came, next.growing));
    arrive(here !== undefined && came.includes(here) && way === "video" && !still());
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the new one is there
  useEffect(() => {
    if (clips.arrived) come.current();
  }, [clips.arrived, next]);

  const [way, setWay] = useState<Way>("video");
  const [every, setEvery] = useState<Every>("all");
  const newest = next?.item ?? item;
  const { lanes, pictures } = useHeld(useLanes(source, newest), newest === item);
  const canFrame = item !== undefined && clips.clipOf(item) !== undefined;
  const marks = pen.write !== undefined;

  const open = draft.writing?.at.step === step ? draft.writing : undefined;
  const picked = usePicked(open, clips);
  const { topics, asks } = useTopics({
    ...{ step, clips, lanes, update, pen, scenes, writing: open },
    item: marks ? item : undefined,
    names: { whole: { name: "The whole film", says: GENERAL }, moment: "This moment" },
  });
  const line = useLine({ step, clips, item, scenes, pen, update, writing: open, marks });
  const rounds = threadOf({ detail, step, draft, writing: draft.writing?.key });
  const said = talkOf({ detail, step, rounds });
  const around = (from: number, to: number) => {
    setWay("video");
    clips.around(from, to);
  };
  const onPin = (pin: Pin) => {
    // One that is only here is opened again; what the team has is seen and heard.
    if (pin.tone === "his") return clips.onPin(pin);
    const at = aroundOf({ time: pin.from, range: pin.note.where.range });
    if (at) around(...at);
  };

  const grown = useMemo(() => {
    const helpers = detail.work?.helpers ?? [];
    return new Map(
      seen.map(({ state, who, at }, i): [string, Grown] => {
        const agent = helpers.find(({ id }) => id === who)?.agent;
        const works = agent !== undefined && (state === "making" || state === "again");
        const by = works && <Figure who={memberOf(agent).id} works at={i} />;
        return [scenes[i]?.id ?? "", { state, says: SAYS[state], stamp: at ?? "", by }];
      }),
    );
  }, [seen, scenes, detail.work?.helpers]);
  /** The scene that his words would be on. */
  const place = open?.time ?? open?.range?.[0];
  const early = useStanding(group, ({ wanted }) => {
    const on = sceneAt(scenes, place ?? wanted / group.rate());
    return isSketch(seen[scenes.findIndex((one) => one === on)]);
  });

  const arrival = useArrival();
  const heading = useHeading(undefined);
  const shape = item ? ratioOf(item) : w / h;
  return (
    <>
      <Page
        wide
        see={
          <>
            <div
              className="see-card"
              data-tall={shape < 1 ? "" : undefined}
              {...arrival}
              style={{ "--ratio": shape, "--n": 1 } as CSSProperties}
            >
              {item && (
                <div className="see-one" data-on="">
                  {clips.picture(item, undefined, asks?.picture)}
                </div>
              )}
            </div>
            {clips.ready && <Here group={group} scenes={scenes} seen={seen} ratio={shape} />}
            {item && (
              <Frames
                {...{ clips, item, source, pictures, every, scenes, picked }}
                open={way === "frames" && canFrame}
                onPick={marks ? () => pen.write?.(clips.about(item)) : undefined}
                onShut={() => setWay("video")}
              />
            )}
            {item && (
              <div className="see-over">
                <Ways way={canFrame ? way : "video"} onWay={setWay} disabled={!canFrame} />
                {way === "frames" && canFrame && (
                  <Which {...{ clips, every, scenes, item }} onEvery={setEvery} />
                )}
                {bar && pen.adding && (
                  <Adding
                    group={group}
                    onAdd={() => pen.write?.(clips.about(item))}
                    onDone={() => {
                      bar.addPlaces(false);
                      document.querySelector<HTMLElement>(".bar-write")?.focus();
                    }}
                  />
                )}
              </div>
            )}
          </>
        }
      >
        <Head page={{ ...props, back: undefined }}>
          <h1 ref={heading} tabIndex={-1} className="sr-only">
            Your film, while it is being made
          </h1>
          <p className="sr-only" role="status">
            {told}
          </p>
        </Head>
      </Page>
      <div className="step-dock">
        <Player
          // What it folds goes by the shape of the film.
          key={item ? "film" : "none"}
          {...{ clips, item, scenes, grown, lanes, pictures, onPin }}
          name="The film"
          pins={pinsOf({ own: clips.pins, came: [], said })}
          selected={clips.selected}
          onPins={(pins) => {
            bar?.look();
            pointOut(pins.map(({ note }) => note.id));
          }}
          onScene={line.onScene}
          about={line.aboutId}
          stretches={stretchesOf(said, 1, open)}
          onStretch={marks ? line.onStretch : undefined}
          onPlayStretch={({ from, to }) => around(from, to)}
          asks={asks?.sound}
          keys={{ frames: canFrame && marks }}
        />
        <StepBar
          {...{ around, bar, detail, online }}
          selected={{
            name: "all of it",
            live: <Now transport={group} rate={clips.rate} />,
            topics,
          }}
          actions={[]}
          asks={early ? EARLY : ASKS}
          closed={early ? EARLY : undefined}
          later={NO_YES}
          see={({ time }) => {
            const at = aroundOf({ time });
            if (at) around(...at);
          }}
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}

/** The scene he stands on and how it stands: one word, beside the picture or under a wide one. */
function Here(props: {
  group: Group;
  scenes: readonly Scene[];
  seen: readonly GrowingScene[];
  ratio: number;
}) {
  const { group, scenes, seen, ratio } = props;
  const id = useStanding(group, ({ wanted }) => sceneAt(scenes, wanted / group.rate())?.id);
  const scene = seen[scenes.findIndex((one) => one.id === id)];
  if (!scene) return null;
  return (
    <p
      className="see-here"
      data-state={scene.state}
      data-tall={ratio < 1 ? "" : undefined}
      style={{ "--ratio": ratio } as CSSProperties}
    >
      <strong dir="auto">{scene.title}</strong>
      <span>{SAYS[scene.state]}</span>
    </p>
  );
}

interface Drawn {
  lanes: TimelineState | undefined;
  pictures: Pictures;
}

/** The sound and the small pictures of the video on screen: those before it stand until it has some. */
function useHeld({ lanes, pictures }: Drawn, onScreen: boolean): Drawn {
  const held = useRef<Drawn>({ lanes: "making", pictures: "coming" });
  if (onScreen) {
    const { current: had } = held;
    const keepsLanes =
      typeof lanes !== "object" || ("why" in lanes && typeof had.lanes === "object");
    const keepsPictures =
      typeof pictures !== "object" || ("why" in pictures && typeof had.pictures === "object");
    held.current = {
      lanes: keepsLanes ? had.lanes : lanes,
      pictures: keepsPictures ? had.pictures : pictures,
    };
  }
  return held.current;
}
