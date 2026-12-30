/** The second step: one folder for all his films, set up for the chat he uses. */
import { useState } from "react";
import type { SetupHost } from "../../../../../preload/bridge.ts";
import { Icon } from "../../../../shared/ui/index.ts";
import { HOSTS, keepHost, readHost } from "../host.ts";
import type { StepProps } from "./FirstSteps.tsx";
import { Stand } from "./Stand.tsx";

const SITES: Record<SetupHost, string> = {
  claude: "https://claude.com/claude-code",
  opencode: "https://opencode.ai",
};
const ALL: readonly SetupHost[] = ["claude", "opencode"];

export function Folder({ setup, heading, done }: StepProps) {
  const { hosts, folder, failed: last } = setup.state;
  const failed = last && last.act !== "link" ? last.why : undefined;
  const [host, setHost] = useState<SetupHost>(readHost);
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
  const made = folder.for.includes(taken);
  const ready = done && made;
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        {ready ? "Your films go here" : "Where do your films go?"}
      </h1>
      <p className="start-say">One folder for all of them. Each film gets its own inside it.</p>
      <Stand
        who={["scout"]}
        tone={busy ? "team" : ready ? "done" : failed ? "wrong" : "rest"}
        className="start-folder"
      >
        <Icon name="folder" />
        <strong>{folder.at}</strong>
        {!busy && (
          <button
            type="button"
            className="bare home-key"
            onClick={() => setup.ask({ act: "choose" })}
          >
            Choose another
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
      {ready ? (
        <button
          type="button"
          className="bare home-key start-go"
          onClick={() => setup.ask({ act: "show" })}
        >
          Show in Finder
        </button>
      ) : (
        <button
          type="button"
          className="bare home-key start-go"
          data-tone={busy ? undefined : "go"}
          aria-disabled={busy || undefined}
          onClick={() => {
            keepHost(taken);
            void setup.ask({ act: "prepare", host: taken });
          }}
        >
          {busy ? "Setting it up" : failed ? "Try again" : "Use this folder"}
        </button>
      )}
      <p className="start-note">
        {ready
          ? `It is set up for ${folder.for.map((one) => HOSTS[one]).join(" and ")}.`
          : `framevise writes its team into this folder, for ${HOSTS[taken]}. Your other folders stay as they are.`}
      </p>
    </>
  );
}
