import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptSecret, decryptSecret } from './cryptoVault.js';
import {
  generateTotpSecret,
  buildTotpOtpAuthUri,
  generateTotpCode,
  verifyTotpCode,
} from './totpService.js';
import { dbService } from './databaseService.js';

test('cryptoVault AES-256-GCM round-trip, random IV, tamper detection and plaintext fallback', () => {
  const plain = 'tuya_secret_super_sensitive_2026!';
  const c1 = encryptSecret(plain);
  const c2 = encryptSecret(plain);

  assert.ok(c1.startsWith('enc:v1:'));
  assert.ok(c2.startsWith('enc:v1:'));
  assert.notEqual(c1, c2, 'Random IV must produce distinct ciphertexts');
  assert.equal(encryptSecret(c1), c1, 'Encrypting an already-encrypted value must be idempotent');

  assert.equal(decryptSecret(c1), plain);
  assert.equal(decryptSecret(c2), plain);

  // Legacy plaintext compatibility
  assert.equal(decryptSecret('legacy_plain_value'), 'legacy_plain_value');
  assert.equal(encryptSecret(''), '');
  assert.equal(decryptSecret(''), '');

  // Tamper detection (auth tag verification)
  const parts = c1.split(':');
  const tamperedTag = parts[3].slice(0, -2) + (parts[3].endsWith('00') ? 'ff' : '00');
  const tampered = [parts[0], parts[1], parts[2], tamperedTag, parts[4]].join(':');
  assert.throws(() => decryptSecret(tampered));
});

test('totpService RFC 6238 secret generation, otpauth URI and timing-safe verification', () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 26 && /^[A-Z2-7]+$/.test(secret));

  const uri = buildTotpOtpAuthUri({
    secret,
    accountName: 'bs.dieu@phongkham.vn',
    issuer: 'PK BS. Trần Văn Diệu',
  });
  assert.ok(uri.startsWith('otpauth://totp/'));
  assert.ok(uri.includes(`secret=${secret}`));
  assert.ok(uri.includes('digits=6'));
  assert.ok(uri.includes('period=30'));

  const code = generateTotpCode(secret);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code), true);
  assert.equal(verifyTotpCode(secret, `${code.slice(0, 3)} ${code.slice(3)}`), true);

  const wrongCode = code === '000000' ? '111111' : '000000';
  assert.equal(verifyTotpCode(secret, wrongCode, 0), false);
  assert.equal(verifyTotpCode(secret, 'abc123'), false);
  assert.equal(verifyTotpCode(secret, '12345'), false);
});

test('databaseService active_sessions supports create, validate, revoke and revokeOtherSessions', () => {
  const testEmail = `session-test-${crypto.randomBytes(4).toString('hex')}@local.test`;
  const jti1 = `jti-test-1-${crypto.randomUUID()}`;
  const jti2 = `jti-test-2-${crypto.randomUUID()}`;
  const jti3 = `jti-test-3-${crypto.randomUUID()}`;

  try {
    dbService.createSession({
      jti: jti1,
      email: testEmail,
      role: 'SUPER_ADMIN',
      ip: '127.0.0.1',
      userAgent: 'UnitTestAgent/1.0',
      expiresInSec: 3600,
    });
    dbService.createSession({
      jti: jti2,
      email: testEmail,
      role: 'SUPER_ADMIN',
      ip: '192.168.0.10',
      userAgent: 'UnitTestAgent/2.0',
      expiresInSec: 3600,
    });
    dbService.createSession({
      jti: jti3,
      email: testEmail,
      role: 'SUPER_ADMIN',
      ip: '192.168.0.11',
      userAgent: 'UnitTestAgent/3.0',
      expiresInSec: 3600,
    });

    assert.equal(dbService.isSessionActive(jti1), true);
    assert.equal(dbService.isSessionActive('jti-does-not-exist'), false);

    const active = dbService.listActiveSessions(testEmail);
    assert.equal(active.length, 3);

    // Revoke single session
    assert.equal(dbService.revokeSession(jti2), true);
    assert.equal(dbService.isSessionActive(jti2), false);
    assert.equal(dbService.isSessionActive(jti1), true);

    // Revoke all other sessions keeping jti1
    const revokedCount = dbService.revokeOtherSessions(testEmail, jti1);
    assert.equal(revokedCount, 1);
    assert.equal(dbService.isSessionActive(jti3), false);
    assert.equal(dbService.isSessionActive(jti1), true);
  } finally {
    dbService.revokeSession(jti1);
    dbService.revokeSession(jti2);
    dbService.revokeSession(jti3);
  }
});
