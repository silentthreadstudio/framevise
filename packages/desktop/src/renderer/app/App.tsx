/** The app shell: the bar, over the films or one gate, which is a new film's step, is watched in the
 * screening room or is read on the board, and over both the screen for when no engine answers. */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { FrameviseBridge } from "../../preload/bridge.ts";
import { Films } from "../features/films/index.ts";
import { GateBoard } from "../features/gate-board/index.ts";
import { ScreeningRoom, screenedGate } from "../features/screening/index.ts";
import { Steps, stepOf } from "../features/steps/index.ts";
import { type Connection, useConnection, useResource } from "../shared/engine/index.ts";
import { stepTitle, words } from "../shared/words.ts";
import { Bar } from "./Bar.tsx";
import { NotRunning } from "./NotRunning.tsx";
import type { Route } from "./route.ts";
import { useSilent, useStart } from "./use-start.ts";
import { nextWaiting } from "./words.ts";

/** How often it is asked whether somebody works on the film on screen. */
const LOOK_MS = 5_000;

export function App({
  route,
  connection,
  bridge,
}: {
  route: Route;
  connection: Connection;
  bridge: Pick<FrameviseBridge, "onCommand" | "setMenu" | "startEngine">;
}) {
  const gateId = useSyncExternalStore(route.subscribe, route.current, route.current);
  const state = useConnection(connection);
  const { data: films, reload } = useResource(
    connection,
    "bar",
    (client) => client.films(),
    () => true,
  );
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
  // The menu offers only what would do something.
  const allFilms = !offline && gateId !== null;
  const next = !offline && nextWaiting(films ?? [], gateId) !== undefined;
  useEffect(() => bridge.setMenu({ allFilms, nextWaiting: next }), [bridge, allFilms, next]);
  const slug = gateId?.split(".")[0];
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
  const client = state.status === "looking" ? undefined : state.client;
  const epoch = state.status === "online" ? state.epoch : 0;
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
        if (command === "all-films") return route.open(null);
        if (command !== "next-waiting") return;
        const next = nextWaiting(now.films ?? [], route.current());
        if (next) route.open(next);
      }),
    [bridge, route],
  );

  return (
    <div className="shell">
      <Bar
        status={silent ? "silent" : state.status}
        films={films}
        gateId={gateId}
        detail={detail}
        url={(path, round) => stepped && client?.mediaUrl(stepped, path, `${epoch}.${round}`)}
        onFilms={() => route.open(null)}
        onOpen={route.open}
      />
      <div
        className="screens"
        inert={offline}
        data-older={gateId !== null && !stepOf(gateId) ? "" : undefined}
      >
        {gateId === null ? (
          <Films connection={connection} onOpen={route.open} />
        ) : stepOf(gateId) ? (
          <Steps key={gateId} gateId={gateId} connection={connection} onOpen={route.open} />
        ) : screened ? (
          <ScreeningRoom
            key={gateId}
            gateId={gateId}
            gate={screened}
            connection={connection}
            onOpen={route.open}
          />
        ) : (
          <GateBoard key={gateId} gateId={gateId} connection={connection} onOpen={route.open} />
        )}
      </div>
      {offline && (
        <NotRunning
          stopped={state.status === "offline" && state.client !== undefined}
          silent={silent}
          asked={start.state}
          onStart={start.ask}
        />
      )}
    </div>
  );
}

/** Which screen is up, for the window and for who switches between windows. */
export function titleOf(gateId: string | null, filmTitle?: string): string {
  if (gateId === null) return "Films · framevise";
  const [film = "", ...stage] = gateId.split(".");
  return `${stepTitle(stage.join("."))} · ${filmTitle ?? words(film)} · framevise`;
}
