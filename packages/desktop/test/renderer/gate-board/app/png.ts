/** A plain PNG for fixtures, so no binary file is committed. */
import { crc32, deflateSync } from "node:zlib";

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), out.length - 4);
  return out;
}

export function png(w: number, h: number, rgb: [number, number, number], pixels?: Uint8Array) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 2, 0, 0, 0], 8);
  // Varied rows, so that a cut file loses rows and not only the end of one run.
  const rows = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      rows.set(
        [rgb[0] ^ (x * 7), rgb[1] ^ (y * 13), rgb[2] ^ (x * y)],
        y * (1 + w * 3) + 1 + x * 3,
      );
    }
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      chunk("IDAT", pixels ?? deflateSync(rows)),
      chunk("IEND", new Uint8Array()),
    ]),
  );
}
