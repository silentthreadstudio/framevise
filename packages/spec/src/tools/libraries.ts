/**
 * The film libraries as their makers publish them on npm, and what pixi.js needs of others: every
 * file with the sum that npm gives for it, read there on 30 December 2026.
 */
import type { ToolFile, ToolPart } from "./tools.ts";

const part = (name: string, version: string, licence: string, site: string): ToolPart => ({
  ...{ name, version, licence, site },
});

/** The libraries that the skills of new films draw with, at the versions they were tried with. */
export const LIBRARIES: readonly ToolPart[] = [
  part("three", "0.188.0", "MIT", "https://threejs.org/"),
  part("pixi.js", "8.24.0", "MIT", "https://pixijs.com/"),
  part("animejs", "5.1.0", "MIT", "https://animejs.com/"),
  part("opentype.js", "2.0.2", "MIT", "https://github.com/opentypejs/opentype.js"),
  part("@dimforge/rapier2d-deterministic-compat", "0.21.0", "Apache-2.0", "https://rapier.rs/"),
  part("@lottiefiles/dotlottie-web", "0.85.0", "MIT", "https://docs.lottiefiles.com/"),
];

/** A package of npm, for the library of the list that is or needs it. */
const file = (
  name: string,
  version: string,
  bytes: number,
  sha512: string,
  part = name,
): ToolFile => ({
  name: `${name} ${version}`,
  url: `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`,
  sum: `sha512-${sha512}`,
  bytes,
  to: `node_modules/${name}`,
  strip: 1,
  part,
});

export const LIBRARY_FILES: readonly ToolFile[] = [
  file(
    "three",
    "0.188.0",
    4490394,
    "GaivmqgAanchd5Jcw3qV2BY6HwWjkJsYDIuG7MHFNAiVFqrJJjgUtZR+wfCNNIfoWb7pFGcI5nywzfeyvCamYg==",
  ),
  file(
    "pixi.js",
    "8.24.0",
    16892479,
    "7RiwAqZAtePa9t52rQkeP/thD6uvfo+mN3/ysJAdTvfYmYhB9Oe7DtDrQ0CZrM03j4dVUC5UbI2VBtGFY1potw==",
  ),
  file(
    "@types/earcut",
    "3.0.0",
    2456,
    "k/9fOUGO39yd2sCjrbAJvGDEQvRwRnQIZlBz43roGwUZo5SHAmyVvSFyaVVZkicRVCaDXPKlbxrUcBuJoSWunQ==",
    "pixi.js",
  ),
  file(
    "@webgpu/types",
    "0.1.74",
    28681,
    "lgiI4hbuLcI9unnm2cL/tvCaQU45dp0xcLWJh5uB/9MBGvIA4F8XIk7nSiBeg+K4xWGYwgZKn80LmERI5CxoTA==",
    "pixi.js",
  ),
  file(
    "@xmldom/xmldom",
    "0.8.15",
    62474,
    "/5NV/vDALVFDXgLmfsy9TRCBlKwO2LNBFzpzvb9iIj+jR+eSc6DLYYvVOdivT/jm7MtU6TebYuRmzEOI7w40UA==",
    "pixi.js",
  ),
  file(
    "colord",
    "2.14.1",
    47538,
    "oAnRdUZtIoONz9y5JZEM/Ogg4m/eYIvpCvzFZIFOPfraLqVYTmevf61yeIhcLq/9EXztGOwF4O36pCu143BqGw==",
    "pixi.js",
  ),
  file(
    "earcut",
    "3.3.0",
    37541,
    "hgZvDTH+v/vKMPC83r0x7UiIl/FJeX0+OG16INfInE9Ch7oytO5wrYq3oVwPLZ2+4Cwnjo3DbAdFVYWW3VKBaQ==",
    "pixi.js",
  ),
  file(
    "eventemitter3",
    "5.0.4",
    12133,
    "mlsTRyGaPBjPedk6Bvw+aqbsXDtoAyAzm5MO7JgU+yVRyMQ5O8bD4Kcci7BS85f93veegeCPkL8R4GLClnjLFw==",
    "pixi.js",
  ),
  file(
    "gifuct-js",
    "2.1.2",
    3726202,
    "rI2asw77u0mGgwhV3qA+OEgYqaDn5UNqgs+Bx0FGwSpuqfYn+Ir6RQY5ENNQ8SbIiG/m5gVa7CD5RriO4f4Lsg==",
    "pixi.js",
  ),
  file(
    "ismobilejs",
    "1.1.1",
    14031,
    "VaFW53yt8QO61k2WJui0dHf4SlL8lxBofUuUmwBo0ljPk0Drz2TiuDW4jo3wDcv41qy/SxrJ+VAzJ/qYqsmzRw==",
    "pixi.js",
  ),
  file(
    "js-binary-schema-parser",
    "2.0.3",
    3136442,
    "xezGJmOb4lk/M1ZZLTR/jaBHQ4gG/lqQnJqdIv4721DMggsa1bDVlHXNeHYogaIEHD9vCRv0fcL4hMA+Coarkg==",
    "pixi.js",
  ),
  file(
    "parse-svg-path",
    "0.2.0",
    3204,
    "Tf7FFIrguPKQwzD4pWnYkR2VOv3raoHeKED80Bm+BYHI3KxC8KsgsGC5+fSMzAGDA6UEk4bHvmi+RsjmL3khpg==",
    "pixi.js",
  ),
  file(
    "tiny-lru",
    "11.4.7",
    11228,
    "w/Te7uMUVeH0CR8vZIjr+XiN41V+30lkDdK+NRIDCUYKKuL9VcmaUEmaPISuwGhLlrTGh5yu18lENtR9axSxYw==",
    "pixi.js",
  ),
  file(
    "animejs",
    "5.1.0",
    613435,
    "T/4rpAwK5rkdZ5qtmMThPm5nW1pkFvPRWN2iU3Inqp4LfJSwGdLCx+keG13hAxbiar9I6EdcIBe7lP5DdzrOsg==",
  ),
  file(
    "opentype.js",
    "2.0.2",
    803563,
    "LliKRkSHBh8+muxnIv+d+C09WDH8KOJWttdsbRDpekgfSet0KkhbVVFPci+W8D+ijV52VhPvTipL+6FuYL0F+w==",
  ),
  file(
    "@dimforge/rapier2d-deterministic-compat",
    "0.21.0",
    3987013,
    "qVwHqqpRX73ktQRqiAa/0JdBfWdzsGHg8r8d+snaZB0WRXaTs3m7GU6jN+Qf3gEjMEUqk3Rc9q87yGXHkktTbA==",
  ),
  file(
    "@lottiefiles/dotlottie-web",
    "0.85.0",
    2454050,
    "Nd5UUIErDuRtMmokisiBKybxtafCxkKQQW2JjhxrExI+AxkiSHw3WYSY3frVDecW2ijruCRC8QChGa4N1ertbw==",
  ),
];
