/**
 * The stage of a whole film: framevise's own page, which holds the film's page untouched in a frame
 * inside a canvas. Chrome paints that frame into the canvas (`drawElementImage`), a small shader
 * turns the picture into a video's colours, and the video chip packs it, nearly without loss. The
 * packed pictures wait in the stage until they are asked for, as the answer to a question: the page
 * gets no way to send anything out.
 */
import { STAGE_FRAME, TELL } from "./in-page.ts";
import { MARKER } from "./marks.ts";

/** What the stage films. */
export interface Staged {
  /** The size of its pictures. */
  w: number;
  h: number;
  /** The size the page is laid out at, which a draft's pictures are smaller than. */
  page: { w: number; h: number };
  /** A draft: the page is told so, and may draw more roughly. */
  draft: boolean;
  fps: number;
  /** How close to the picture the chip packs, 0 (all of it) to 51. */
  quality: number;
  /** How long the chip may take for one picture, ms. */
  packingMs: number;
  /** Each picture that is packed is marked too (`marks.ts`). */
  marks: boolean;
}

/** How two pictures differ: `share` of the pixels, and `spots`, places where a person sees it. */
export interface Unlike {
  share: number;
  spots: number;
}

/** From here on, of 255, a pixel is clearly another. */
const CLEARLY = 24;
/** The side of the squares a picture is compared by, pixels: an edge drawn a hair off is no spot. */
const SPOT = 16;
/** A whole picture comes this often, seconds. */
const WHOLE_EVERY = 2;
/** Pictures that may wait for the chip. */
const WAITING = 4;

/**
 * BT.709 in the range of video, one brightness a pixel and one colour each four, as NV12: written
 * by us, since Chrome changes the range once a canvas leaves the chip. Four values lie in each
 * pixel this paints, first the rows of brightness and then the rows of colour.
 */
const COLOURS = `#version 300 es
precision highp float;
uniform sampler2D page;
uniform int rows;
out vec4 four;
const vec3 LIGHT = vec3(.2126, .7152, .0722);
vec3 at(int x, int y) { return texelFetch(page, ivec2(x, y), 0).rgb; }
float light(int x, int y) { return (16. + 219. * dot(at(x, y), LIGHT)) / 255.; }
vec2 tint(int x, int y) {
  int left = max(x - 1, 0);
  vec3 c = (at(left, y) + at(left, y + 1) + 2. * (at(x, y) + at(x, y + 1)) + at(x + 1, y) + at(x + 1, y + 1)) / 8.;
  float l = dot(c, LIGHT);
  return (128. + 224. * vec2((c.b - l) / 1.8556, (c.r - l) / 1.5748)) / 255.;
}
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy);
  int x = here.x * 4;
  int y = (here.y - rows) * 2;
  four = here.y < rows
    ? vec4(light(x, here.y), light(x + 1, here.y), light(x + 2, here.y), light(x + 3, here.y))
    : vec4(tint(x, y), tint(x + 2, y));
}`;

/** One triangle over the whole picture. */
const EVERYWHERE = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0, 1); }`;

const SCRIPT = `
const frame = document.querySelector("iframe");
const canvas = document.querySelector("canvas");
const pen = canvas.getContext("2d", { alpha: false });
let film, page, gone, colours, mark, encoder, failed;
let packed = [];
let marks = [];
let count = 0;
/** The last picture looked at since the page was opened. */
let looked = -1;
let painted = [];
/** The picture in the middle as the film has it, warm, and drawn by a page that started there. */
let kept = {};
/** Lets go of the chip's part of an earlier film. */
let clear = () => {};

/** Paints the page as it is now. */
const paint = () => new Promise((done, no) => {
  canvas.onpaint = () => {
    canvas.onpaint = null;
    try {
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, film.w, film.h);
      pen.drawElementImage(frame, 0, 0, film.w, film.h);
      done();
    } catch (e) {
      no(e);
    }
  };
  canvas.requestPaint();
});

${MARKER}

/** The painted picture in a video's colours. */
const converter = () => {
  const { w, h } = film;
  const gl = new OffscreenCanvas(w / 4, h * 1.5).getContext("webgl2", { antialias: false });
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, ${JSON.stringify(EVERYWHERE)}], [gl.FRAGMENT_SHADER, ${JSON.stringify(COLOURS)}]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, "rows"), h);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const scaled of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
    gl.texParameteri(gl.TEXTURE_2D, scaled, gl.NEAREST);
  }
  gl.viewport(0, 0, w / 4, h * 1.5);
  const bytes = new Uint8Array(w * h * 1.5);
  // Chrome takes the oldest 3D from a page that has too many, and that may be the film's own.
  clear = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  return () => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, w / 4, h * 1.5, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (gl.isContextLost()) throw Error("its context was lost");
    return bytes;
  };
};

/** Waits for the chip, which may fail or never answer. */
const packing = (step) => {
  let clock;
  const late = new Promise((_, no) => {
    clock = setTimeout(() => no(Error("it did not answer")), film.packingMs);
  });
  return Promise.race([step, failed, late]).finally(() => clearTimeout(clock));
};

/** What the chip is asked for; where this Mac's cannot, Chrome packs by itself. */
const asked = async () => {
  for (const hardwareAcceleration of ["prefer-hardware", "prefer-software"]) {
    const { w: width, h: height, fps: framerate } = film;
    const wanted = {
      ...{ codec: "avc1.640033", width, height, framerate, bitrateMode: "quantizer" },
      ...{ hardwareAcceleration, avc: { format: "annexb" } },
    };
    if ((await VideoEncoder.isConfigSupported(wanted)).supported) return wanted;
  }
};

const pack = async (picture) => {
  const { w: codedWidth, h: codedHeight, fps } = film;
  const bytes = colours();
  if (film.marks) marks.push(mark(bytes));
  const video = new VideoFrame(bytes, {
    ...{ format: "NV12", codedWidth, codedHeight, timestamp: Math.round((picture * 1e6) / fps) },
    colorSpace: { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false },
  });
  const keyFrame = picture % (fps * ${WHOLE_EVERY}) === 0;
  encoder.encode(video, { keyFrame, avc: { quantizer: film.quality } });
  video.close();
  while (encoder.encodeQueueSize > ${WAITING}) {
    await packing(new Promise((room) => encoder.addEventListener("dequeue", room, { once: true })));
  }
};

/** The pixels of a picture, read from a copy: Chrome takes a canvas off the chip once it is read. */
const pixels = (picture) => {
  const copy = new OffscreenCanvas(film.w, film.h).getContext("2d", { willReadFrequently: true });
  copy.drawImage(picture, 0, 0);
  return copy.getImageData(0, 0, film.w, film.h).data;
};

/** How two pictures differ. */
const unlike = (a, b) => {
  const { w, h } = film;
  let off = 0;
  const across = Math.ceil(w / ${SPOT});
  const sums = new Int32Array(across * Math.ceil(h / ${SPOT}) * 3);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const square = (Math.floor(y / ${SPOT}) * across + Math.floor(x / ${SPOT})) * 3;
      let most = 0;
      for (let c = 0; c < 3; c++) {
        const by = a[i + c] - b[i + c];
        sums[square + c] += by;
        most = Math.max(most, Math.abs(by));
      }
      if (most > ${CLEARLY}) off++;
    }
  }
  const seen = (square) =>
    [0, 1, 2].some((c) => Math.abs(sums[square * 3 + c]) > ${CLEARLY * SPOT * SPOT});
  // Two squares wide and high: a blur ends a little otherwise at its edge, one square wide.
  let spots = 0;
  for (let square = 0; square < sums.length / 3 - across; square++) {
    if ((square + 1) % across === 0) continue;
    if ([square, square + 1, square + across, square + across + 1].every(seen)) spots++;
  }
  return { share: off / (w * h), spots };
};

/** Runs a step of the page, which ends too when the page goes to another address. */
const inPage = (step) => Promise.race([step(page.__fvPage), gone]);

/** Bytes as they can be told. */
const text = async (parts) => new Uint8Array(await new Blob(parts).arrayBuffer()).toBase64();

/** What went wrong with the chip or the canvas, as a fault. */
const told = (fault) => (e) => ({ fault, name: String(e?.message ?? e) });

/** Draws one picture and paints it; why it cannot. */
const shown = async (picture) => {
  ${TELL}(String(picture));
  const fault = await inPage((p) => p.film(picture / film.fps, film.draft));
  if (fault) return fault;
  painted.push({ picture, at: page.performance.now() });
  return (await paint().catch(told("paint"))) ?? page.__fvPage.chip();
};

window.__fvStage = {
  /** Makes the stage ready for a film; a page that is open on it stays as it is. */
  async set(wanted) {
    clear();
    if (encoder?.state === "configured") encoder.close();
    [packed, marks, count, looked, painted, kept] = [[], [], 0, -1, [], {}];
    page?.performance.clearResourceTimings();
    film = wanted;
    for (const one of [frame, canvas]) one.style.cssText = "width:" + film.page.w + "px;height:" + film.page.h + "px";
    canvas.width = film.w;
    canvas.height = film.h;
    const config = await asked();
    if (!config) return { fault: "size" };
    try {
      colours = converter();
      mark = marker(film.w, film.h);
    } catch (e) {
      return told("packing")(e);
    }
    failed = new Promise((_, no) => {
      encoder = new VideoEncoder({
        output: (chunk) => {
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          packed.push(bytes);
          count++;
        },
        error: no,
      });
    });
    failed.catch(() => {});
    encoder.configure(config);
  },

  /** Opens the film's page, anew where it was open, and waits until it is ready. */
  async open(at) {
    const load = new Promise((done) => frame.addEventListener("load", done, { once: true }));
    frame.src = at;
    await load;
    page = frame.contentWindow;
    gone = new Promise((left) => page.addEventListener("pagehide", () => left({ fault: "gone" })));
    // Chrome 158 cuts off a canvas that does not stand in the corner of its page, unless it has a
    // place of its own.
    const style = page.document.createElement("style");
    style.textContent = "canvas { translate: 0 0 }";
    page.document.head.append(style);
    const fault = await inPage((p) => p.ready());
    page.performance.setResourceTimingBufferSize(100_000);
    page.performance.clearResourceTimings();
    painted = [];
    looked = -1;
    return fault;
  },

  before: (from, to) => inPage((p) => p.before(from, to, film.fps, film.draft)),

  /** Draws the pictures from one to another and packs them. */
  async film(from, to, middle) {
    for (let picture = from; picture < to; picture++) {
      const fault = (await shown(picture)) ?? (await pack(picture).catch(told("packing")));
      if (fault) return fault;
      if (picture === middle) kept.warm = pixels(canvas);
    }
  },

  /** The seconds the page has to run before one that counts, as it says itself. */
  back: () => page.film?.before ?? 0,

  /**
   * Draws pictures that are not packed, each later than the one before, and gives their marks. A
   * page that remembers draws the \`back\` pictures before each as well.
   */
  async look(pictures, back) {
    const seen = [];
    for (const picture of pictures) {
      const first = Math.max(looked + 1, picture - back);
      const fault = (await inPage((p) => p.before(first, picture, film.fps, false))) ?? (await shown(picture));
      if (fault) return fault;
      looked = picture;
      try {
        seen.push(mark(colours()));
      } catch (e) {
        return told("packing")(e);
      }
    }
    return { marks: await text(seen) };
  },

  /** Draws one picture that is not packed, against the browser's own picture of it, a PNG. */
  async witness(picture, png) {
    const fault = await shown(picture);
    if (fault) return fault;
    const bytes = Uint8Array.fromBase64(png);
    const own = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    kept.cold = pixels(canvas);
    return unlike(kept.cold, pixels(own));
  },

  /** The picture in the middle as the film has it, against the browser's own picture of it, a PNG. */
  async shows(png) {
    const own = await createImageBitmap(new Blob([Uint8Array.fromBase64(png)], { type: "image/png" }));
    return unlike(kept.warm, pixels(own));
  },

  /** The same picture as the film has it, against the one drawn by a page that started there. */
  remembered: () => unlike(kept.warm, kept.cold),

  /**
   * The first file that was still on its way when a picture was painted, since this was last asked:
   * a background, or what the page did not wait for. A clip is told of by the page itself.
   */
  late() {
    const files = page.performance.getEntriesByType("resource")
      .filter((f) => !/^(video|audio)$/.test(f.initiatorType));
    const late = painted.flatMap(({ picture, at }) => {
      const file = files.find((f) => f.startTime <= at && at < f.responseEnd);
      return file ? [{ fault: "late", name: file.name, second: picture / film.fps }] : [];
    });
    page.performance.clearResourceTimings();
    painted = [];
    return late[0];
  },

  /**
   * The packed pictures and their marks since this was last asked, all there are once it is the \`last\` time.
   */
  async take(last) {
    if (last) {
      const fault = await packing(encoder.flush()).catch(told("packing"));
      if (fault) return fault;
    }
    return { count, video: await text(packed.splice(0)), marks: await text(marks.splice(0)) };
  },
};`;

/** The stage's page, as the gate gives it. */
export const STAGE = `<!doctype html><meta charset="utf-8"><title>framevise</title>
<style>body { margin: 0 } canvas, iframe { display: block; border: 0 }</style>
<canvas layoutsubtree content="drawable"><iframe id="${STAGE_FRAME}" drawable></iframe></canvas>
<script>${SCRIPT}</script>`;
