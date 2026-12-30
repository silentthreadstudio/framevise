/**
 * The outro, on the last picture of any film and at any size: one movement of a hand. It presses,
 * pulls a box open on the picture, and brings it back over the name into its place, where it is the
 * mark. All of it is a function of the second, 0 being the last picture of the film.
 */
import type { Edges, Kit } from "./kit.ts";
import type { Pen, Picture } from "./pen.ts";

/** How long it is, in seconds. */
export const OUTRO_SECONDS = 2.5;

export type Outro = ReturnType<typeof outro>;

export function outro(kit: Kit, w: number, h: number, seconds: number) {
  const { colours, clamp, mix, during } = kit;
  /** When the hand pulls, when the box is in its place, and when it leaves. */
  const PULL = 0.07;
  const LAND = 1.16;
  const LEAVE = 2.14;

  const upright = w / h < 0.7;
  const wide = w / h > 1.4;
  /** 1/1080 of the short side. */
  const unit = Math.min(w, h) / 1080;
  /** Where all of it ends: the f of the name is `f` high, and the mark as high as it. */
  const f = (wide ? 134 : 100) * unit;
  const s = f / 44;
  const lead = f * 0.88;
  const left = (w - 56 * s - f * 0.4 - kit.nameWidth(f)) / 2;
  const top = (h - f - lead) / 2 - (upright ? 40 : 6) * unit;
  const home: Edges = {
    ...{ left: left + 4 * s, top: top + 4 * s, right: left + 47 * s, bottom: top + 40 * s },
  };
  const name = { x: left + 56 * s + f * 0.4, base: top + f, w: kit.nameWidth(f) };
  const line = name.base + lead;

  /** How a hand pulls: at once, and on its way slower. */
  const pulled = (power: number) => (x: number) => 1 - (1 - x) ** power * (1 + 1.2 * x);
  const through = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);
  const tall = h / w > 1.3;
  const start = { x: w * (wide ? 0.15 : 0.13), y: h * (tall ? 0.27 : 0.17) };
  const far = {
    x: Math.min(w * 0.93, name.x + name.w + 44 * unit),
    y: h * (tall ? 0.735 : 0.86),
  };
  /** The box at a second. Each edge has its own time, so the dot never comes to a halt. */
  const edgesAt = (t: number): Edges => {
    const under = line + 46 * unit;
    let right = mix(start.x, far.x, during(t, PULL, 0.66, pulled(2.6)));
    right = mix(right, home.right, during(t, 0.55, LAND, through));
    let bottom = mix(start.y, far.y, during(t, PULL, 0.54, pulled(2.3)));
    bottom = mix(bottom, under, during(t, 0.4, 0.86));
    bottom = mix(bottom, home.bottom, during(t, 0.8, LAND));
    const edges = {
      ...{ right, bottom },
      top: mix(start.y, home.top, during(t, 0.34, 0.92)),
      left: mix(start.x, home.left, during(t, 0.42, 1)),
    };
    if (t <= LEAVE) return edges;
    const k = (t - LEAVE) / (seconds - 0.06 - LEAVE);
    return {
      right: mix(edges.right, w + 120 * unit, clamp(k * 1.12) ** 2.7),
      bottom: mix(edges.bottom, under, during(k, 0, 0.42)),
      top: mix(edges.top, home.top - 14 * unit, during(k, 0, 0.42)),
      left: mix(edges.left, w + 90 * unit, clamp((k - 0.16) / 0.84) ** 3.2),
    };
  };

  /** The second at which the right edge, on its way back, has laid down each letter. */
  const laid = kit.letterStarts.map((from) => {
    for (let ms = 600; ms < 1300; ms++) {
      if (edgesAt(ms / 1000).right < name.x + from * f) return ms / 1000;
    }
    return seconds;
  });

  /** The picture so that it fills a place and nothing is stretched. */
  const cover = (pen: Pen, picture: Picture) => {
    const k = Math.max(w / picture.width, h / picture.height);
    const [pw, ph] = [picture.width * k, picture.height * k];
    pen.drawImage(picture, (w - pw) / 2, (h - ph) / 2, pw, ph);
  };

  const inside = (pen: Pen, edges: Edges, radius: number, t: number, picture: Picture) => {
    const [bw, bh] = [edges.right - edges.left, edges.bottom - edges.top];
    const fill = () => pen.fillRect(edges.left, edges.top, bw, bh);
    const landing = during(t, 0.86, LAND);
    pen.save();
    pen.beginPath();
    pen.roundRect(edges.left, edges.top, bw, bh, radius);
    pen.clip();
    pen.fillStyle = colours.deck;
    fill();
    if (t < LAND) {
      // It stands still while the box is drawn, then goes with it.
      const goes = during(t, 0.42, 0.9);
      const small = Math.max(bw / w, bh / h) * mix(1, 1.02, goes);
      pen.save();
      pen.translate(
        mix(0, edges.left + (bw - w * small) / 2, goes),
        mix(0, edges.top + (bh - h * small) / 2, goes),
      );
      pen.scale(mix(1, small, goes), mix(1, small, goes));
      cover(pen, picture);
      pen.restore();
    }
    if (landing > 0) {
      // What was in it is a glow from the dot, which goes out.
      pen.globalAlpha = landing;
      pen.fillStyle = colours.deck;
      fill();
      const { right, bottom } = edges;
      const glow = pen.createRadialGradient(right, bottom, 0, right, bottom, 46 * s);
      glow.addColorStop(0, "rgba(236,106,72,.95)");
      glow.addColorStop(0.35, "rgba(226,92,58,.55)");
      glow.addColorStop(0.7, "rgba(170,66,40,.18)");
      glow.addColorStop(1, "rgba(120,50,30,0)");
      pen.globalAlpha = landing * (1 - clamp((t - LAND) / 0.7)) ** 2;
      pen.fillStyle = glow;
      fill();
    }
    pen.restore();
  };

  /** The name and its line, on the side of the edge that has laid them down. */
  const words = (pen: Pen, edge: number, t: number) => {
    pen.save();
    pen.beginPath();
    pen.rect(edge, 0, Math.max(0, w - edge), h);
    pen.clip();
    pen.fillStyle = colours.text;
    kit.name(pen, name.x, name.base, f, (letter) => {
      const since = Math.max(0, t - (laid[letter] as number));
      return -34 * unit * Math.exp(-since * 17) * Math.cos(since * 13);
    });
    kit.tagline(pen, name.x + unit, line, f);
    pen.restore();
  };

  return {
    laid,
    edgesAt,
    draw(pen: Pen, t: number, picture: Picture) {
      const edges = edgesAt(t);
      const { left, top, right, bottom } = edges;
      const [bw, bh] = [right - left, bottom - top];
      const dark = during(t, PULL, 0.5, (x) => 1 - (1 - x) ** 3);
      const shrinks = during(t, 0.6, 1.1);
      const thick = mix(13 * unit, 8 * s, shrinks);
      const radius = Math.min(
        mix(16 * unit, 4.5 * s, shrinks),
        Math.max(0.01, bw / 2),
        Math.max(0.01, bh / 2),
      );
      pen.globalAlpha = 1;
      if (dark < 1) cover(pen, picture);
      pen.globalAlpha = dark;
      pen.fillStyle = colours.deck;
      pen.fillRect(0, 0, w, h);
      pen.globalAlpha = 1;
      if (t > PULL && t < LAND + 0.7 && bw > 1 && bh > 1) inside(pen, edges, radius, t, picture);
      if (t > 0.58) words(pen, right + thick / 2, t);

      // The box opens at its corner as it lands, with a spring, and closes before it leaves.
      const landed = t - LAND + 0.02;
      const spring = (x: number) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
      const open =
        t > LEAVE ? 1 - during(t, LEAVE, LEAVE + 0.07) : during(landed, -0.03, 0.1, spring);
      const beat =
        landed > 0 && landed < 0.3
          ? 0.416 * Math.sin((landed / 0.3) * Math.PI) * (1 - landed / 0.3)
          : 0;
      const press = (x: number) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;
      const dot =
        mix(27 * unit, 9 * s, shrinks) * (1 + beat) * (t < 0.12 ? during(t, 0, 0.09, press) : 1);
      // A dark edge on both sides keeps line and dot visible on any picture.
      const edge = `rgba(12,11,11,${0.5 * (1 - during(t, 0.86, LAND))})`;
      if (t > PULL && bw > 0.5 && bh > 0.5) {
        const gap = Math.max(0, Math.min(13 * s * open, bw - radius, bh - radius));
        const outline = kit.boxLine(edges, radius, gap);
        pen.lineCap = "butt";
        pen.strokeStyle = edge;
        pen.lineWidth = thick + 7 * unit;
        pen.stroke(outline);
        pen.strokeStyle = colours.text;
        pen.lineWidth = thick;
        pen.stroke(outline);
      }
      pen.fillStyle = edge;
      kit.dot(pen, right, bottom, dot + (dot > 4 ? 3.5 * unit : 0));
      pen.fillStyle = colours.coral;
      kit.dot(pen, right, bottom, dot);
    },
  };
}
