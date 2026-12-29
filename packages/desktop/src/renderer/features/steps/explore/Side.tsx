/** The words beside the table: what he does here, what the team asks, and what he said so far. */

import type { RoomFilmResponse } from "@framevise/spec";
import type { ReactNode } from "react";
import { Button, Icon, Line } from "../../../shared/ui/index.ts";
import type { Region } from "./regions.ts";
import { atWork, type Thing } from "./things.ts";

/** What he picked out to see alone. */
export type Only = "like" | "no" | undefined;

/** The questions of the team, and then what answers none; each line leads to its region. */
export function Asks(props: {
  regions: readonly Region[];
  fresh?: ReadonlySet<string>;
  onRegion(key: string): void;
  /** What all of it is called, where it is one list. */
  all?: string;
}) {
  const { regions, fresh, onRegion, all } = props;
  const asked = all ? [] : regions.filter(({ kind }) => !kind);
  const rest = all ? regions : regions.filter(({ kind }) => kind);
  const list = (title: string, some: readonly Region[]) =>
    some.length > 0 && (
      <section>
        <h2 className="side-name">{title}</h2>
        <ul className="side-lines">
          {some.map(({ key, title, sign, things, helpers }) => {
            const news = fresh ? things.filter(({ id }) => fresh.has(id)).length : 0;
            return (
              <li key={key}>
                <Line name={title} icon={sign} onOpen={() => onRegion(key)}>
                  {news > 0 && <em>{news} new</em>}
                  {helpers.length > 0 ? <b>At work</b> : null}
                  <span>
                    {things.length}
                    <span className="sr-only"> finds</span>
                  </span>
                </Line>
              </li>
            );
          })}
        </ul>
      </section>
    );
  return (
    <>
      {list("The team asks", asked)}
      {list(all ?? (asked.length > 0 ? "Also on the table" : "On the table"), rest)}
    </>
  );
}

export function Side(props: {
  detail: RoomFilmResponse;
  /** The team is at it: nothing waits for him. */
  working: boolean;
  things: readonly Thing[];
  regions: readonly Region[];
  fresh: ReadonlySet<string>;
  /** A like reaches the team. */
  likes: boolean;
  only: Only;
  shut: boolean;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onShut(shut: boolean): void;
  onOnly(only: Only): void;
  onRegion(key: string): void;
  /** The way back to the films to choose from. */
  back?: (() => void) | undefined;
  above: ReactNode;
  children: ReactNode;
}) {
  const { detail, working, things, regions, fresh, only, shut, heading } = props;
  const { onShut, onOnly, onRegion } = props;
  const { table, work } = detail;
  const helpers = working ? atWork(work?.helpers) : [];
  const head = props.likes ? "Like what belongs in your film" : "What the team found";
  if (shut) {
    return (
      <div className="table-side" data-shut="">
        <h1 ref={heading} tabIndex={-1} className="sr-only">
          {head}
        </h1>
        <Button
          variant="quiet"
          className="side-key"
          aria-label="Show the list"
          onClick={() => onShut(false)}
        >
          <Icon name="right" />
        </Button>
        {helpers.length > 0 && (
          <p className="side-busy">
            <span className="side-dot" />
            {helpers.length}
            <span className="sr-only"> of the team at work</span>
          </p>
        )}
      </div>
    );
  }
  const some = (mark: "like" | "no") => things.filter((one) => one.mark === mark && !one.gone);
  const likes = some("like").length;
  const noes = some("no").length;
  const found = things.some(({ kind }) => kind !== "yours");
  const said = (mark: "like" | "no", name: string, n: number) =>
    n > 0 && (
      <li data-mark={mark}>
        <Line
          name={name}
          icon={mark === "like" ? "heart" : "no"}
          pressed={only === mark}
          chosen={only === mark}
          onOpen={() => onOnly(only === mark ? undefined : mark)}
        >
          <span>{n}</span>
        </Line>
      </li>
    );
  return (
    <div className="table-side pane">
      {props.above}
      <div className="side-head">
        <h1 ref={heading} tabIndex={-1}>
          {head}
        </h1>
        <Button
          variant="quiet"
          className="side-key"
          aria-label="Close the list"
          onClick={() => onShut(true)}
        >
          <Icon name="left" />
        </Button>
      </div>
      {props.likes && (
        <p className="side-how">
          Press the heart or the cross on any card. The team follows what you like.
        </p>
      )}
      {table?.look && (
        <p className="side-look" dir="auto">
          We look for: {table.look}
        </p>
      )}
      {props.back && (
        <Button variant="light" className="side-back" onClick={props.back}>
          Choose the film
        </Button>
      )}
      {working && work?.away && (
        <p className="side-soon">Nobody works on it now. Go on in the chat.</p>
      )}
      {working && !found && !work?.away && (
        <p className="side-soon">The first finds take a few minutes. They stay on this table.</p>
      )}
      <Asks regions={regions} fresh={fresh} onRegion={onRegion} />
      {likes + noes > 0 && (
        <section>
          <h2 className="side-name">You so far</h2>
          <ul className="side-lines">
            {said("like", "You like", likes)}
            {said("no", "You said no", noes)}
          </ul>
        </section>
      )}
      {props.children}
    </div>
  );
}
