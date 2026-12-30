/** Draws the frames: flat cards in the depth of the stage, each with the shadow it throws. */
import type { Picture } from "./source.ts";

export interface Pose {
  /** Its middle on the stage and its size, in points, before it is turned and set back. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** How far towards him, and how far turned to the right, in radians. */
  z: number;
  turn: number;
  round: number;
  /** 1 as it is, 0 black. */
  light: number;
  shadow: number;
  ring: number;
  ringColour: readonly [number, number, number];
}

export interface Held {
  texture: WebGLTexture;
  w: number;
  h: number;
}

export interface Paint {
  size(w: number, h: number, dpr: number): void;
  /** Takes a picture over at a height of its own, small enough to be read well there. */
  take(picture: Picture, w: number, h: number, height: number, into?: Held): Held | undefined;
  drop(held: Held): void;
  sheet(image: ImageBitmap): void;
  begin(): void;
  card(
    pose: Pose,
    sharp: Held | undefined,
    mix: number,
    place: readonly number[] | undefined,
  ): void;
  close(): void;
}

/** How deep the stage is, and where he looks at it from. */
export const DEPTH = 1500;
export const EYE = { x: 0.5, y: 0.46 };
/** Room around a card for its shadow, in points. */
const AROUND = 44;

const VERTEX = `#version 300 es
in vec2 corner;
uniform vec4 stage, card, set;
out vec2 at;
void main() {
  vec2 half_ = card.zw * 0.5 + ${AROUND}.0;
  at = corner * half_;
  float x = card.x + at.x * cos(set.y);
  float y = card.y + at.y;
  float z = set.x - at.x * sin(set.y);
  float w = (${DEPTH}.0 - z) / ${DEPTH}.0;
  vec2 eye = stage.zw;
  vec2 seen = eye * w + vec2(x, y) - eye;
  gl_Position = vec4(seen.x / stage.x * 2.0 - w, w - seen.y / stage.y * 2.0, 0.0, w);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at;
uniform vec4 card, look, ring, place;
uniform float mixed;
uniform sampler2D sharp, small;
out vec4 colour;
float edge(vec2 p, vec2 half_, float r) {
  vec2 q = abs(p) - half_ + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  float d = edge(at, card.zw * 0.5, look.x);
  float soft = max(fwidth(d), 0.0001);
  vec2 uv = at / card.zw + 0.5;
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec2 inside = clamp(uv, 0.0, 1.0);
  vec3 picture = mix(textureGrad(small, place.xy + inside * place.zw, dx * place.zw, dy * place.zw).rgb,
    textureGrad(sharp, inside, dx, dy).rgb, mixed) * look.y;
  float body = clamp(0.5 - d / soft, 0.0, 1.0);
  float line = clamp(0.5 - (d - ring.w) / soft, 0.0, 1.0) * step(0.01, ring.w);
  float far = max(d, 0.0) / ${AROUND}.0;
  float dark = look.z * pow(clamp(1.0 - far, 0.0, 1.0), 2.6);
  float covered = max(body, line);
  vec3 over = mix(ring.rgb, picture, body);
  colour = vec4(over * covered, covered + dark * (1.0 - covered));
}`;

const FILL = `#version 300 es
in vec2 corner;
out vec2 uv;
void main() { uv = corner * 0.5 + 0.5; gl_Position = vec4(corner, 0.0, 1.0); }`;
const COPY = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D from;
out vec4 colour;
void main() { colour = vec4(texture(from, uv).rgb, 1.0); }`;

export function createPaint(canvas: HTMLCanvasElement): Paint | undefined {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false });
  if (!gl) return undefined;
  const program = (vertex: string, fragment: string) => {
    const made = gl.createProgram();
    for (const [kind, text] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(kind);
      if (!shader) return undefined;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(made, shader);
    }
    gl.bindAttribLocation(made, 0, "corner");
    gl.linkProgram(made);
    return gl.getProgramParameter(made, gl.LINK_STATUS) ? made : undefined;
  };
  const [cardOf, copy] = [program(VERTEX, FRAGMENT), program(FILL, COPY)];
  if (!cardOf || !copy) return undefined;
  const uniform = Object.fromEntries(
    ["stage", "card", "set", "look", "ring", "place", "mixed", "sharp", "small"].map((name) => [
      name,
      gl.getUniformLocation(cardOf, name),
    ]),
  );
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const slant = gl.getExtension("EXT_texture_filter_anisotropic");
  const made = (w: number, h: number): Held => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (slant) gl.texParameterf(gl.TEXTURE_2D, slant.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return { texture, w, h };
  };
  const nothing = made(1, 1);
  let small = nothing;
  let raw: Held | undefined;
  const target = gl.createFramebuffer();
  let stage = { w: 1, h: 1 };
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  return {
    size(w, h, dpr) {
      const [across, down] = [Math.round(w * dpr), Math.round(h * dpr)];
      stage = { w, h };
      if (canvas.width === across && canvas.height === down) return;
      canvas.width = across;
      canvas.height = down;
    },
    take(picture, w, h, height, into) {
      if (!(w > 0 && h > 0)) return undefined;
      if (raw?.w !== w || raw.h !== h) {
        if (raw) gl.deleteTexture(raw.texture);
        raw = made(w, h);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, raw.texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      gl.generateMipmap(gl.TEXTURE_2D);
      const down = Math.max(1, Math.min(h, Math.round(height)));
      const across = Math.max(1, Math.round((down * w) / h));
      const held = into?.w === across && into.h === down ? into : made(across, down);
      gl.bindTexture(gl.TEXTURE_2D, raw.texture);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, held.texture, 0);
      gl.viewport(0, 0, across, down);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL's own word
      gl.useProgram(copy);
      gl.disable(gl.BLEND);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, held.texture);
      gl.generateMipmap(gl.TEXTURE_2D);
      return held;
    },
    drop: ({ texture }) => gl.deleteTexture(texture),
    sheet(image) {
      if (small !== nothing) gl.deleteTexture(small.texture);
      gl.activeTexture(gl.TEXTURE1);
      small = made(image.width, image.height);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
      // A smaller step would mix one picture into the next.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    },
    begin() {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL's own word
      gl.useProgram(cardOf);
      gl.uniform4f(uniform.stage ?? null, stage.w, stage.h, stage.w * EYE.x, stage.h * EYE.y);
      gl.uniform1i(uniform.sharp ?? null, 0);
      gl.uniform1i(uniform.small ?? null, 1);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, small.texture);
      gl.activeTexture(gl.TEXTURE0);
    },
    card(pose, sharp, mix, place) {
      gl.bindTexture(gl.TEXTURE_2D, (sharp ?? nothing).texture);
      gl.uniform4f(uniform.card ?? null, pose.x, pose.y, pose.w, pose.h);
      gl.uniform4f(uniform.set ?? null, pose.z, pose.turn, 0, 0);
      gl.uniform4f(uniform.look ?? null, pose.round, pose.light, pose.shadow, 0);
      gl.uniform4f(uniform.ring ?? null, ...pose.ringColour, pose.ring);
      const [x = 0, y = 0, w = 0, h = 0] = place ?? [];
      // Half a point in from its edges, so that the picture beside it on the sheet does not show.
      gl.uniform4f(
        uniform.place ?? null,
        (x + 0.5) / small.w,
        (y + 0.5) / small.h,
        Math.max(0, w - 1) / small.w,
        Math.max(0, h - 1) / small.h,
      );
      gl.uniform1f(uniform.mixed ?? null, place && small !== nothing ? mix : sharp ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    close() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
