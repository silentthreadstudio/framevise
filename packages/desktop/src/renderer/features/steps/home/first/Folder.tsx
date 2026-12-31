/** The second step: where framevise is to be, one of three ways, set up for the chat he uses. */
import { useState } from "react";
import type { SetupHost, SetupWay } from "../../../../../preload/bridge.ts";
import { Icon } from "../../../../shared/ui/index.ts";
import { HOSTS, keepHost, readHost } from "../host.ts";
import type { StepProps } from "./FirstSteps.tsx";
import { placeOf, WAYS } from "./model.ts";
import { Stand } from "./Stand.tsx";

const SITES: Record<SetupHost, string> = {
  claude: "https://claude.com/claude-code",
  opencode: "https://opencode.ai",
};
/** What the way asks for, and what he reads once it is set up. */
const SAYS: Record<SetupWay, { go: string; ready: string; other: string; note: string }> = {
  folder: {
    ...{ go: "Use this folder", ready: "Your films go here", other: "Choose another" },
    note: "Your other folders stay as they are.",
  },
  project: {
    ...{ go: "Use this project", ready: "It is in your project", other: "Choose another" },
    note: "Its videos are made in it too.",
  },
  user: {
    ...{ go: "Set it up everywhere", ready: "It is in all your projects", other: "" },
    note: "New videos go to their own folder, never into a project.",
  },
};
const ALL: readonly SetupHost[] = ["claude", "opencode"];

export function Folder({ setup, heading, done }: StepProps) {
  const { hosts, user, failed: last } = setup.state;
  const failed = last && last.act !== "link" ? last.why : undefined;
  const [host, setHost] = useState<SetupHost>(readHost);
  const [way, setWay] = useState<SetupWay>(setup.state.way);
  const busy = setup.busy === "prepare";
  if (hosts.length === 0 && !done) {
    return (
      <>
        <h1 ref={heading} tabIndex={-1}>
          You need Claude Code or OpenCode
        </h1>
        <p className="start-say">
          framevise makes films inside one of them. Install one and sign in.
        </p>
        <Stand who={["scout"]} tone="rest" className="start-hosts">
          {ALL.map((one) => (
            <a key={one} href={SITES[one]} target="_blank" rel="noreferrer">
              <b>{HOSTS[one]}</b>
              <span>
                {new URL(SITES[one]).host}
                <Icon name="out" />
              </span>
              <span className="sr-only">, opens in your browser</span>
            </a>
          ))}
        </Stand>
        <p className="start-note">Neither is on this Mac yet. This page goes on when one is.</p>
      </>
    );
  }
  // The one he took, where he has it.
  const taken = hosts.includes(host) ? host : (hosts[0] ?? host);
  const place = placeOf(setup.state, way, taken);
  const ready = place.for.includes(taken);
  const words = SAYS[way];
  // One for all his projects has no folder to pick, and a project has to be picked first.
  const picks = way === "user" ? undefined : { act: "choose" as const, way };
  const lacks = place.at === undefined;
  const go = () => {
    if (busy) return;
    if (lacks && picks) {
      void setup.ask(picks);
      return;
    }
    keepHost(taken);
    void setup.ask({ act: "prepare", way, host: taken });
  };
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        {ready ? words.ready : "Where do you want framevise?"}
      </h1>
      {user && (
        <fieldset className="start-ways" disabled={busy}>
          <legend className="sr-only">Where framevise is</legend>
          {WAYS.map(({ id, name, line }) => (
            <button
              key={id}
              type="button"
              className="bare"
              aria-pressed={id === way}
              onClick={() => setWay(id)}
            >
              <b>{name}</b>
              <span>{line}</span>
            </button>
          ))}
        </fieldset>
      )}
      <Stand
        who={["scout"]}
        tone={busy ? "team" : ready ? "done" : failed ? "wrong" : "rest"}
        className="start-folder"
      >
        <Icon name="folder" />
        <strong>{place.at ?? "No project yet"}</strong>
        {!busy && !lacks && picks && (
          <button type="button" className="bare home-key" onClick={() => setup.ask(picks)}>
            {words.other}
          </button>
        )}
      </Stand>
      {hosts.length > 1 && (
        <fieldset className="start-with" disabled={busy}>
          <legend>Make films with</legend>
          {hosts.map((one) => (
            <button
              key={one}
              type="button"
              className="bare"
              aria-pressed={one === taken}
              onClick={() => {
                keepHost(one);
                setHost(one);
                // Nothing is left to press where it is set up for both: this is the choice.
                if (place.for.includes(one)) void setup.ask({ act: "prepare", way, host: one });
              }}
            >
              {HOSTS[one]}
            </button>
          ))}
        </fieldset>
      )}
      {failed && !busy && (
        <p className="start-wrong" role="alert">
          {failed}
        </p>
      )}
      {way === "user" && user && !ready && (
        <p className="start-warn">{user.says[taken].replace(/\.?$/, ".")}</p>
      )}
      {!ready ? (
        <button
          type="button"
          className="bare home-key start-go"
          data-tone={busy ? undefined : "go"}
          aria-disabled={busy || undefined}
          onClick={go}
        >
          {busy
            ? "Setting it up"
            : lacks
              ? "Choose a project"
              : failed && last?.act === "prepare"
                ? "Try again"
                : words.go}
        </button>
      ) : (
        way !== "user" && (
          <button
            type="button"
            className="bare home-key start-go"
            onClick={() => setup.ask({ act: "show", way })}
          >
            Show in Finder
          </button>
        )
      )}
      <p className="start-note">
        {ready
          ? `It is set up for ${place.for.map((one) => HOSTS[one]).join(" and ")}.`
          : `framevise writes its team there, for ${HOSTS[taken]}. ${words.note}`}
      </p>
    </>
  );
}
