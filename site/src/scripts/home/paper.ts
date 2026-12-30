/**
 * The world of cut paper: the sun scene of One circle, drawn again as sheets that stand one behind
 * another, so that the camera can go through them. WebGL holds the sheets, GSAP moves the camera.
 */
import {
  chance,
  clamp,
  edge,
  type Pen,
  type Picture,
  type Point,
  path,
  sheetOf,
  sow,
} from "./draw.ts";
import { S, screen } from "./state.ts";

type Matrix = Float32Array;
/** left, top, width, height, in the film's own size, 1080 x 1350. */
type Box = [number, number, number, number];
interface Sheet {
  name: string;
  z: number;
  box: Box;
  texture?: WebGLTexture;
  ring?: boolean;
  /** Not drawn from a texture: the circle and the birds. */
  alive?: "sun" | "birds";
}

const FROM = -760;
const TO = 1840;
const SUN_Z = -40;

// The ridges, read off one frame of the film.
const RIDGES: Record<string, Point[]> = {
  h1: [
    [0, 745],
    [60, 690],
    [125, 660],
    [170, 672],
    [250, 725],
    [300, 760],
    [375, 742],
    [450, 710],
    [540, 688],
    [600, 650],
    [655, 610],
    [700, 625],
    [770, 680],
    [835, 715],
    [900, 700],
    [970, 675],
    [1080, 668],
  ],
  h2: [
    [0, 768],
    [60, 795],
    [115, 803],
    [170, 780],
    [245, 722],
    [305, 708],
    [370, 740],
    [440, 800],
    [495, 840],
    [545, 852],
    [610, 842],
    [690, 815],
    [760, 790],
    [840, 758],
    [900, 725],
    [955, 720],
    [1000, 735],
    [1080, 752],
  ],
  h3: [
    [0, 928],
    [80, 897],
    [180, 858],
    [245, 852],
    [310, 872],
    [390, 915],
    [445, 936],
    [510, 928],
    [580, 900],
    [650, 870],
    [690, 865],
    [760, 885],
    [820, 928],
    [880, 940],
    [940, 930],
    [1000, 900],
    [1080, 872],
  ],
  ochre: [
    [0, 970],
    [60, 978],
    [140, 998],
    [220, 1002],
    [300, 990],
    [380, 968],
    [450, 972],
    [530, 1000],
    [610, 1045],
    [690, 1052],
    [760, 1028],
    [840, 1000],
    [900, 1005],
    [980, 1025],
    [1080, 1040],
  ],
  cream: [
    [0, 1128],
    [90, 1135],
    [170, 1095],
    [250, 1062],
    [300, 1058],
    [370, 1072],
    [440, 1115],
    [520, 1148],
    [600, 1150],
    [690, 1128],
    [770, 1103],
    [830, 1108],
    [900, 1135],
    [975, 1160],
    [1080, 1150],
  ],
  front: [
    [0, 1190],
    [60, 1192],
    [140, 1215],
    [230, 1235],
    [330, 1232],
    [420, 1212],
    [500, 1190],
    [550, 1187],
    [620, 1205],
    [700, 1245],
    [780, 1263],
    [860, 1255],
    [940, 1225],
    [1010, 1213],
    [1080, 1218],
  ],
};

/** A torn edge through the points, carried on beyond the frame on both sides. */
function torn(points: Point[]): Point[] {
  const first = points[0] ?? [0, 0];
  const last = points[points.length - 1] ?? [0, 0];
  const all: Point[] = [];
  for (let x = FROM; x < first[0]; x += 130) {
    all.push([x, first[1] + Math.sin(x * 0.0091 + first[1]) * 48]);
  }
  all.push(...points);
  for (let x = last[0] + 130; x < TO + 130; x += 130) {
    all.push([x, last[1] + Math.sin(x * 0.0087 + first[1]) * 50]);
  }
  const at = (i: number) => all[clamp(i, 0, all.length - 1)] as Point;
  const out: Point[] = [];
  for (let i = 0; i < all.length - 1; i += 1) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let s = 0; s < 14; s += 1) {
      const t = s / 14;
      const f = (j: 0 | 1) =>
        0.5 *
        (2 * b[j] +
          (c[j] - a[j]) * t +
          (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t +
          (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t);
      out.push([f(0), f(1) + (chance() - 0.5) * 2.6]);
    }
  }
  return out;
}

const multiply = (a: Matrix, b: Matrix): Matrix => {
  const out = new Float32Array(16);
  for (let i = 0; i < 4; i += 1) {
    for (let j = 0; j < 4; j += 1) {
      let s = 0;
      for (let k = 0; k < 4; k += 1) s += (a[k * 4 + j] ?? 0) * (b[i * 4 + k] ?? 0);
      out[i * 4 + j] = s;
    }
  }
  return out;
};
const moved = (x: number, y: number, z: number): Matrix =>
  new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
const turnedY = (a: number): Matrix =>
  new Float32Array([
    Math.cos(a),
    0,
    -Math.sin(a),
    0,
    0,
    1,
    0,
    0,
    Math.sin(a),
    0,
    Math.cos(a),
    0,
    0,
    0,
    0,
    1,
  ]);
const turnedX = (a: number): Matrix =>
  new Float32Array([
    1,
    0,
    0,
    0,
    0,
    Math.cos(a),
    Math.sin(a),
    0,
    0,
    -Math.sin(a),
    Math.cos(a),
    0,
    0,
    0,
    0,
    1,
  ]);

const LENS = Math.tan((15 * Math.PI) / 180);
const EVERYWHERE = [-1e5, -1e5, 1e5, 1e5] as const;

const VERTEX = `#version 300 es
precision highp float;
in vec3 p;in vec2 uv;in vec2 loc;uniform mat4 m;uniform vec2 shift;out vec2 v;out vec2 l;
void main(){v=uv;l=loc;gl_Position=m*vec4(p,1.);gl_Position.xy+=shift*gl_Position.w;}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 v;in vec2 l;uniform sampler2D a;uniform float alpha,bias,plain;uniform vec4 clip,tint;out vec4 o;
void main(){if(l.x<clip.x||l.y<clip.y||l.x>clip.z||l.y>clip.w)discard;
vec4 t=texture(a,v,bias);
if(plain>.5)t=vec4(tint.rgb*t.a,t.a);else t.rgb=mix(t.rgb,tint.rgb*t.a,tint.a);
o=t*alpha;}`;

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);

interface Look {
  alpha?: number;
  bias?: number;
  clip?: readonly number[];
  tint?: readonly number[];
  plain?: boolean;
}

/** Undefined where the browser has no WebGL. */
export function paperWorld(canvas: HTMLCanvasElement, words: () => ImageBitmap | undefined) {
  const context = canvas.getContext("webgl2", {
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  if (!context) return undefined;
  const gl = context;

  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return undefined;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  for (const [i, name] of ["p", "uv", "loc"].entries()) gl.bindAttribLocation(program, i, name);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined;
  const at = (name: string) => gl.getUniformLocation(program, name);
  const U = {
    ...{ m: at("m"), shift: at("shift"), alpha: at("alpha"), bias: at("bias") },
    ...{ plain: at("plain"), clip: at("clip"), tint: at("tint") },
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const [i, size, from] of [
    [0, 3, 0],
    [1, 2, 12],
    [2, 2, 20],
  ] as const) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, 28, from);
  }
  // One room for all corners, used again for each thing that is drawn.
  const room = new Float32Array(7 * 800);
  gl.bufferData(gl.ARRAY_BUFFER, room.byteLength, gl.STREAM_DRAW);
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  let count = 0;
  const corner = (x: number, y: number, z: number, u = 0.5, v = 0.5) => {
    room.set([x - 540, 675 - y, z, u, v, x, y], count * 7);
    count += 1;
  };
  const send = (mode: number) => {
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, room, 0, count * 7);
    gl.drawArrays(mode, 0, count);
    count = 0;
  };
  const dress = (texture: WebGLTexture, look: Look) => {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1f(U.alpha, look.alpha ?? 1);
    gl.uniform1f(U.bias, look.bias ?? 0);
    gl.uniform1f(U.plain, look.plain ? 1 : 0);
    gl.uniform4fv(U.clip, look.clip ?? EVERYWHERE);
    gl.uniform4fv(U.tint, look.tint ?? [0, 0, 0, 0]);
  };
  const quad = (texture: WebGLTexture, [x, y, w, h]: Box, z: number, look: Look) => {
    dress(texture, look);
    corner(x, y, z, 0, 0);
    corner(x + w, y, z, 1, 0);
    corner(x, y + h, z, 0, 1);
    corner(x + w, y + h, z, 1, 1);
    send(gl.TRIANGLE_STRIP);
  };

  function textureOf(source: TexImageSource, far = true): WebGLTexture {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (far) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      far ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
    );
    return texture;
  }
  const [dot, dotPen] = sheetOf(4, 4);
  dotPen.fillStyle = "#fff";
  dotPen.fillRect(0, 0, 4, 4);
  const white = textureOf(dot);
  const film = textureOf(dot, false);

  /* ---------- the sheets ---------- */
  const [grain, grainPen] = sheetOf(256, 256);
  {
    const dust = grainPen.createImageData(256, 256);
    for (let i = 0; i < dust.data.length; i += 4) {
      const v = chance() < 0.5 ? 0 : 255;
      dust.data.set([v, v, v, chance() * 46], i);
    }
    grainPen.putImageData(dust, 0, 0);
    for (let i = 0; i < 500; i += 1) {
      grainPen.strokeStyle = chance() < 0.5 ? "rgba(255,255,255,.13)" : "rgba(0,0,0,.13)";
      const [x, y, a] = [chance() * 256, chance() * 256, chance() * 6.3];
      path(grainPen, [
        [x, y],
        [x + Math.cos(a) * 7, y + Math.sin(a) * 7],
      ]);
      grainPen.stroke();
    }
  }
  const ridge = Object.fromEntries(Object.entries(RIDGES).map(([k, points]) => [k, torn(points)]));

  /** One sheet of coloured paper: it throws a shadow on the one behind, and has a grain. */
  function paper(g: Pen, outline: (g: Pen) => void, colour: string, grainy = 0.55) {
    g.save();
    Object.assign(g, {
      ...{
        shadowColor: "rgba(6,14,24,.55)",
        shadowBlur: 44,
        shadowOffsetX: -18,
        shadowOffsetY: -8,
      },
      fillStyle: colour,
    });
    outline(g);
    g.fill();
    g.restore();
    g.save();
    outline(g);
    g.clip();
    g.globalAlpha = grainy;
    g.fillStyle = g.createPattern(grain, "repeat") ?? colour;
    g.fillRect(-4000, -4000, 9000, 9000);
    g.restore();
  }
  function tree(g: Pen, x: number, base: number, h: number, colour: string) {
    const outline = (g: Pen) => {
      const half: Point[] = [];
      for (let i = 1; i <= 4; i += 1) {
        const y = base - h + i * h * 0.2;
        const w = h * 0.3 * (0.34 + i * 0.17);
        half.push([w, y], [w * 0.45, y - h * 0.035]);
      }
      half.push([4, base - h * 0.2], [4, base]);
      const left = half.map(([dx, y]): Point => [x - dx, y]).reverse();
      path(g, [[x, base - h], ...half.map(([dx, y]): Point => [x + dx, y]), ...left], true);
    };
    paper(g, outline, colour, 0.2);
  }

  const sheets: Sheet[] = [];
  const waiting: (() => void)[] = [];
  /** Phones hold smaller sheets: nobody sees the difference there, and the memory is small. */
  const fine = Math.min(innerWidth, innerHeight) < 600 ? 0.6 : 1;
  function sheet(
    name: string,
    z: number,
    box: Box,
    size: number,
    paint: (g: Pen) => void,
    ring = false,
  ) {
    const one: Sheet = { name, z, box, ring };
    sheets.push(one);
    waiting.push(() => {
      const k = size * fine;
      const [canvas, g] = sheetOf(box[2] * k, box[3] * k);
      g.scale(k, k);
      g.translate(-box[0], -box[1]);
      sow(11 + name.length * 97);
      paint(g);
      one.texture = textureOf(canvas);
      canvas.width = 0;
    });
  }
  type Tree = [number, number, number, string];
  function hill(
    name: string,
    z: number,
    colour: string,
    top: number,
    trees: Tree[],
    more?: (g: Pen) => void,
  ) {
    const edgeOf = ridge[name] ?? [];
    sheet(name, z, [FROM, top - 200, TO - FROM, 2000 - top], 1, (g) => {
      paper(
        g,
        (g) => path(g, [...edgeOf, [TO + 200, 1900], [FROM - 200, 1900]], true),
        colour,
        0.6,
      );
      path(g, edgeOf);
      g.strokeStyle = "rgba(236,222,190,.62)";
      g.lineWidth = 7;
      g.stroke();
      for (const [x, base, h, c] of trees) tree(g, x, base, h, c);
      more?.(g);
    });
  }

  sheet("sky", -900, [-1700, -900, 4480, 2900], 0.5, (g) => {
    g.fillStyle = "#163346";
    g.fillRect(-1700, -900, 4480, 2900);
    g.globalAlpha = 0.4;
    g.fillStyle = g.createPattern(grain, "repeat") ?? "#163346";
    g.fillRect(-1700, -900, 4480, 2900);
    g.globalAlpha = 1;
    g.fillStyle = "#e8e0c8";
    for (let i = 0; i < 300; i += 1) {
      const [x, y] = [-1700 + chance() * 4480, -500 + chance() * 1100];
      if (Math.hypot(x - 540, y - 465) > 800) {
        g.beginPath();
        g.arc(x, y, 1.5 + chance() * 2.8, 0, 7);
        g.fill();
      }
    }
  });
  const RINGS: [number, string][] = [
    [760, "#1f4556"],
    [625, "#2f5a66"],
    [500, "#4a747a"],
    [389, "#728f8b"],
    [294, "#aaa590"],
    [230, "#eab791"],
  ];
  RINGS.forEach(([r, colour], i) => {
    const box: Box = [540 - r - 70, 465 - r - 70, 2 * r + 140, 2 * r + 140];
    sheet(
      `ring${i}`,
      -760 + i * 120,
      box,
      r > 500 ? 0.7 : 1,
      (g) => {
        const points: Point[] = [];
        for (let k = 0; k < 56; k += 1) {
          const a = (k / 56) * 6.2832;
          const q = r + (chance() - 0.5) * r * 0.022;
          points.push([540 + Math.cos(a) * q, 465 + Math.sin(a) * q]);
        }
        paper(g, (g) => path(g, points, true), colour);
      },
      true,
    );
  });
  sheets.push({ name: "sun", z: SUN_Z, box: [0, 0, 2, 2], alive: "sun" });
  sheets.push({ name: "birds", z: 20, box: [0, 0, 2, 2], alive: "birds" });
  hill("h1", 80, "#76988f", 610, []);
  const far = "#2c5862";
  hill(
    "h2",
    190,
    "#598585",
    705,
    [
      [48, 798, 78, far],
      [77, 808, 103, far],
      [107, 812, 70, far],
      [849, 765, 80, far],
      [881, 747, 118, far],
      [915, 732, 92, far],
      [950, 735, 58, far],
    ],
    (g) => {
      const walls = (g: Pen) => {
        g.beginPath();
        g.rect(727, 835, 70, 60);
      };
      paper(g, walls, "#e6dcc2");
      paper(
        g,
        (g) =>
          path(
            g,
            [
              [716, 838],
              [763, 795],
              [808, 838],
            ],
            true,
          ),
        "#1c3448",
      );
      g.fillStyle = "#f5c45a";
      g.fillRect(754, 852, 17, 21);
    },
  );
  const mid = "#163446";
  hill("h3", 310, "#386270", 852, [
    [202, 1027, 128, mid],
    [244, 1022, 175, mid],
    [291, 1007, 113, mid],
    [853, 1015, 104, mid],
  ]);
  hill("ochre", 440, "#c59448", 968, []);
  hill("cream", 560, "#dbd1bc", 1058, []);
  hill("front", 690, "#173a50", 1187, []);
  sheet("trees", 760, [FROM, 900, TO - FROM, 450], 1, (g) => {
    const near: [number, number, number][] = [
      [128, 1232, 200],
      [192, 1250, 138],
      [1025, 1226, 158],
      [1078, 1228, 213],
      [-190, 1250, 190],
      [-250, 1262, 130],
      [1330, 1240, 150],
      [-520, 1215, 120],
      [1600, 1225, 180],
    ];
    for (const [x, base, h] of near) tree(g, x, base, h, "#0d2a3d");
  });
  // The film's own words, cut out of its picture: what is not nearly white is taken away.
  const written: Sheet = { name: "words", z: 840, box: [320, 55, 440, 190] };
  sheets.push(written);
  waiting.push(() => {
    const picture = words();
    if (!picture) return;
    const [canvas, g] = sheetOf(440, 190);
    g.drawImage(picture, 0, 0, 440, 190);
    const image = g.getImageData(0, 0, 440, 190);
    const p = image.data;
    for (let i = 0; i < p.length; i += 4) {
      const [r = 0, green = 0, b = 0] = [p[i], p[i + 1], p[i + 2]];
      const light = (r + green + b) / 3;
      p[i + 3] = r > 205 && green > 198 && b > 170 ? 255 * clamp((light - 190) / 30) : 0;
    }
    g.putImageData(image, 0, 0);
    written.texture = textureOf(canvas);
  });
  sheets.sort((a, b) => a.z - b.z);

  /* ---------- what is alive in it ---------- */
  function sun(z: number, alpha: number) {
    dress(white, { alpha, plain: true, tint: [...rgb("#fd6152"), 1] });
    corner(S.wx, S.wy, z);
    for (let i = 0; i <= 144; i += 1) {
      const q = (i / 144) * 6.283185;
      const r = S.cr * edge(q, S.sides);
      corner(S.wx + Math.cos(q - Math.PI / 2) * r, S.wy + Math.sin(q - Math.PI / 2) * r, z);
    }
    send(gl.TRIANGLE_FAN);
  }
  function birds(z: number, clock: number, alpha: number) {
    if (alpha <= 0.01) return;
    dress(white, { alpha, plain: true, tint: [...rgb("#eee6cf"), 1] });
    for (let i = 0; i < 120; i += 1) {
      const r = ((i * 7919 + 13) % 1009) / 1009;
      const r2 = ((i * 3571 + 5) % 997) / 997;
      const a = r * 6.283 + clock * (0.11 + r2 * 0.09);
      const out = 235 + r2 * 170 + Math.sin(clock * 1.3 + i) * 9 + (1 - S.birds) * 900;
      const [x, y] = [540 + Math.cos(a) * out, 465 + Math.sin(a) * out * 0.9];
      if (y > 640 && r2 < 0.7) continue;
      const s = 9 + r * 11;
      const wing = s * (0.55 + 0.85 * Math.abs(Math.sin(clock * 9 + i * 1.7)));
      const [c, n] = [Math.cos(a + Math.PI / 2), Math.sin(a + Math.PI / 2)];
      const put = (u: number, v: number) =>
        corner(x + u * c - v * n, y + u * n + v * c, z + (r - 0.5) * 90);
      put(s * 0.9, 0);
      put(-s * 0.8, -wing);
      put(-s * 0.1, 0);
      put(s * 0.9, 0);
      put(-s * 0.1, 0);
      put(-s * 0.8, wing);
    }
    send(gl.TRIANGLES);
  }

  let all: Matrix = moved(0, 0, 0);
  let shownKey: string | number = "";
  return {
    /** Cuts one more sheet; false when all are cut. */
    cut(): boolean {
      const next = waiting.shift();
      next?.();
      // Sent off now, piece by piece: all at once, they would hold up the first frame that needs them.
      gl.finish();
      return waiting.length > 0;
    },
    size(w: number, h: number) {
      canvas.width = w;
      canvas.height = h;
    },
    /** Where a point of the scene is on the screen, and how large one unit is there. */
    project(x: number, y: number, z: number) {
      const [px, py] = [x - 540, 675 - y];
      const row = (i: number) =>
        (all[i] ?? 0) * px + (all[i + 4] ?? 0) * py + (all[i + 8] ?? 0) * z + (all[i + 12] ?? 0);
      const w = row(3);
      return {
        x: ((row(0) / w + S.fx * 2) / 2) * screen.w,
        y: ((2 - (row(1) / w + 2 - 2 * S.fy)) / 2) * screen.h,
        k: screen.h / (2 * LENS * w),
      };
    },
    /** Draws the world. `picture` lies over it while the film's own picture is shown. */
    draw(
      clock: number,
      wordsAreGone: boolean,
      picture?: { picture: Picture; key: string | number },
    ) {
      const away = 1350 / S.fh / 2 / LENS;
      let view = multiply(turnedY(S.yaw), moved(0, S.cy, -S.cz));
      view = multiply(turnedX(S.pitch), view);
      view = multiply(moved(0, 0, -away), view);
      const [near, end, wide] = [10, 40000, canvas.width / canvas.height];
      const lens = new Float32Array([
        ...[1 / (LENS * wide), 0, 0, 0, 0, 1 / LENS, 0, 0],
        ...[0, 0, (end + near) / (near - end), -1, 0, 0, (2 * end * near) / (near - end), 0],
      ]);
      all = multiply(lens, view);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.0706, 0.0706, 0.0706, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniformMatrix4fv(U.m, false, all);
      gl.uniform2f(U.shift, S.fx * 2 - 1, 1 - 2 * S.fy);
      const depth = (z: number) => -((view[10] ?? 0) * z + (view[14] ?? 0));
      const grow = S.open * 3600;
      const clip = S.open >= 1 ? EVERYWHERE : [-grow, -grow, 1080 + grow, 1350 + grow];
      if (S.video < 1) {
        for (const one of sheets) {
          const z = one.z * S.spread * 0.92;
          const fade = clamp((depth(z) - 90) / 360) * (1 - S.video);
          if (fade <= 0.001) continue;
          if (one.alive === "sun") {
            if ((S.spread > 0.001 || Math.abs(S.cz) > 1) && S.out < 0.02) sun(z, fade);
            continue;
          }
          if (one.alive === "birds") {
            birds(
              z,
              clock,
              fade * S.birds * (1 - S.finale) * clamp((depth(z) / away - 0.35) / 0.3),
            );
            continue;
          }
          let alpha = fade;
          if (one === written) alpha *= wordsAreGone ? 0 : 1 - clamp(S.open * 2.5);
          if (one.ring) alpha *= 1 - S.finale;
          if (one.texture && alpha > 0) {
            quad(one.texture, one.box, z, {
              ...{ alpha, clip },
              tint:
                S.finale > 0
                  ? [0.05, 0.09, 0.13, (one.z > 300 ? 0.42 : 0.28) * S.finale]
                  : undefined,
              bias: Math.max(0, 1 - depth(z) / (away * 0.55)) * (S.spread > 0.05 ? 5 : 0),
            });
          }
          if (S.spread > 0.02 && S.open < 0.98) {
            const line = {
              alpha: (1 - S.open) * clamp(S.spread * 2) * 0.34 * fade,
              plain: true,
              tint: [...rgb("#ece8e1"), 1],
            };
            for (const side of [
              [0, 0, 1080, 3],
              [0, 1347, 1080, 3],
              [0, 0, 3, 1350],
              [1077, 0, 3, 1350],
            ] as Box[]) {
              quad(white, side, z, line);
            }
          }
        }
      }
      if (S.video > 0.001 && picture) {
        if (picture.key !== shownKey) {
          shownKey = picture.key;
          gl.bindTexture(gl.TEXTURE_2D, film);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture.picture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        }
        quad(film, [0, 0, 1080, 1350], 6, { alpha: S.video });
      }
    },
  };
}
export type PaperWorld = NonNullable<ReturnType<typeof paperWorld>>;
