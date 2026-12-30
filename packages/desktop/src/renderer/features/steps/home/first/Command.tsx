/** The first step: the command that the chat calls, and the one line his terminal may need. */
import { Snippet } from "../Snippet.tsx";
import type { StepProps } from "./FirstSteps.tsx";
import { Stand } from "./Stand.tsx";

export function Command({ setup, heading, done }: StepProps) {
  const { command, failed: last } = setup.state;
  if (!command) return null;
  const busy = setup.busy === "link";
  const failed = last?.act === "link" ? last.why : undefined;
  const { state, at, line } = command;
  if (state === "line" && line) {
    return (
      <>
        <h1 ref={heading} tabIndex={-1}>
          Paste this once
        </h1>
        <p className="start-say">
          Open Terminal, paste the line and press Return. Then your chat finds framevise.
        </p>
        <Stand who={["director"]} tone="rest" className="start-line">
          <Snippet text={line} what="the line for your terminal" go />
        </Stand>
        <p className="start-note">
          framevise never changes your terminal's settings itself. This page goes on as soon as it
          works.
        </p>
      </>
    );
  }
  const taken = state === "taken";
  const wrong = failed !== undefined || taken;
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        {done ? "The command is ready" : "Add the framevise command"}
      </h1>
      <p className="start-say">Claude Code and OpenCode call it to make your film.</p>
      <Stand
        who={["director"]}
        tone={busy ? "team" : done ? "done" : wrong ? "wrong" : "rest"}
        className="start-command"
      >
        <code>framevise</code>
      </Stand>
      {wrong && !busy && (
        <p className="start-wrong" role="alert">
          {failed ?? `Something else lies at ${at}. Move it away, then try again.`}
        </p>
      )}
      {!done && (
        <button
          type="button"
          className="bare home-key start-go"
          data-tone={busy ? undefined : "go"}
          aria-disabled={busy || undefined}
          onClick={() => setup.ask({ act: "link" })}
        >
          {busy ? "Adding it" : wrong ? "Try again" : "Add it for me"}
        </button>
      )}
      {!taken && (
        <p className="start-note">
          {done
            ? `It is at ${at}.`
            : `It is a link to this app at ${at}. No password. To undo it, delete the link.`}
        </p>
      )}
    </>
  );
}
