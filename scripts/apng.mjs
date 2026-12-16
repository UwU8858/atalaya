// Puts PNG screenshots together into one animated PNG (APNG): no tool outside Node is needed, and GitHub shows it in a README
// like a GIF, without the 256-colour limit. Every frame must have the same size.
import { Buffer } from 'node:buffer';
import { crc32 } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** The chunks of a PNG file as { type, data }. */
function chunksOf(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  const list = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    list.push({ type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  return list;
}

/** @param {{ png: Buffer, ms: number }[]} frames @returns {Buffer} the animated PNG; it loops forever */
export function makeApng(frames) {
  if (frames.length === 0) throw new Error('no frames');
  const first = chunksOf(frames[0].png);
  const header = first.find((c) => c.type === 'IHDR');
  if (header === undefined) throw new Error('no IHDR');
  const width = header.data.readUInt32BE(0);
  const height = header.data.readUInt32BE(4);
  const out = [SIGNATURE, chunk('IHDR', header.data)];
  const animation = Buffer.alloc(8);
  animation.writeUInt32BE(frames.length, 0);
  animation.writeUInt32BE(0, 4);
  out.push(chunk('acTL', animation));
  let sequence = 0;
  frames.forEach((frame, index) => {
    const parts = chunksOf(frame.png);
    const h = parts.find((c) => c.type === 'IHDR');
    if (h === undefined || h.data.readUInt32BE(0) !== width || h.data.readUInt32BE(4) !== height) throw new Error('the frames differ in size');
    const control = Buffer.alloc(26);
    control.writeUInt32BE(sequence++, 0);
    control.writeUInt32BE(width, 4);
    control.writeUInt32BE(height, 8);
    // x offset and y offset stay 0; the delay is ms / 1000 seconds; dispose none, blend source
    control.writeUInt16BE(Math.max(1, Math.round(frame.ms)), 20);
    control.writeUInt16BE(1000, 22);
    out.push(chunk('fcTL', control));
    const pixels = Buffer.concat(parts.filter((c) => c.type === 'IDAT').map((c) => c.data));
    if (index === 0) out.push(chunk('IDAT', pixels));
    else {
      const seq = Buffer.alloc(4);
      seq.writeUInt32BE(sequence++, 0);
      out.push(chunk('fdAT', Buffer.concat([seq, pixels])));
    }
  });
  out.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(out);
}
