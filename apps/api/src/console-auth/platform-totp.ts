import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** RFC 4648 base32, no padding. */
export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/=+$/g, '').replace(/\s/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const idx = BASE32.indexOf(char);
    if (idx < 0) throw new Error('secret');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 6-digit TOTP (HMAC-SHA1, 30 second step) at `atMs`. */
export function totpCode(secret: Buffer, atMs: number, stepSeconds = 30): string {
  const counter = Math.floor(atMs / 1000 / stepSeconds);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', secret).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const bin =
    ((hmac[offset]! & 0x7f) << 24) |
    (hmac[offset + 1]! << 16) |
    (hmac[offset + 2]! << 8) |
    hmac[offset + 3]!;
  return String(bin % 1_000_000).padStart(6, '0');
}

/** Accepts the current step and one step either side. */
export function totpMatches(secret: Buffer, code: string, atMs: number): boolean {
  const digits = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(digits)) return false;
  const given = Buffer.from(digits);
  for (const delta of [-1, 0, 1]) {
    const expected = Buffer.from(totpCode(secret, atMs + delta * 30_000));
    if (timingSafeEqual(given, expected)) return true;
  }
  return false;
}

export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function otpauthUrl(name: string, secret: string): string {
  const label = encodeURIComponent(`Doqto:${name}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=Doqto&algorithm=SHA1&digits=6&period=30`;
}

export function newRecoveryCode(): string {
  let raw = '';
  for (let i = 0; i < 8; i++) raw += RECOVERY[randomInt(0, RECOVERY.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export function normalizeRecovery(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

export function hashRecovery(code: string): string {
  return createHash('sha256').update(normalizeRecovery(code)).digest('hex');
}

export function needsAuthenticator(roles: readonly string[]): boolean {
  return roles.includes('super_admin') || roles.includes('finance');
}
