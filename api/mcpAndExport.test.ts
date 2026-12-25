import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toUtf8BomCsv,
  toExcelSpreadsheetMl,
  encryptExportBundle,
  decryptExportBundle,
  buildDatasetExport,
} from './exportService.js';
import {
  handleMcpJsonRpc,
  MCP_PROTOCOL_VERSION,
  MCP_TOOLS,
} from './mcpService.js';
import { dbService } from './databaseService.js';

test('exportService generates valid UTF-8 BOM CSV with RFC 4180 escaping', () => {
  const csv = toUtf8BomCsv(['Họ tên', 'Ghi chú'], [['Nguyễn, Văn A', 'Dùng "sau ăn"\n2 lần']]);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
  assert.ok(csv.includes('"Nguyễn, Văn A"'));
  assert.ok(csv.includes('"Dùng ""sau ăn""\n2 lần"'));
});

test('exportService generates valid multi-sheet Excel SpreadsheetML XML', () => {
  const xml = toExcelSpreadsheetMl([
    { name: 'BenhNhan/1', headers: ['Tên', 'Tuổi'], rows: [['Trần <B>', 42]] },
    { name: 'DoanhThu', headers: ['Ngày', 'Tiền'], rows: [['2026-12-25', 500000]] },
  ]);
  assert.ok(xml.includes('<?mso-application progid="Excel.Sheet"?>'));
  assert.ok(xml.includes('ss:Name="BenhNhan 1"'));
  assert.ok(xml.includes('Trần &lt;B&gt;'));
  assert.ok(xml.includes('<Data ss:Type="Number">500000</Data>'));
});

test('exportService encryptExportBundle & decryptExportBundle round-trip and reject wrong passphrase', () => {
  const sample = { clinic: 'BS. Trần Văn Diệu', patients: [{ id: 'p1', name: 'Test' }] };
  const bundle = encryptExportBundle(sample, 'MatKhauManh@2026!');
  assert.equal(bundle.format, 'CLINIC_ENC_V1');
  assert.equal(bundle.cipher, 'AES-256-GCM');

  const decoded = decryptExportBundle(bundle, 'MatKhauManh@2026!');
  assert.deepEqual(decoded, sample);

  assert.throws(() => decryptExportBundle(bundle, 'SaiMatKhau123!'));
  assert.throws(() => encryptExportBundle(sample, '123'));
});

test('exportService buildDatasetExport strips sensitive secrets from iot_camera export', async () => {
  const result = await buildDatasetExport('iot_camera', 'json');
  assert.ok(result.filename.endsWith('.json'));
  const parsed = JSON.parse(result.content);
  for (const cam of parsed.cameras || []) {
    assert.equal(cam.password, undefined, 'Camera password must be redacted');
  }
  assert.equal(parsed.tuya?.accessSecret, undefined, 'Tuya secret must not leak');
  assert.equal(parsed.homeAssistant?.token, undefined, 'Home Assistant token must not leak');
});

test('databaseService MCP API key lifecycle: create, verify, increment count and revoke', () => {
  const created = dbService.createMcpApiKey({
    name: 'UnitTest Gemini CLI',
    scope: 'read_only',
    maskPii: true,
    lanOnly: true,
  });

  assert.ok(created.rawKey.startsWith('pk_mcp_'));
  assert.equal(created.scope, 'read_only');
  assert.equal(created.maskPii, true);
  assert.equal(created.lanOnly, true);

  const verified = dbService.verifyMcpApiKey(created.rawKey);
  assert.ok(verified);
  assert.equal(verified!.id, created.id);
  assert.equal(verified!.scope, 'read_only');

  const listed = dbService.listMcpApiKeys();
  const row = listed.find((k) => k.id === created.id);
  assert.ok(row);
  assert.equal((row as any).key_hash, undefined, 'key_hash must never be returned');
  assert.ok(row!.requestCount >= 1);

  assert.equal(dbService.revokeMcpApiKey(created.id), true);
  assert.equal(dbService.verifyMcpApiKey(created.rawKey), null);
});

test('mcpService handles initialize, tools/list, tools/call, maskPii, scope enforcement and resources/read', async () => {
  const readOnlyCtx = {
    keyId: 'test-ro',
    keyName: 'Test RO',
    scope: 'read_only' as const,
    maskPii: true,
  };

  const init = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' }, readOnlyCtx);
  assert.equal((init?.result as any)?.protocolVersion, MCP_PROTOCOL_VERSION);

  const notif = await handleMcpJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, readOnlyCtx);
  assert.equal(notif, null);

  const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, readOnlyCtx);
  assert.equal((list?.result as any)?.tools?.length, MCP_TOOLS.length);
  assert.equal(MCP_TOOLS.length, 10);

  const overview = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'clinic_get_overview', arguments: {} } },
    readOnlyCtx
  );
  const overviewData = JSON.parse((overview?.result as any)?.content?.[0]?.text || '{}');
  assert.ok(typeof overviewData.drugsCount === 'number');

  const drugs = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'clinic_search_drugs', arguments: { query: 'paracetamol', limit: 5 } },
    },
    readOnlyCtx
  );
  const drugsData = JSON.parse((drugs?.result as any)?.content?.[0]?.text || '{}');
  assert.ok(Array.isArray(drugsData.drugs));

  const patientsMasked = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'clinic_search_patients', arguments: { limit: 5 } },
    },
    readOnlyCtx
  );
  const maskedPayload = JSON.parse((patientsMasked?.result as any)?.content?.[0]?.text || '{}');
  assert.equal(maskedPayload.maskPii, true);
  for (const p of maskedPayload.patients || []) {
    if (p.phone) assert.ok(p.phone.includes('***'), 'Phone must be masked when maskPii=true');
  }

  const safety = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'clinic_check_drug_safety',
        arguments: {
          medications: [{ name: 'Concor 5mg', activeIngredient: 'Bisoprolol' }],
          pulse: 45,
        },
      },
    },
    readOnlyCtx
  );
  const safetyData = JSON.parse((safety?.result as any)?.content?.[0]?.text || '{}');
  assert.ok(safetyData.alertsCount > 0, 'Should detect bradycardia + beta blocker alert');

  const blockedToggle = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'clinic_toggle_iot_device', arguments: { deviceId: 'iot_light_exam' } },
    },
    readOnlyCtx
  );
  assert.equal((blockedToggle?.result as any)?.isError, true, 'read_only key must block IoT toggle');

  const resInfo = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'clinic://info' } },
    readOnlyCtx
  );
  const infoText = (resInfo?.result as any)?.contents?.[0]?.text || '';
  assert.ok(infoText.includes('licenseNumber'));
});
