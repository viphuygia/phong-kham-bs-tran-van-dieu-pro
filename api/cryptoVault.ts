import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';

let cachedKey: Buffer | null = null;

function resolveVaultKey(): Buffer {
  if (cachedKey) return cachedKey;

  const envKey = process.env.VAULT_ENCRYPTION_KEY?.trim();
  if (envKey && /^[0-9a-fA-F]{64}$/.test(envKey)) {
    cachedKey = Buffer.from(envKey, 'hex');
    return cachedKey;
  }

  const dataDir = process.env.VERCEL ? '/tmp/server_data' : path.resolve(process.cwd(), 'server_data');
  const keyFile = path.join(dataDir, '.vault_key');

  try {
    if (fs.existsSync(keyFile)) {
      const raw = fs.readFileSync(keyFile, 'utf-8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(raw)) {
        cachedKey = Buffer.from(raw, 'hex');
        return cachedKey;
      }
    }
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, generated.toString('hex'), { encoding: 'utf-8', mode: 0o600 });
    cachedKey = generated;
    return cachedKey;
  } catch (err) {
    console.warn('[CryptoVault] Fallback ephemeral vault key:', err);
    cachedKey = crypto.randomBytes(32);
    return cachedKey;
  }
}

/**
 * Mã hóa chuỗi bí mật bằng AES-256-GCM (kèm IV ngẫu nhiên 12-byte và Auth Tag 16-byte)
 */
export function encryptSecret(plainText: string): string {
  if (!plainText) return '';
  if (plainText.startsWith(PREFIX)) return plainText;

  const key = resolveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf-8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Giải mã chuỗi AES-256-GCM (tương thích ngược với plaintext cũ chưa mã hóa)
 */
export function decryptSecret(storedValue: string): string {
  if (!storedValue) return '';
  if (!storedValue.startsWith(PREFIX)) {
    return storedValue;
  }

  const parts = storedValue.slice(PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Dữ liệu mã hóa AES-256-GCM không hợp lệ.');
  }

  const [ivHex, tagHex, dataHex] = parts;
  const key = resolveVaultKey();
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const ciphertext = Buffer.from(dataHex, 'hex');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf-8');
}
