/**
 * Byte-mode QR (error level L, versions 1–6) drawn as an SVG. Enough for an otpauth URL.
 * The setup screen also shows the secret, so a person can type it if a scan fails.
 */

const ECC_L: { data: number; ecc: number; blocks: number }[] = [
  { data: 19, ecc: 7, blocks: 1 },
  { data: 34, ecc: 10, blocks: 1 },
  { data: 55, ecc: 15, blocks: 1 },
  { data: 80, ecc: 20, blocks: 1 },
  { data: 108, ecc: 26, blocks: 1 },
  { data: 136, ecc: 18, blocks: 2 },
];

const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];

function gfExp(): { exp: number[]; log: number[] } {
  const exp = new Array<number>(512);
  const log = new Array<number>(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255]!;
  return { exp, log };
}

const GF = gfExp();

function mul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF.exp[GF.log[a]! + GF.log[b]!]!;
}

function generator(ecc: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecc; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ mul(coeff, GF.exp[i] ?? 0);
    }
    poly = next;
  }
  return poly;
}

function eccBytes(data: number[], ecc: number): number[] {
  const gen = generator(ecc);
  const msg = data.concat(new Array<number>(ecc).fill(0));
  for (let i = 0; i < data.length; i++) {
    const factor = msg[i]!;
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      msg[i + j] = (msg[i + j] ?? 0) ^ mul(gen[j] ?? 0, factor);
    }
  }
  return msg.slice(data.length);
}

function bits(bytes: number[]): number[] {
  const out: number[] = [];
  for (const byte of bytes) for (let i = 7; i >= 0; i--) out.push((byte >> i) & 1);
  return out;
}

function dataBytes(text: string, capacity: number): number[] {
  const raw = Array.from(new TextEncoder().encode(text));
  const out: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) out.push((value >> i) & 1);
  };
  push(0b0100, 4);
  push(raw.length, 8);
  for (const byte of raw) push(byte, 8);
  const maxBits = capacity * 8;
  const terminator = Math.min(4, maxBits - out.length);
  for (let i = 0; i < terminator; i++) out.push(0);
  while (out.length % 8 !== 0) out.push(0);
  const bytes: number[] = [];
  for (let i = 0; i < out.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | (out[i + b] ?? 0);
    bytes.push(byte);
  }
  const pads = [0xec, 0x11];
  let p = 0;
  while (bytes.length < capacity) bytes.push(pads[p++ % 2]!);
  return bytes;
}

function inFinder(size: number, r: number, c: number): boolean {
  return (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);
}

function finder(modules: number[][], r0: number, c0: number) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = r0 + r;
      const cc = c0 + c;
      if (rr < 0 || cc < 0 || rr >= modules.length || cc >= modules.length) continue;
      const edge = r < 0 || c < 0 || r > 6 || c > 6;
      const dark = !edge && (r === 0 || c === 0 || r === 6 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      modules[rr]![cc] = dark ? 1 : 0;
    }
  }
}

function place(version: number, data: number[]): number[][] {
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Array<number>(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (r: number, c: number, bit: number) => {
    modules[r]![c] = bit;
    reserved[r]![c] = true;
    fn[r]![c] = true;
  };
  finder(modules, 0, 0);
  finder(modules, 0, size - 7);
  finder(modules, size - 7, 0);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (inFinder(size, r, c) || (r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8)) {
        reserved[r]![c] = true;
        fn[r]![c] = true;
        if (modules[r]![c] === -1) modules[r]![c] = 0;
      }
    }
  }
  for (let i = 0; i < size; i++) {
    if (!reserved[6]![i]) mark(6, i, i % 2 === 0 ? 1 : 0);
    if (!reserved[i]![6]) mark(i, 6, i % 2 === 0 ? 1 : 0);
  }
  const centers = ALIGN[version - 1] ?? [];
  for (const r of centers) {
    for (const c of centers) {
      // Skip only a center that sits on a finder. Timing is overwritten on purpose.
      const onFinder =
        (r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8);
      if (onFinder) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          mark(r + dr, c + dc, dark ? 1 : 0);
        }
      }
    }
  }
  mark(size - 8, 8, 1);
  // Format bits sit on row 8 and column 8, outside the finder boxes. Reserve them
  // before the data is written, or those data bits are painted over and a camera
  // cannot read the code. Typing the secret still works, because it skips the picture.
  for (const [r, c] of formatSpots(size)) {
    reserved[r]![c] = true;
    fn[r]![c] = true;
    if (modules[r]![c] === -1) modules[r]![c] = 0;
  }
  const stream = bits(data);
  let i = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (reserved[row]![c]) continue;
        modules[row]![c] = stream[i++] ?? 0;
        reserved[row]![c] = true;
      }
    }
    upward = !upward;
  }
  return mask0(modules, fn);
}

/**
 * Where the 15 format bits are drawn. Bit 0 is the least significant bit.
 * The vertical copy starts at the top. The horizontal copy starts at the right edge.
 */
function formatSpots(size: number): [number, number][] {
  const spots: [number, number][] = [];
  for (let i = 0; i < 15; i++) {
    if (i < 6) spots.push([i, 8]);
    else if (i < 8) spots.push([i + 1, 8]);
    else spots.push([size - 15 + i, 8]);
    if (i < 8) spots.push([8, size - i - 1]);
    else if (i < 9) spots.push([8, 15 - i]);
    else spots.push([8, 15 - i - 1]);
  }
  return spots;
}

function mask0(modules: number[][], fn: boolean[][]): number[][] {
  const size = modules.length;
  const out = modules.map((row) => row.slice());
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (fn[r]![c]) continue;
      if ((r + c) % 2 === 0) out[r]![c] = out[r]![c]! ^ 1;
    }
  }
  // Bit 0 is the least significant format bit. A camera reads this exact order.
  const bits = formatBits();
  for (let i = 0; i < 15; i++) {
    const bit = bits[i]!;
    if (i < 6) out[i]![8] = bit;
    else if (i < 8) out[i + 1]![8] = bit;
    else out[size - 15 + i]![8] = bit;
    if (i < 8) out[8]![size - i - 1] = bit;
    else if (i < 9) out[8]![15 - i] = bit;
    else out[8]![15 - i - 1] = bit;
  }
  out[size - 8]![8] = 1;
  return out;
}

/** 15 format bits for level L, mask 0. Index 0 is the least significant bit. */
function formatBits(): number[] {
  let data = 0b01000;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) if ((rem >> (i + 10)) & 1) rem ^= 0x537 << i;
  const coded = ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
  const bits: number[] = [];
  for (let i = 0; i < 15; i++) bits.push((coded >> i) & 1);
  return bits;
}

function codewords(text: string): { version: number; bytes: number[] } {
  for (let version = 1; version <= ECC_L.length; version++) {
    const spec = ECC_L[version - 1]!;
    const header = 4 + 8;
    const payload = new TextEncoder().encode(text).length;
    if (header + payload * 8 > spec.data * 8) continue;
    const data = dataBytes(text, spec.data);
    const per = spec.data / spec.blocks;
    const blocks: number[][] = [];
    for (let b = 0; b < spec.blocks; b++) blocks.push(data.slice(b * per, (b + 1) * per));
    const eccs = blocks.map((block) => eccBytes(block, spec.ecc));
    const out: number[] = [];
    for (let i = 0; i < per; i++) for (const block of blocks) out.push(block[i]!);
    for (let i = 0; i < spec.ecc; i++) for (const block of eccs) out.push(block[i]!);
    return { version, bytes: out };
  }
  throw new Error('too long for a QR code');
}

/** Dark modules of the QR, row by row. Empty when the text does not fit. */
export function qrModules(text: string): number[][] {
  try {
    const built = codewords(text);
    return place(built.version, built.bytes);
  } catch {
    return [];
  }
}

/** An SVG QR of `text`, or an empty string when the text does not fit. */
export function qrSvg(text: string): string {
  const modules = qrModules(text);
  if (modules.length === 0) return '';
  const size = modules.length;
  const cell = 4;
  const quiet = 4;
  const dim = (size + quiet * 2) * cell;
  let rects = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!modules[r]![c]) continue;
      rects += `<rect x="${(c + quiet) * cell}" y="${(r + quiet) * cell}" width="${cell}" height="${cell}" fill="#000"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/>${rects}</svg>`;
}
