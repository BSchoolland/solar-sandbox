// Minimal PNG codec (node:zlib + CRC32 is all PNG needs). Encoder writes
// 8-bit RGBA; decoder accepts common 8-bit non-interlaced files (RGBA, RGB,
// grayscale, gray+alpha, palette) and fails loud on anything else.
import { deflateSync, inflateSync } from "node:zlib";

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};

export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array<ArrayBuffer> {
  if (rgba.length !== width * height * 4)
    throw new Error(`encodePng: expected ${width * height * 4} bytes, got ${rgba.length}`);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace

  // raw scanlines, each prefixed with filter byte 0 (None)
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let o = 0;
  for (const p of parts) {
    png.set(p, o);
    o += p.length;
  }
  return png;
}

export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array<ArrayBuffer>;
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export function decodePng(bytes: Uint8Array): DecodedPng {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 || sig.some((b, i) => bytes[i] !== b)) throw new Error("decodePng: not a PNG");

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];

  for (let o = 8; o + 8 <= bytes.length; ) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(bytes[o + 4]!, bytes[o + 5]!, bytes[o + 6]!, bytes[o + 7]!);
    const data = bytes.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") {
      width = dv.getUint32(o + 8);
      height = dv.getUint32(o + 12);
      bitDepth = bytes[o + 16]!;
      colorType = bytes[o + 17]!;
      if (bytes[o + 20] !== 0) throw new Error("decodePng: interlaced PNGs unsupported — re-export without interlacing");
      if (bitDepth !== 8) throw new Error(`decodePng: only 8-bit channels supported, got ${bitDepth}-bit`);
      if (!(colorType in CHANNELS)) throw new Error(`decodePng: unsupported color type ${colorType}`);
    } else if (type === "PLTE") palette = data.slice();
    else if (type === "tRNS") trns = data.slice();
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    o += 12 + len;
  }
  if (!width || !height) throw new Error("decodePng: missing IHDR");
  if (idat.length === 0) throw new Error("decodePng: missing IDAT");

  const compressed = new Uint8Array(idat.reduce((sum, d) => sum + d.length, 0));
  let co = 0;
  for (const d of idat) {
    compressed.set(d, co);
    co += d.length;
  }
  const raw = new Uint8Array(inflateSync(compressed));

  const bpp = CHANNELS[colorType]!;
  const stride = width * bpp;
  if (raw.length !== height * (stride + 1))
    throw new Error(`decodePng: bad data length ${raw.length}, expected ${height * (stride + 1)}`);

  // unfilter in place into `pix` (filter byte stripped)
  const pix = new Uint8Array(height * stride);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const row = y * stride;
    const prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= bpp ? pix[row + x - bpp]! : 0;
      const b = y > 0 ? pix[prev + x]! : 0;
      const c = y > 0 && x >= bpp ? pix[prev + x - bpp]! : 0;
      let out: number;
      if (filter === 0) out = v;
      else if (filter === 1) out = v + a;
      else if (filter === 2) out = v + b;
      else if (filter === 3) out = v + ((a + b) >> 1);
      else if (filter === 4) out = v + paeth(a, b, c);
      else throw new Error(`decodePng: bad filter type ${filter}`);
      pix[row + x] = out & 255;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * bpp, d = i * 4;
    if (colorType === 6) {
      rgba[d] = pix[s]!; rgba[d + 1] = pix[s + 1]!; rgba[d + 2] = pix[s + 2]!; rgba[d + 3] = pix[s + 3]!;
    } else if (colorType === 2) {
      rgba[d] = pix[s]!; rgba[d + 1] = pix[s + 1]!; rgba[d + 2] = pix[s + 2]!; rgba[d + 3] = 255;
    } else if (colorType === 0) {
      rgba[d] = rgba[d + 1] = rgba[d + 2] = pix[s]!; rgba[d + 3] = 255;
    } else if (colorType === 4) {
      rgba[d] = rgba[d + 1] = rgba[d + 2] = pix[s]!; rgba[d + 3] = pix[s + 1]!;
    } else {
      if (!palette) throw new Error("decodePng: palette image missing PLTE");
      const p = pix[s]! * 3;
      rgba[d] = palette[p]!; rgba[d + 1] = palette[p + 1]!; rgba[d + 2] = palette[p + 2]!;
      rgba[d + 3] = trns && pix[s]! < trns.length ? trns[pix[s]!]! : 255;
    }
  }
  return { width, height, rgba };
}
