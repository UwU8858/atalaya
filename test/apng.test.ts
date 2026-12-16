// The animated PNG that the README shows is made by scripts/apng.mjs: a real one, with the frames in order.
import assert from 'node:assert/strict';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { crc32 } from 'node:zlib';

const { makeApng } = (await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'scripts', 'apng.mjs')).href)) as { makeApng: (frames: { png: Buffer; ms: number }[]) => Buffer };

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** A tiny real PNG: 2 x 2, one grey level. */
function png(grey: number, width = 2): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width, grey)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat([row, row]))), chunk('IEND', Buffer.alloc(0))]);
}

function types(buffer: Buffer): string[] {
  const list: string[] = [];
  for (let at = 8; at < buffer.length; ) {
    list.push(buffer.toString('latin1', at + 4, at + 8));
    at += 12 + buffer.readUInt32BE(at);
  }
  return list;
}

describe('the animated PNG maker', () => {
  it('writes the animation header, one control chunk per frame, the first frame as the image and the rest as frame data', () => {
    const out = makeApng([{ png: png(10), ms: 2000 }, { png: png(120), ms: 1500 }, { png: png(250), ms: 500 }]);
    assert.deepEqual(types(out), ['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'IEND']);
    assert.equal(out.readUInt32BE(8 + 8 + 13 + 4 + 8), 3, 'the frame count');
  });
  it('keeps the delays and numbers the chunks in order', () => {
    const out = makeApng([{ png: png(1), ms: 2500 }, { png: png(2), ms: 700 }]);
    const sequences: number[] = [];
    const delays: number[] = [];
    for (let at = 8; at < out.length; ) {
      const type = out.toString('latin1', at + 4, at + 8);
      if (type === 'fcTL') {
        sequences.push(out.readUInt32BE(at + 8));
        delays.push(out.readUInt16BE(at + 8 + 20));
      }
      if (type === 'fdAT') sequences.push(out.readUInt32BE(at + 8));
      at += 12 + out.readUInt32BE(at);
    }
    assert.deepEqual(sequences, [0, 1, 2]);
    assert.deepEqual(delays, [2500, 700]);
  });
  it('refuses no frames, something that is not a PNG, and frames of different sizes', () => {
    assert.throws(() => makeApng([]), /no frames/);
    assert.throws(() => makeApng([{ png: Buffer.from('nope'), ms: 1 }]), /not a PNG/);
    assert.throws(() => makeApng([{ png: png(1), ms: 1 }, { png: png(1, 4), ms: 1 }]), /differ in size/);
  });
});
