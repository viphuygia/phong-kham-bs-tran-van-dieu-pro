import crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Tạo khóa bí mật TOTP chuẩn Base32 (160-bit / 20 bytes)
 */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/**
 * Tạo URI otpauth:// chuẩn để quét bằng Google Authenticator / Authy / Apple Passwords
 */
export function buildTotpOtpAuthUri(params: {
  secret: string;
  accountName: string;
  issuer?: string;
}): string {
  const issuer = params.issuer || 'PK BS. Trần Văn Diệu';
  const label = encodeURIComponent(`${issuer}:${params.accountName}`);
  const query = new URLSearchParams({
    secret: params.secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/**
 * Sinh mã TOTP 6 chữ số theo RFC 6238 (chu kỳ 30 giây)
 */
export function generateTotpCode(secret: string, counter?: number): string {
  const key = base32Decode(secret);
  const step = counter !== undefined ? counter : Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step), 0);

  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 1_000_000;
  return String(otp).padStart(6, '0');
}

/**
 * Xác thực mã TOTP 6 chữ số (so sánh timing-safe, cho phép lệch ±1 khung 30s)
 */
export function verifyTotpCode(secret: string, inputCode: string, window: number = 1): boolean {
  const cleaned = String(inputCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned) || !secret) return false;

  const currentStep = Math.floor(Date.now() / 1000 / 30);
  const inputBuf = Buffer.from(cleaned, 'utf-8');

  for (let delta = -window; delta <= window; delta++) {
    const candidate = generateTotpCode(secret, currentStep + delta);
    const candidateBuf = Buffer.from(candidate, 'utf-8');
    if (
      candidateBuf.length === inputBuf.length &&
      crypto.timingSafeEqual(candidateBuf, inputBuf)
    ) {
      return true;
    }
  }
  return false;
}
