/** The app shell: the bar, over the films or one gate, which is a new film's step, is watched in the
 * screening room or is read on the board, and over both the screen for when no engine answers. */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { FrameviseBridge } from "../../preload/bridge.ts";
import { GateBoard } from "../features/gate-board/index.ts";
import { ScreeningRoom, screenedGate } from "../features/screening/index.ts";
import {
  ExportContext,
  Home,
  missingNeeded,
  SetupContext,
  Steps,
  stepOf,
  Tools,
  UpdateContext,
  Updating,
  useUpdate,
} from "../features/steps/index.ts";
import { type Connection, useConnection, useResource } from "../shared/engine/index.ts";
import { stepTitle, words } from "../shared/words.ts";
import { Bar } from "./Bar.tsx";
import { go } from "./go.ts";
import { NotRunning } from "./NotRunning.tsx";
import type { Route } from "./route.ts";
import { Strip } from "./Strip.tsx";
import { isStarting, useSilent, useStart } from "./use-start.ts";
import { nextWaiting } from "./words.ts";

/** The address of the tools, which no gate has: a gate's has a dot. */
const TOOLS = "tools";

/** How often it is asked whether somebody works on the film on screen. */
const LOOK_MS = 5_000;

export function App({
  route,
  connection,
  bridge,
}: {
  route: Route;
  connection: Connection;
  bridge: Pick<
    FrameviseBridge,
    | "onCommand"
    | "setMenu"
    | "startEngine"
    | "export"
    | "onExport"
    | "setup"
    | "update"
    | "onUpdate"
  >;
}) {
  const gateId = useSyncExternalStore(route.subscribe, route.current, route.current);
  const onOpen = useCallback((to: string | null) => go(route, to), [route]);
  const state = useConnection(connection);
  const { data: list, reload } = useResource(
    connection,
    "bar",
    (client) => client.list(),
    () => true,
  );
  const films = list?.films;
  const first = gateId === null && list?.films.length === 0 && !list.unopened;
  // That the Director went, or came back, tells nobody: it is looked for while the team has the film.
  const theirs = films?.some((f) => f.film === gateId?.split(".")[0] && f.steps && !f.gate);
  useEffect(() => {
    if (!theirs) return;
    const timer = setInterval(reload, LOOK_MS);
    return () => clearInterval(timer);
  }, [theirs, reload]);
  const screened = gateId === null ? undefined : screenedGate(gateId);
  const start = useStart(state.status === "online", () => bridge.startEngine());
  // Two ways to learn that framevise is there and says nothing: the first connection, and a start.
  const late = useSilent(state.status);
  const silent = state.status !== "online" && (late || start.held);
  const offline = state.status === "offline" || silent;
  const update = useUpdate(bridge);
  const { offer } = update.state ?? {};
  const placing = offer?.stage === "placing" ? offer.version : undefined;
  /** It ran while this window was open, and stopped. */
  const stopped = state.status === "offline" && state.client !== undefined;
  const starting = state.status === "offline" && !silent && isStarting(start.state, stopped);
  // The menu offers only what would do something.
  const allFilms = !offline && gateId !== null;
  const next = !offline && nextWaiting(films ?? [], gateId) !== undefined;
  useEffect(() => bridge.setMenu({ allFilms, nextWaiting: next }), [bridge, allFilms, next]);
  const slug = gateId?.split(".")[0];
  /** No film is open: the films, the first screen or the tools. */
  const home = gateId === null || gateId === TOOLS;
  // What is missing is said at the top of those, and read again when he comes back to them.
  const {
    data: tools,
    error: toolsUnknown,
    reload: look,
  } = useResource(
    connection,
    "bar:tools",
    (client) => client.tools(),
    () => false,
  );
  useEffect(() => {
    if (!home) return;
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [home, look]);
  /** The film on screen, for its line at the top; the older films have none. */
  const stepped = gateId !== null && stepOf(gateId) !== undefined ? slug : undefined;
  const { data: detail, reload: again } = useResource(
    connection,
    `bar:${stepped}`,
    async (client) => (stepped === undefined ? undefined : client.film(stepped)),
    (event) => event.film === stepped,
  );
  useEffect(() => {
    if (!theirs) return;
    const timer = setInterval(again, LOOK_MS);
    return () => clearInterval(timer);
  }, [theirs, again]);
  const name = films?.find((f) => f.film === slug)?.title;
  useEffect(() => {
    document.title = titleOf(gateId, name);
  }, [gateId, name]);

  /** What a menu choice is carried out on, as it is when the choice is made. */
  const latest = useRef({ films, offline });
  latest.current = { films, offline };
  useEffect(
    () =>
      bridge.onCommand((command) => {
        const now = latest.current;
        if (now.offline) return;
        if (command === "all-films") return go(route, null);
        if (command !== "next-waiting") return;
        const next = nextWaiting(now.films ?? [], route.current());
        if (next) go(route, next);
      }),
    [bridge, route],
  );

  return (
    <UpdateContext value={update}>
      <div className="shell">
        <Strip name={home ? undefined : (name ?? words(slug ?? ""))} />
        <Bar
          status={silent ? "silent" : starting ? "starting" : state.status}
          films={films}
          gateId={gateId}
          detail={detail}
          client={state.status === "looking" ? undefined : state.client}
          onFilms={() => onOpen(null)}
          onOpen={onOpen}
          first={first && !offline}
          missing={tools === undefined || toolsUnknown ? undefined : missingNeeded(tools)}
        />
        <div
          className="screens"
          inert={offline || placing !== undefined}
          data-older={!home && !stepOf(gateId) ? "" : undefined}
        >
          {gateId === null ? (
            <SetupContext value={bridge}>
              <Home connection={connection} onOpen={onOpen} />
            </SetupContext>
          ) : gateId === TOOLS ? (
            <SetupContext value={bridge}>
              <Tools connection={connection} onOpen={onOpen} />
            </SetupContext>
          ) : stepOf(gateId) ? (
            <ExportContext value={bridge}>
              <Steps key={gateId} gateId={gateId} connection={connection} onOpen={onOpen} />
            </ExportContext>
          ) : screened ? (
            <ScreeningRoom
              key={gateId}
              gateId={gateId}
              gate={screened}
              connection={connection}
              onOpen={onOpen}
            />
          ) : (
            <GateBoard key={gateId} gateId={gateId} connection={connection} onOpen={onOpen} />
          )}
        </div>
        {placing !== undefined ? (
          <Updating version={placing} />
        ) : (
          offline && (
            <NotRunning stopped={stopped} silent={silent} asked={start.state} onStart={start.ask} />
          )
        )}
      </div>
    </UpdateContext>
  );
}

/** Which screen is up, for the window and for who switches between windows. */
export function titleOf(gateId: string | null, filmTitle?: string): string {
  if (gateId === null) return "Films · Framevise";
  if (gateId === TOOLS) return "Tools · Framevise";
  const [film = "", ...stage] = gateId.split(".");
  return `${stepTitle(stage.join("."))} · ${filmTitle ?? words(film)} · Framevise`;
}
