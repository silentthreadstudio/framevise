/** The narrow side of the table: what is looked for, who is at work, and what lies there. */

import type { RoomFilmResponse } from "@framevise/spec";
import type { ReactNode } from "react";
import { Button, Icon } from "../../../shared/ui/index.ts";
import { atWork, countOf, GROUPS, type Group, inGroup, type Thing, teamName } from "./things.ts";

/** What he picked out to see alone. */
export type Only = "like" | "no" | undefined;

export function Side(props: {
  detail: RoomFilmResponse;
  /** The team is at it: nothing waits for him. */
  working: boolean;
  things: readonly Thing[];
  fresh: ReadonlySet<string>;
  only: Only;
  shut: boolean;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onShut(shut: boolean): void;
  onOnly(only: Only): void;
  onGroup(group: Group | "failed"): void;
  /** The way back to the films to choose from. */
  back?: (() => void) | undefined;
  above: ReactNode;
  children: ReactNode;
}) {
  const { detail, working, things, fresh, only, shut, heading, onShut, onOnly, onGroup } = props;
  const { table, work } = detail;
  const helpers = working ? atWork(work?.helpers) : [];
  const own = things.find(({ kind }) => kind === "yours");
  const look = table?.look ?? own?.title ?? "Your film";
  if (shut) {
    return (
      <div className="table-side" data-shut="">
        <h1 ref={heading} tabIndex={-1} className="sr-only" dir="auto">
          {look}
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
  const likes = things.filter((one) => one.mark === "like" && !one.gone);
  const noes = things.filter((one) => one.mark === "no" && !one.gone);
  const failed = things.filter((one) => one.failed && !one.gone && one.mark !== "leave");
  const lines = GROUPS.map(([group, name, sign]) => ({
    group,
    name,
    sign,
    some: inGroup(things, group),
  }));
  const any = lines.some(({ some }) => some.length > 0) || failed.length > 0 || noes.length > 0;
  return (
    <div className="table-side pane">
      {props.above}
      <div className="side-head">
        <div>
          {table?.look && <p className="side-name">We look for</p>}
          <h1 ref={heading} tabIndex={-1} dir="auto">
            {look}
          </h1>
        </div>
        <Button
          variant="quiet"
          className="side-key"
          aria-label="Close the list"
          onClick={() => onShut(true)}
        >
          <Icon name="left" />
        </Button>
      </div>
      {props.back && (
        <Button variant="light" className="side-back" onClick={props.back}>
          Choose the film
        </Button>
      )}
      {working && (
        <section aria-labelledby="at-work-now">
          <h2 id="at-work-now" className="side-name">
            At work now
          </h2>
          <ul className="side-work" role="status">
            {helpers.map(({ agent, task, since }) => (
              <li key={`${agent} ${since}`}>
                <b>{teamName(agent)}</b>
                <span dir="auto">{task}</span>
              </li>
            ))}
            {helpers.length === 0 &&
              (work?.director === "working" ? (
                <li>
                  <b>The Director</b>
                </li>
              ) : (
                <li data-nobody="">Nobody works on it now. Go on in the chat.</li>
              ))}
          </ul>
          {!any && helpers.length > 0 && (
            <p className="side-soon">
              The first finds take a few minutes. They stay on this table.
            </p>
          )}
        </section>
      )}
      {any && (
        <section aria-labelledby="on-the-table">
          <h2 id="on-the-table" className="side-name">
            On the table
          </h2>
          <ul className="side-groups">
            {likes.length > 0 && (
              <li>
                <button
                  type="button"
                  aria-pressed={only === "like"}
                  data-like=""
                  onClick={() => onOnly(only === "like" ? undefined : "like")}
                >
                  <Icon name="heart" />
                  <span>You like</span>
                  <i>{likes.length}</i>
                </button>
              </li>
            )}
            {lines.map(({ group, name, sign, some }) => {
              const news = some.filter(({ id }) => fresh.has(id)).length;
              return (
                some.length > 0 && (
                  <li key={group}>
                    <button type="button" onClick={() => onGroup(group)}>
                      <Icon name={sign} />
                      <span>{name}</span>
                      {news > 0 && <em>{news} new</em>}
                      <i>{countOf(some)}</i>
                    </button>
                  </li>
                )
              );
            })}
            {noes.length > 0 && (
              <li>
                <button
                  type="button"
                  aria-pressed={only === "no"}
                  onClick={() => onOnly(only === "no" ? undefined : "no")}
                >
                  <Icon name="no" />
                  <span>You said no</span>
                  <i>{noes.length}</i>
                </button>
              </li>
            )}
            {failed.length > 0 && (
              <li>
                <button type="button" onClick={() => onGroup("failed")}>
                  <Icon name="warn" />
                  <span>Did not open</span>
                  <i>{failed.length}</i>
                </button>
              </li>
            )}
          </ul>
        </section>
      )}
      {props.children}
    </div>
  );
}
