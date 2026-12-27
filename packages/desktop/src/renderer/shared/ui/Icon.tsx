/** The app's few pictures, drawn in the colour of the words beside them and never read out. */
const PATHS = {
  films: "M2.75 2.75h4v4h-4zM9.25 2.75h4v4h-4zM2.75 9.25h4v4h-4zM9.25 9.25h4v4h-4z",
  alert: "M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5ZM8 4.75v4M8 11v.25",
  play: "M5 3.25v9.5L13 8Z",
  pause: "M5.5 3.5v9M10.5 3.5v9",
  back: "M10.5 4 6 8l4.5 4M4 4v8",
  forward: "M5.5 4 10 8l-4.5 4M12 4v8",
  sound: "M2.5 6h2.5L8.5 3v10L5 10H2.5ZM11 5.75a3.2 3.2 0 0 1 0 4.5M13 4a5.7 5.7 0 0 1 0 8",
  muted: "M2.5 6h2.5L8.5 3v10L5 10H2.5ZM11 6l3.5 4M14.5 6 11 10",
  down: "M4 6l4 4 4-4",
  up: "M4 10l4-4 4 4",
  bin: "M3 4.5h10M6.25 4.25V3h3.5v1.25M4.25 4.75 5 13h6l.75-8.25M6.75 7.25v3.25M9.25 7.25v3.25",
  place: "M3 5.5V3h2.5M10.5 3H13v2.5M13 10.5V13h-2.5M5.5 13H3v-2.5M8 7v2M7 8h2",
  right: "M6 4l4 4-4 4",
  left: "M10 4 6 8l4 4",
  pencil: "M3 13l.75-3L10.5 3.25l2.25 2.25L6 12.25Z",
  large: "M9.5 3H13v3.5M6.5 13H3V9.5M13 3 9 7M3 13l4-4",
  done: "M3.5 8.5 6.5 11.5 12.5 5",
  out: "M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.25 3.75 7.5 8.5",
  reload: "M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3",
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
