/** The parts that all six steps are built of. How they look is in `parts.css`. */
import type { ComponentProps, ReactNode } from "react";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

type Sign = ComponentProps<typeof Icon>["name"];

/**
 * A picture, a name under it and one line. `picture` is an address, or what is shown in its place
 * (a video, a specimen). With `onOpen` the whole card is pressed; `children` lie on the picture (a
 * `Tag`, a large `Play`) and `foot` under the words (`LikeNo`, a button), and both take their own
 * press.
 */
export function Card(props: {
  name: string;
  picture?: ReactNode;
  line?: ReactNode;
  foot?: ReactNode;
  /** He chose it. */
  chosen?: boolean;
  /** He said no to it. */
  refused?: boolean;
  onOpen?: () => void;
  id?: string;
  className?: string;
  children?: ReactNode;
}) {
  const { name, picture, line, foot, chosen, refused, onOpen, id, className, children } = props;
  return (
    <article
      id={id}
      className={className ? `card ${className}` : "card"}
      data-chosen={chosen ? "" : undefined}
      data-refused={refused ? "" : undefined}
    >
      {(picture !== undefined || children) && (
        <div className="card-picture">
          {typeof picture === "string" ? (
            <img src={picture} crossOrigin="anonymous" alt="" />
          ) : (
            picture
          )}
          {children}
        </div>
      )}
      <div className="card-words">
        <h3 dir="auto">
          {onOpen ? (
            <button type="button" className="bare card-open" onClick={onOpen}>
              {name}
            </button>
          ) : (
            name
          )}
          {chosen && <span className="sr-only">, chosen</span>}
          {refused && <span className="sr-only">, refused</span>}
        </h3>
        {line && <p dir="auto">{line}</p>}
      </div>
      {foot && <div className="card-foot">{foot}</div>}
    </article>
  );
}

/**
 * One line of a list: a sign or a small picture, a name, and at its end (`children`) what is so. With
 * `onOpen` the whole line is pressed; buttons at its end take their own press.
 */
export function Line(props: {
  name: ReactNode;
  icon?: Sign;
  picture?: string;
  /** What it is, said quietly before the name: "Song", "Length". */
  kind?: string;
  chosen?: boolean;
  /** For a line that is pressed and stays so. */
  pressed?: boolean;
  onOpen?: () => void;
  children?: ReactNode;
}) {
  const { name, icon, picture, kind, chosen, pressed, onOpen, children } = props;
  return (
    <div className="line" data-chosen={chosen ? "" : undefined}>
      {icon && <Icon name={icon} />}
      {picture && <img src={picture} crossOrigin="anonymous" alt="" />}
      {kind && <span className="line-kind">{kind}</span>}
      {onOpen ? (
        <button
          type="button"
          className="bare line-open line-name"
          dir="auto"
          aria-pressed={pressed}
          onClick={onOpen}
        >
          {name}
        </button>
      ) : (
        <span className="line-name" dir="auto">
          {name}
        </span>
      )}
      {children && <span className="line-end">{children}</span>}
    </div>
  );
}

/** The one way to play. `large` lies over the middle of a picture. */
export function Play({
  name,
  playing = false,
  large = false,
  className,
  ...rest
}: Omit<ComponentProps<"button">, "name"> & {
  /** What it plays, for who hears the page: "the film", "Warm tape". */
  name: string;
  playing?: boolean;
  large?: boolean;
}) {
  return (
    <Button
      variant="light"
      className={className ? `round ${className}` : "round"}
      data-large={large ? "" : undefined}
      aria-label={`${playing ? "Stop" : "Play"} ${name}`}
      {...rest}
    >
      <Icon name={playing ? "pause" : "play"} />
    </Button>
  );
}

/** A few words on a picture: yellow is his, blue the team's, light a plain mark. */
export function Tag(props: {
  tone?: "owner" | "agent" | "light";
  icon?: Sign;
  children: ReactNode;
}) {
  return (
    <span className="tag" data-tone={props.tone}>
      {props.icon && <Icon name={props.icon} />}
      {props.children}
    </span>
  );
}

/**
 * The one way to take one of several: a button, and in its place the yellow tag once it is taken. It
 * stays the same button, so that the keyboard stays where it was. Without `onChoose` it only says so.
 */
export function Choose(props: {
  /** What is taken: "Kemet". */
  name: string;
  chosen: boolean;
  id?: string;
  /** On the button, and on the tag. */
  word?: string;
  says?: string;
  keys?: string;
  onChoose?: (() => void) | undefined;
}) {
  const { name, chosen, id, word = "Choose", says = "Your pick", keys, onChoose } = props;
  const tag = (
    <Tag tone="owner" icon="done">
      {says}
    </Tag>
  );
  if (!onChoose) return chosen ? tag : null;
  return (
    <button
      type="button"
      id={id}
      className={chosen ? "bare choose" : "choose"}
      aria-pressed={chosen}
      aria-label={chosen ? `${name}, ${says.toLowerCase()}` : `${word}: ${name}`}
      aria-keyshortcuts={keys}
      // The keyboard stays the player's, so that Space plays what he took.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onChoose}
    >
      {chosen ? tag : word}
    </button>
  );
}

/** Like or no, on the thing itself. Pressed again, it says neither. */
export function LikeNo(props: {
  /** What it is said of. */
  name: string;
  says: "like" | "no" | undefined;
  onSay(says: "like" | "no" | undefined): void;
}) {
  const { name, says, onSay } = props;
  return (
    <span className="like-no">
      {(["like", "no"] as const).map((one) => (
        <button
          key={one}
          type="button"
          className="bare like-no-key"
          data-says={one}
          aria-pressed={says === one}
          aria-label={one === "like" ? `Like ${name}` : `Say no to ${name}`}
          onClick={() => onSay(says === one ? undefined : one)}
        >
          <Icon name={one === "like" ? "heart" : "no"} />
        </button>
      ))}
    </span>
  );
}
