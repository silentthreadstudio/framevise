/**
 * The six steps as six small drawings of one invented story, a paper boat: asked, looked into,
 * planned in grey, then painted, at its big wave, and home as a film.
 */
import { STEP_IDS, STEP_NAMES, type StepId } from "@framevise/spec";
import type { ReactNode } from "react";

/** The paper boat, its keel at 0,0. */
const Boat = ({ x, y, s = 1, turn = 0 }: { x: number; y: number; s?: number; turn?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${s})`}>
    <path className="art-hull" d="M-30 -10H30L18 6H-18Z" />
    <path className="art-sail" d="M-15 -10 0 -36 15 -10Z" />
    <path className="art-fold" d="M0 -36V-10M-30 -10 0 0 30 -10" />
  </g>
);

const Frame = ({ x, big, children }: { x: number; big?: boolean; children: ReactNode }) => (
  <g transform={`translate(${x} 16)`}>
    <rect className={big ? "art-frame art-big" : "art-frame"} width="52" height="38" rx="3" />
    {children}
  </g>
);

const ART: Record<StepId, ReactNode> = {
  intent: (
    <>
      <text className="art-words" x="105" y="42" textAnchor="middle">
        Will it float?
      </text>
      <path className="art-ink" d="M55 51c28 4 72 -3 98 1" />
    </>
  ),
  explore: (
    <>
      <Boat x={62} y={47} s={0.62} turn={-8} />
      <path className="art-ink" d="M96 30q7 -9 14 0t14 0t14 0" />
      <path className="art-ink" d="M166 16c-8 11 -10 17 -5 21s14 2 12 -8c-1 -5 -4 -9 -7 -13Z" />
      <path
        className="art-ink"
        d="M112 70c18 -3 33 -14 40 -28M122 67l3 -12M134 61l1 -13M143 53l-2 -12"
      />
      <circle className="art-ring" cx="62" cy="36" r="27" />
    </>
  ),
  plan: (
    <>
      <Frame x={19}>
        <path className="art-ink" d="M4 30q8 -4 15 0t15 0t14 0" />
        <Boat x={24} y={27} s={0.42} />
      </Frame>
      <Frame x={79} big>
        <path className="art-ink" d="M3 33c12 2 20 -22 32 -22s9 16 14 20" />
        <Boat x={27} y={19} s={0.42} turn={-28} />
      </Frame>
      <Frame x={139}>
        <path className="art-ink" d="M4 30q10 3 20 0M26 33l22 -9" />
        <Boat x={33} y={25} s={0.42} turn={-6} />
      </Frame>
      <path className="art-ink" d="M72 35h6M132 35h6" />
    </>
  ),
  looks: (
    <>
      <rect className="art-sky" width="210" height="94" />
      <circle className="art-sun" cx="150" cy="24" r="13" />
      <path className="art-sea-far" d="M0 56q26 -9 52 0t52 0t52 0t54 0V94H0Z" />
      <Boat x={94} y={62} s={1.05} />
      <path className="art-sea" d="M0 68q26 -9 52 0t52 0t52 0t54 0V94H0Z" />
      <rect className="art-sea-far" x="168" y="66" width="10" height="16" rx="2" />
      <rect className="art-red" x="181" y="66" width="10" height="16" rx="2" />
      <rect className="art-card" x="194" y="66" width="10" height="16" rx="2" />
    </>
  ),
  moment: (
    <>
      <rect className="art-night" width="210" height="94" />
      <path className="art-sea-far" d="M0 70c30 -2 40 -16 64 -14s28 18 52 14s34 -14 94 -8V94H0Z" />
      <Boat x={107} y={42} s={1.02} turn={-27} />
      <path
        className="art-sea"
        d="M20 94c40 -2 54 -46 96 -46c24 0 34 18 20 24c-9 4 -18 -3 -12 -10c-20 4 -20 30 16 32Z"
      />
      <path className="art-spray" d="M146 40h.1M156 52h.1M141 27h.1M166 38h.1M72 36h.1M62 48h.1" />
    </>
  ),
  cut: (
    <>
      <rect className="art-dusk" width="210" height="94" />
      <circle className="art-red" cx="105" cy="58" r="27" />
      <rect className="art-night" y="58" width="210" height="36" />
      <path className="art-glint" d="M84 66h42M92 73h26M99 80h12" />
      <Boat x={62} y={66} s={0.78} />
      <rect className="art-track" x="92" y="80" width="104" height="4" rx="2" />
      <rect className="art-card" x="92" y="80" width="68" height="4" rx="2" />
      <rect className="art-card" x="158" y="75" width="4" height="14" rx="2" />
    </>
  ),
};

export function Drawings() {
  return (
    <ol className="drawings" aria-label="The six steps of a film">
      {STEP_IDS.map((id) => (
        <li key={id} data-step={id}>
          <svg viewBox="0 0 210 94" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            {ART[id]}
          </svg>
          <b>{STEP_NAMES[id]}</b>
        </li>
      ))}
    </ol>
  );
}
