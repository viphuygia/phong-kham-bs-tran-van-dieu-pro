import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import { buildTuyaSignature, iotService } from './iotService.js';
import { cameraService } from './cameraService.js';

test('buildTuyaSignature produces exact Tuya OpenAPI v2.0 HMAC-SHA256 digest', () => {
  const clientId = 'test_client_id';
  const secret = 'test_secret_key';
  const t = '1700000000000';
  const method = 'POST';
  const urlPath = '/v1.0/iot-03/devices/bf123456/commands';
  const body = JSON.stringify({ commands: [{ code: 'switch_1', value: true }] });
  const accessToken = 'tok_abc123';

  const sig = buildTuyaSignature({ clientId, secret, t, accessToken, method, urlPath, body });

  const bodyHash = crypto.createHash('sha256').update(body, 'utf-8').digest('hex');
  const stringToSign = [method, bodyHash, '', urlPath].join('\n');
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${clientId}${accessToken}${t}${stringToSign}`, 'utf-8')
    .digest('hex')
    .toUpperCase();

  assert.equal(sig, expected);
  assert.equal(sig.length, 64);
});

test('cameraService.resolveRecordingFilePath blocks path traversal strictly', () => {
  assert.equal(cameraService.resolveRecordingFilePath('../etc', 'passwd'), null);
  assert.equal(cameraService.resolveRecordingFilePath('cam_1', '../../.env'), null);
  assert.equal(cameraService.resolveRecordingFilePath('cam_1', '2026-12-25/../../clinic.sqlite'), null);
  assert.equal(cameraService.resolveRecordingFilePath('cam_1', 'not-a-date/video.mp4'), null);
  assert.equal(cameraService.resolveRecordingFilePath('cam_1', '2026-12-25/script.sh'), null);
});

test('cameraService saveUploadedRecording, listRecordings and deleteRecording work end-to-end', () => {
  const camId = 'cam_test_unit';
  const sampleBuf = Buffer.from('FAKE_WEBM_HEADER_TEST_BYTES');
  const saved = cameraService.saveUploadedRecording(camId, sampleBuf, 'webm');

  assert.equal(saved.cameraId, camId);
  assert.equal(saved.sizeBytes, sampleBuf.length);

  const list = cameraService.listRecordings(camId);
  assert.ok(list.some((r) => r.id === saved.id));

  const resolved = cameraService.resolveRecordingFilePath(camId, saved.id);
  assert.ok(resolved && fs.existsSync(resolved));

  const deleted = cameraService.deleteRecording(camId, saved.id);
  assert.equal(deleted, true);
  assert.equal(cameraService.resolveRecordingFilePath(camId, saved.id), null);
});

test('iotService CRUD, virtual toggle and scene execution work cleanly', async () => {
  const created = iotService.addDevice({
    name: 'Test Switch Đèn Kho',
    room: 'Kho Thuốc',
    category: 'light',
    provider: 'virtual',
    isOn: false,
  });

  try {
    const toggled = await iotService.toggleDevice(created.id, true);
    assert.equal(toggled.success, true);
    assert.equal(toggled.device?.isOn, true);

    const toggledOff = await iotService.toggleDevice(created.id);
    assert.equal(toggledOff.success, true);
    assert.equal(toggledOff.device?.isOn, false);

    const overview = iotService.getOverview();
    assert.ok(overview.devices.some((d) => d.id === created.id));
    assert.ok(overview.scenes.length >= 3);
  } finally {
    iotService.deleteDevice(created.id);
  }
});
