/**
 * One of the team, drawn: the one figure of him there is, small in a line and large on a page that
 * is being made. The shape says who it is and the colour how it stands: cream while he rests, blue
 * while he works, and only then does he move.
 */
import { type CSSProperties, type ReactNode, useRef } from "react";
import { BETWEEN, LOOKS } from "./moves.ts";
import type { Member } from "./team.ts";
import { useMoves } from "./use-moves.ts";

/** The ball needs its room only for the large leap: small it is seen from nearer. */
const BALL = "13 22 74 74";

const look = (who: Member): CSSProperties => {
  const [x, y] = LOOKS[who];
  return { transform: `translate(${x}px, ${y}px)` };
};

const Eyes = (at: { who: Member; x: number; y: number; gap: number; r: number }) =>
  [-1, 1].map((side) => (
    <g key={side} transform={`translate(${at.x + side * at.gap} ${at.y})`}>
      <g className="crew-lid">
        <circle className="crew-eye" r={at.r} />
        <circle className="crew-pupil crew-look" style={look(at.who)} r={at.r * 0.56} />
      </g>
    </g>
  ));

const DRAWN: Record<Member, ReactNode> = {
  director: (
    <g className="crew-body">
      <g className="crew-clap">
        <rect x="12" y="26" width="76" height="16" rx="4" />
        <path
          className="crew-pupil"
          d="M24 26h10l-8 16H16ZM48 26h10l-8 16H40ZM72 26h10l-8 16H64Z"
        />
      </g>
      <rect x="12" y="44" width="76" height="44" rx="8" />
      <Eyes who="director" x={50} y={64} gap={13} r={9} />
    </g>
  ),
  researcher: (
    <>
      {/* The page he reads: only where he is large. */}
      <path className="crew-prop crew-page" d="M0 24H88M0 40H66M0 56H80M0 72H50" />
      <g className="crew-glass">
        <g className="crew-near">
          <path className="crew-line" d="M62 62 82 84" />
          <circle cx="43" cy="43" r="31" />
          <g transform="translate(43 43)">
            <g className="crew-lid">
              <circle className="crew-eye" r="22" />
              <circle className="crew-pupil crew-look" style={look("researcher")} r="11" />
            </g>
          </g>
        </g>
      </g>
    </>
  ),
  scout: (
    <>
      <g className="crew-body">
        <circle cx="50" cy="54" r="36" />
        <path className="crew-point" d="M62 5 65 25 48 22Z" />
        <Eyes who="scout" x={50} y={52} gap={13} r={9.5} />
      </g>
      {/* What he finds, an image and a song: only where he is large. */}
      <g className="crew-prop">
        <g className="crew-find-1">
          <rect className="crew-lit-1" x="-20" y="16" width="16" height="12" rx="3" />
        </g>
        <g className="crew-find-2">
          <path
            className="crew-lit-2"
            d="M112 24V12L121 10V22M112 24A3.4 3.4 0 1 1 111.9 24M121 22A3.4 3.4 0 1 1 120.9 22"
          />
        </g>
      </g>
    </>
  ),
  art: (
    <>
      <g className="crew-stroke-1">
        <rect className="crew-paint crew-draw-1" x="20" y="79" width="58" height="6" rx="1.5" />
      </g>
      <g className="crew-stroke-2">
        <rect className="crew-paint crew-draw-2" x="20" y="91" width="39" height="6" rx="1.5" />
      </g>
      <g className="crew-brush">
        <g className="crew-lean">
          <rect className="crew-wood" x="42" y="4" width="16" height="30" rx="7" />
          <path d="M28 32h44v26c0 16-14 20-22 36-8-16-22-20-22-36Z" />
          <Eyes who="art" x={50} y={49} gap={11} r={8.5} />
        </g>
      </g>
    </>
  ),
  animator: (
    <>
      <g className="crew-across">
        <ellipse className="crew-shadow crew-ground" cx="50" cy="92" rx="22" ry="3.6" />
      </g>
      {BETWEEN.map(({ t, x, y }, i) => (
        <circle
          key={t}
          className={`crew-between crew-between-${i}`}
          cx={50 + x}
          cy={66 + y}
          r={i === 0 || i === BETWEEN.length - 1 ? 3 : 1.8}
        />
      ))}
      <g className="crew-across">
        <g className="crew-hop">
          <g className="crew-squash">
            <circle cx="50" cy="66" r="25" />
            <Eyes who="animator" x={50} y={62} gap={9.5} r={8} />
          </g>
        </g>
      </g>
    </>
  ),
  sound: (
    <>
      <g className="crew-body">
        <rect x="20" y="8" width="60" height="84" rx="13" />
        <g className="crew-cone">
          <circle className="crew-pupil" cx="50" cy="64" r="19" />
          <circle cx="50" cy="64" r="8" />
        </g>
        <Eyes who="sound" x={50} y={29} gap={13} r={9} />
      </g>
      <g className="crew-wave crew-wave-1">
        <path className="crew-grow-1" d="M87 55q6 9 0 18" />
      </g>
      <g className="crew-wave crew-wave-2">
        <path className="crew-grow-2" d="M93 51q8 13 0 26" />
      </g>
    </>
  ),
  viewer: (
    <>
      <g className="crew-shell">
        <path d="M4 52Q50 6 96 52 50 98 4 52Z" />
        <g className="crew-white">
          <circle className="crew-eye" cx="50" cy="52" r="19" />
        </g>
        <g transform="translate(50 52)">
          <circle className="crew-pupil crew-look" style={look("viewer")} r="11" />
        </g>
      </g>
      {/* What goes past, on its line of time: only where he is large. */}
      <g className="crew-prop">
        <path className="crew-time" d="M8 100H92" />
        <g className="crew-seen">
          <circle className="crew-past" cx="50" cy="100" r="5" />
        </g>
      </g>
    </>
  ),
};

export function Figure(props: {
  who: Member;
  /** Somebody really works: blue, and moving while there is room for one more that moves. */
  works?: boolean;
  /** Large on a page with nothing else to see: he has what he works on beside him. */
  large?: boolean;
  /** Which of those beside each other: they do not begin together. */
  at?: number;
  /** He stands on a page that moves him itself, by what happens. */
  told?: boolean;
}) {
  const { who, works = false, large = false, at = 0, told = false } = props;
  const drawing = useRef<SVGSVGElement>(null);
  useMoves(drawing, who, { works, large, at, told });
  return (
    <svg
      ref={drawing}
      className="crew"
      data-who={who}
      data-works={works ? "" : undefined}
      data-large={large ? "" : undefined}
      viewBox={!large && who === "animator" ? BALL : "-4 -4 108 108"}
      aria-hidden="true"
    >
      {DRAWN[who]}
    </svg>
  );
}
