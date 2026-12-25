import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dbService } from './databaseService.js';

test('createHotBackup creates valid SQLite backup and listBackups returns it', async () => {
  const backup = await dbService.createHotBackup('unit-test');
  assert.match(backup.filename, /^clinic-[0-9TZ_-]+\.sqlite$/);
  assert.ok(backup.sizeBytes > 0);

  const list = dbService.listBackups();
  assert.ok(list.some((item) => item.filename === backup.filename));

  const validPath = dbService.getBackupFilePath(backup.filename);
  assert.ok(validPath && fs.existsSync(validPath));

  // Dọn dẹp file backup tạm của test
  if (validPath) {
    fs.unlinkSync(validPath);
  }
});

test('getBackupFilePath blocks path traversal attempts strictly', () => {
  assert.equal(dbService.getBackupFilePath('../clinic.sqlite'), null);
  assert.equal(dbService.getBackupFilePath('..\\clinic.sqlite'), null);
  assert.equal(dbService.getBackupFilePath('clinic-2026.sqlite/../../.env'), null);
  assert.equal(dbService.getBackupFilePath('arbitrary.txt'), null);
});
