/**
 * The team, one drawn figure each. The shape says who it is and the colour how it stands: cream while
 * they rest, blue while they work, and only then do they move.
 */
import type { StepId } from "@framevise/spec";
import type { ReactNode } from "react";

export type Member = "director" | "researcher" | "scout" | "art" | "animator" | "sound" | "viewer";

/** Everybody, with what each does, in the order they come into a film. */
export const TEAM: readonly { id: Member; name: string; does: string }[] = [
  { id: "director", name: "Director", does: "Leads, and talks with you" },
  { id: "researcher", name: "Researcher", does: "Looks for what is true" },
  { id: "scout", name: "Scout", does: "Finds songs, images, ideas" },
  { id: "art", name: "Art director", does: "Draws the look" },
  { id: "animator", name: "Animator", does: "Makes things move" },
  { id: "sound", name: "Sound maker", does: "Song, voice and effects" },
  { id: "viewer", name: "Viewer", does: "Watches like a stranger" },
];

const BY_STEP: Record<StepId, Member> = {
  intent: "director",
  explore: "scout",
  plan: "art",
  looks: "art",
  moment: "animator",
  cut: "animator",
};

/** Who is drawn for a film at work: the one the host names, else the one its step is for. */
export function memberFor(agent: string | undefined, step: string | null): Member {
  const called = agent?.replace(/^fv-/, "").replaceAll("-", " ");
  const named = TEAM.find(({ name }) => name.toLowerCase() === called);
  return named?.id ?? BY_STEP[step as StepId] ?? "director";
}

const Eyes = (at: { x: number; y: number; gap: number; r: number; look: [number, number] }) =>
  [-1, 1].map((side) => (
    <g key={side} transform={`translate(${at.x + side * at.gap} ${at.y})`}>
      <circle className="crew-eye" r={at.r} />
      <circle
        className="crew-pupil"
        cx={at.look[0] * at.r * 0.42}
        cy={at.look[1] * at.r * 0.42}
        r={at.r * 0.56}
      />
    </g>
  ));

const DRAWN: Record<Member, ReactNode> = {
  director: (
    <>
      <g className="crew-clap">
        <rect x="12" y="26" width="76" height="16" rx="4" />
        <path
          className="crew-pupil"
          d="M24 26h10l-8 16H16ZM48 26h10l-8 16H40ZM72 26h10l-8 16H64Z"
        />
      </g>
      <rect x="12" y="44" width="76" height="44" rx="8" />
      <Eyes x={50} y={64} gap={13} r={9} look={[0.9, 0.2]} />
    </>
  ),
  researcher: (
    <>
      <path className="crew-line" d="M62 62 82 84" />
      <circle cx="43" cy="43" r="31" />
      <circle className="crew-eye" cx="43" cy="43" r="22" />
      <circle className="crew-pupil" cx="45" cy="38" r="11" />
    </>
  ),
  scout: (
    <>
      <circle cx="50" cy="54" r="36" />
      <path d="M62 5 65 25 48 22Z" />
      <Eyes x={50} y={52} gap={13} r={9.5} look={[0.6, -0.2]} />
    </>
  ),
  art: (
    <>
      <rect className="crew-wood" x="42" y="4" width="16" height="30" rx="7" />
      <path d="M28 32h44v26c0 16-14 20-22 36-8-16-22-20-22-36Z" />
      <Eyes x={50} y={49} gap={11} r={8.5} look={[-0.1, 0.7]} />
    </>
  ),
  animator: (
    <>
      <ellipse className="crew-shadow" cx="50" cy="92" rx="20" ry="4" />
      <g className="crew-hop">
        <circle cx="50" cy="48" r="25" />
        <Eyes x={50} y={44} gap={9.5} r={8} look={[0.2, -0.8]} />
      </g>
    </>
  ),
  sound: (
    <>
      <rect x="20" y="8" width="60" height="84" rx="13" />
      <circle className="crew-pupil" cx="50" cy="64" r="19" />
      <circle cx="50" cy="64" r="8" />
      <Eyes x={50} y={29} gap={13} r={9} look={[-0.5, 0]} />
      <path className="crew-wave" d="M87 55q6 9 0 18" />
      <path className="crew-wave" d="M93 51q8 13 0 26" />
    </>
  ),
  viewer: (
    <>
      <path d="M4 52Q50 6 96 52 50 98 4 52Z" />
      <circle className="crew-eye" cx="50" cy="52" r="19" />
      <circle className="crew-pupil" cx="45" cy="52" r="11" />
    </>
  ),
};

/** One of them; `works` gives it the blue of the team and its own movement. */
export function Figure({ who, works }: { who: Member; works?: boolean }) {
  return (
    <svg
      className="crew"
      data-who={who}
      data-works={works ? "" : undefined}
      viewBox="-4 -4 108 108"
      aria-hidden="true"
    >
      <g className="crew-body">{DRAWN[who]}</g>
    </svg>
  );
}

export function Team() {
  return (
    <section className="team" aria-labelledby="team-line">
      <ul>
        {TEAM.map(({ id, name, does }) => (
          <li key={id}>
            <Figure who={id} />
            <b>{name}</b>
            <span>{does}</span>
          </li>
        ))}
      </ul>
      <p id="team-line">Your team. They start when you do.</p>
    </section>
  );
}
