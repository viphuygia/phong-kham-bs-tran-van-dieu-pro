import test from 'node:test';
import assert from 'node:assert/strict';
import {
  signToken,
  verifyToken,
  hashPasswordWithSalt,
  verifyPasswordWithSalt,
  verifyMasterAdmin,
} from './authService.js';

test('signToken and verifyToken round-trip valid JWT payload', () => {
  const token = signToken({
    email: 'doctor@clinic.local',
    role: 'DOCTOR',
    status: 'APPROVED',
    fullName: 'BS. Diệu',
  });
  const payload = verifyToken(token);
  assert.ok(payload);
  assert.equal(payload.email, 'doctor@clinic.local');
  assert.equal(payload.role, 'DOCTOR');
  assert.equal(payload.status, 'APPROVED');
});

test('verifyToken rejects tampered signature or expired token', () => {
  const token = signToken({
    email: 'doctor@clinic.local',
    role: 'DOCTOR',
    status: 'APPROVED',
  });
  const parts = token.split('.');
  const tampered = `${parts[0]}.${parts[1]}.tampered_sig`;
  assert.equal(verifyToken(tampered), null);

  const expiredToken = signToken(
    {
      email: 'doctor@clinic.local',
      role: 'DOCTOR',
      status: 'APPROVED',
    },
    -10
  );
  assert.equal(verifyToken(expiredToken), null);
});

test('hashPasswordWithSalt and verifyPasswordWithSalt validate PBKDF2 hashes securely', () => {
  const hash = hashPasswordWithSalt('ClinicSecurePass#2026');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPasswordWithSalt('ClinicSecurePass#2026', hash), true);
  assert.equal(verifyPasswordWithSalt('WrongPassword!', hash), false);
});

test('verifyMasterAdmin rejects unknown usernames and wrong passwords', async () => {
  const badUser = await verifyMasterAdmin('hacker@evil.com', 'DieuClinic@2026!');
  assert.equal(badUser, false);

  const badPass = await verifyMasterAdmin('admin', 'wrong-password-123');
  assert.equal(badPass, false);
});
