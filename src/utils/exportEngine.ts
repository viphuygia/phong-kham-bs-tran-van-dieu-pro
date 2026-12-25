import { getAuthHeaders } from './authClient';

export interface ClientExportSheet {
  name: string;
  headers: string[];
  rows: Array<Array<unknown>>;
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item)))
      .join('; ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function escapeCsvCell(value: unknown): string {
  const str = cellToString(value);
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function escapeXml(value: unknown): string {
  return cellToString(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet1';
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportRowsToCsv(filename: string, headers: string[], rows: Array<Array<unknown>>): void {
  const content = `\uFEFF${[
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\r\n')}`;
  downloadBlob(new Blob([content], { type: 'text/csv;charset=utf-8;' }), filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

export function exportSheetsToExcelXls(filename: string, sheets: ClientExportSheet[]): void {
  const worksheetsXml = sheets
    .map((sheet) => {
      const safeName = escapeXml(sanitizeSheetName(sheet.name));
      const headerCells = sheet.headers
        .map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
        .join('');
      const rowsXml = sheet.rows
        .map((row) => {
          const cells = row
            .map((val) => {
              const isNum = typeof val === 'number' && Number.isFinite(val);
              return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${isNum ? String(val) : escapeXml(val)}</Data></Cell>`;
            })
            .join('');
          return `<Row>${cells}</Row>`;
        })
        .join('\n');
      return `<Worksheet ss:Name="${safeName}"><Table><Row>${headerCells}</Row>${rowsXml}</Table></Worksheet>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal"><Font ss:FontName="Arial" ss:Size="10"/></Style>
    <Style ss:ID="Header"><Font ss:FontName="Arial" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#047857" ss:Pattern="Solid"/></Style>
  </Styles>
  ${worksheetsXml}
</Workbook>`;

  downloadBlob(
    new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
    filename.endsWith('.xls') ? filename : `${filename}.xls`
  );
}

export function exportObjectToJson(filename: string, data: unknown): void {
  const content = JSON.stringify(data, null, 2);
  downloadBlob(
    new Blob([content], { type: 'application/json;charset=utf-8;' }),
    filename.endsWith('.json') ? filename : `${filename}.json`
  );
}

function parseFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename="?([^"]+)"?/i);
  return match?.[1] || fallback;
}

export async function downloadServerDataset(
  type: 'patients' | 'prescriptions' | 'pharmacy' | 'revenue' | 'audit_logs' | 'iot_camera' | 'all',
  format: 'csv' | 'xls' | 'json'
): Promise<string> {
  const url =
    type === 'all'
      ? `/api/export/all?format=${encodeURIComponent(format)}`
      : `/api/export/dataset/${encodeURIComponent(type)}?format=${encodeURIComponent(format)}`;
  const res = await fetch(url, { headers: getAuthHeaders() });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Lỗi xuất dữ liệu (${res.status})`);
  }
  const filename = parseFilenameFromDisposition(res.headers.get('Content-Disposition'), `PhongKham_${type}.${format}`);
  const blob = await res.blob();
  downloadBlob(blob, filename);
  return filename;
}

export async function downloadEncryptedBackup(passphrase: string): Promise<string> {
  const res = await fetch('/api/export/encrypted', {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ passphrase }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Không thể mã hóa bản sao lưu (${res.status})`);
  }
  const filename = parseFilenameFromDisposition(
    res.headers.get('Content-Disposition'),
    `PhongKham_BS_Dieu_Encrypted.clinic.enc.json`
  );
  const blob = await res.blob();
  downloadBlob(blob, filename);
  return filename;
}

export async function downloadSqliteHotSnapshot(): Promise<string> {
  const res = await fetch('/api/export/sqlite', { headers: getAuthHeaders() });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Không thể tải snapshot SQLite (${res.status})`);
  }
  const filename = parseFilenameFromDisposition(res.headers.get('Content-Disposition'), `clinic-snapshot.sqlite`);
  const blob = await res.blob();
  downloadBlob(blob, filename);
  return filename;
}
