/** The app's few pictures, drawn in the colour of the words beside them and never read out. */
const PATHS = {
  films: "M2.75 2.75h4v4h-4zM9.25 2.75h4v4h-4zM2.75 9.25h4v4h-4zM9.25 9.25h4v4h-4z",
  alert: "M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5ZM8 4.75v4M8 11v.25",
  play: "M5 3.25v9.5L13 8Z",
  pause: "M5.5 3.5v9M10.5 3.5v9",
  back: "M10.5 4 6 8l4.5 4M4 4v8",
  forward: "M5.5 4 10 8l-4.5 4M12 4v8",
  sceneBack: "M8 4 4 8l4 4M12.5 4l-4 4 4 4M2 4v8",
  sceneNext: "M8 4l4 4-4 4M3.5 4l4 4-4 4M14 4v8",
  full: "M6 2.5H2.5V6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10",
  small: "M2.5 6H6V2.5M13.5 6H10V2.5M10 13.5V10h3.5M6 13.5V10H2.5",
  sound: "M2.5 6h2.5L8.5 3v10L5 10H2.5ZM11 5.75a3.2 3.2 0 0 1 0 4.5M13 4a5.7 5.7 0 0 1 0 8",
  muted: "M2.5 6h2.5L8.5 3v10L5 10H2.5ZM11 6l3.5 4M14.5 6 11 10",
  down: "M4 6l4 4 4-4",
  up: "M4 10l4-4 4 4",
  bin: "M3 4.5h10M6.25 4.25V3h3.5v1.25M4.25 4.75 5 13h6l.75-8.25M6.75 7.25v3.25M9.25 7.25v3.25",
  place: "M3 5.5V3h2.5M10.5 3H13v2.5M13 10.5V13h-2.5M5.5 13H3v-2.5M8 7v2M7 8h2",
  earlier: "M13 8H3M6.5 4.5 3 8l3.5 3.5",
  mix: "M2 4.5h3l6 7h3M2 11.5h3l1.7-2M9.3 6.5 11 4.5h3",
  later: "M3 8h10M9.5 4.5 13 8l-3.5 3.5",
  right: "M6 4l4 4-4 4",
  left: "M10 4 6 8l4 4",
  length: "M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5M8 5v3.25l2.25 1.25",
  wide: "M1.75 4.5h12.5v7H1.75z",
  tall: "M5 1.75h6v12.5H5z",
  comment: "M2.5 3h11v7.5h-6L4.5 13v-2.5h-2z",
  whole: "M2 3.5h12v9H2zM5 6.5h6M5 9.5h6",
  square: "M3 3h10v10H3z",
  upright: "M3.5 2h9v12h-9z",
  voice:
    "M8 2a2 2 0 0 1 2 2v3.5a2 2 0 0 1-4 0V4a2 2 0 0 1 2-2M3.75 7.5a4.25 4.25 0 0 0 8.5 0M8 11.75V14",
  waves: "M2 6.5v3M5 4.5v7M8 2.5v11M11 5v6M14 6.75v2.5",
  language:
    "M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5M2.25 8h11.5M8 2.25c3.5 3.5 3.5 8 0 11.5M8 2.25c-3.5 3.5-3.5 8 0 11.5",
  row: "M2 5h5.5M11 5h3M2 11h3M8.5 11H14M7.5 5a1.75 1.75 0 1 0 3.5 0 1.75 1.75 0 1 0-3.5 0M5 11a1.75 1.75 0 1 0 3.5 0A1.75 1.75 0 1 0 5 11",
  heart:
    "M8 13.5C3.5 10.2 2 8 2 5.8a3.1 3.1 0 0 1 6-1.1 3.1 3.1 0 0 1 6 1.1C14 8 12.5 10.2 8 13.5Z",
  star: "M8 2l1.7 4.1 4.3.3-3.3 2.8 1.1 4.3L8 11.2l-3.8 2.3 1.1-4.3L2 6.4l4.3-.3Z",
  film: "M2 3.5h12v9H2zM5 3.5v9M11 3.5v9",
  flask: "M6 2.5h4M6.75 2.5v4L3 13h10L9.25 6.5v-4",
  versions: "M2 4.5h6v8.5H2zM5 4.5V2.5h6v8.5H8M11 5h3v8.5H9.5",
  pair: "M2 3.5h12v9H2zM8 1.75v12.5M10 6l2 2-2 2",
  moment: "M8 2.25v11.5M4.75 2.25h6.5",
  pulse: "M1.75 8h2L5.5 4l2.5 8.5L10.5 2.5 12 8h2.25",
  picture: "M2 3h12v10H2zM2 11l3.5-3.5L8 10l2.5-2.5L14 11",
  song: "M6 12V3.5l6.5-1V11M6 12a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 0 1 6 12ZM12.5 11a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 0 1 3.4 0Z",
  info: "M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5M8 7.25V11M8 4.9V5",
  letter: "M3 13 8 3l5 10M4.75 9.5h6.5",
  no: "M4 4l8 8M12 4l-8 8",
  warn: "M8 2.5 14 13H2ZM8 6.5v3M8 11.2v.1",
  minus: "M3.5 8h9",
  plus: "M3.5 8h9M8 3.5v9",
  pencil: "M3 13l.75-3L10.5 3.25l2.25 2.25L6 12.25Z",
  large: "M9.5 3H13v3.5M6.5 13H3V9.5M13 3 9 7M3 13l4-4",
  done: "M3.5 8.5 6.5 11.5 12.5 5",
  out: "M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.25 3.75 7.5 8.5",
  tools: "M2 5.75h12V13H2zM5.5 5.5V3.25h5V5.5M2 9h4.5M9.5 9H14M6.5 7.9h3v2.2h-3z",
  folder: "M1.75 12.75v-9.5h4.5l1.5 2h6.5v7.5Z",
  copy: "M5.5 5.5V2.75h7.75v7.75H10.5M2.75 5.5h7.75v7.75H2.75Z",
  update: "M8 13.5V3M3.5 7.5 8 3l4.5 4.5",
  reload: "M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3",
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
