import crypto from 'crypto';
import { dbService } from './databaseService.js';
import { iotService } from './iotService.js';
import { cameraService } from './cameraService.js';

export type ExportDatasetType =
  | 'patients'
  | 'prescriptions'
  | 'pharmacy'
  | 'revenue'
  | 'audit_logs'
  | 'iot_camera'
  | 'all';

export type ExportFormat = 'csv' | 'xls' | 'json';

export interface ExportSheet {
  name: string;
  headers: string[];
  rows: Array<Array<unknown>>;
}

export interface EncryptedExportBundle {
  format: 'CLINIC_ENC_V1';
  kdf: 'PBKDF2-SHA256-120000';
  cipher: 'AES-256-GCM';
  createdAt: string;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

const PBKDF2_ITERATIONS = 120_000;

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
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Xuất bảng dữ liệu sang CSV chuẩn RFC 4180 có UTF-8 BOM (mở tiếng Việt chuẩn trong Excel)
 */
export function toUtf8BomCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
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

/**
 * Xuất nhiều sheet sang Excel 2003 XML SpreadsheetML (.xls) — không phụ thuộc thư viện ngoài
 */
export function toExcelSpreadsheetMl(sheets: ExportSheet[]): string {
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
              const type = isNum ? 'Number' : 'String';
              const text = isNum ? String(val) : escapeXml(val);
              return `<Cell><Data ss:Type="${type}">${text}</Data></Cell>`;
            })
            .join('');
          return `<Row>${cells}</Row>`;
        })
        .join('\n');

      return `<Worksheet ss:Name="${safeName}">
  <Table>
    <Row>${headerCells}</Row>
    ${rowsXml}
  </Table>
</Worksheet>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Font ss:FontName="Arial" ss:Size="10"/>
    </Style>
    <Style ss:ID="Header">
      <Font ss:FontName="Arial" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#047857" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  ${worksheetsXml}
</Workbook>`;
}

/**
 * Mã hóa toàn bộ dữ liệu xuất khẩu bằng PBKDF2-SHA256 + AES-256-GCM
 */
export function encryptExportBundle(payload: unknown, passphrase: string): EncryptedExportBundle {
  const pwd = String(passphrase || '');
  if (pwd.length < 8) {
    throw new Error('Mật khẩu mã hóa bản sao lưu phải có ít nhất 8 ký tự.');
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(pwd, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf-8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    format: 'CLINIC_ENC_V1',
    kdf: 'PBKDF2-SHA256-120000',
    cipher: 'AES-256-GCM',
    createdAt: new Date().toISOString(),
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
}

/**
 * Giải mã gói sao lưu CLINIC_ENC_V1
 */
export function decryptExportBundle(bundle: any, passphrase: string): unknown {
  if (!bundle || bundle.format !== 'CLINIC_ENC_V1') {
    throw new Error('Định dạng file sao lưu mã hóa không hợp lệ.');
  }
  const pwd = String(passphrase || '');
  if (!pwd) {
    throw new Error('Vui lòng nhập mật khẩu giải mã.');
  }

  try {
    const salt = Buffer.from(String(bundle.salt || ''), 'hex');
    const iv = Buffer.from(String(bundle.iv || ''), 'hex');
    const tag = Buffer.from(String(bundle.tag || ''), 'hex');
    const ciphertext = Buffer.from(String(bundle.ciphertext || ''), 'hex');

    const key = crypto.pbkdf2Sync(pwd, salt, PBKDF2_ITERATIONS, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf-8'));
  } catch {
    throw new Error('Mật khẩu giải mã không chính xác hoặc file đã bị chỉnh sửa.');
  }
}

function redactCamerasAndIot() {
  const cameras = cameraService.getCameras().map((cam) => {
    const { password: _pw, ...safeCam } = cam as any;
    return { ...safeCam, hasPassword: Boolean(_pw) };
  });
  const storageSettings = cameraService.getStorageSettings();
  const iotOverview = iotService.getOverview();
  return {
    exportedAt: new Date().toISOString(),
    note: 'Tất cả mật khẩu Camera, Tuya AccessSecret và Home Assistant Token đã được khử sạch để đảm bảo bảo mật.',
    cameraStorage: storageSettings,
    cameras,
    iotDevices: iotOverview.devices,
    iotScenes: iotOverview.scenes,
    iotProvidersConfigured: {
      tuyaConfigured: Boolean(iotOverview.credentialsStatus?.tuyaConfigured),
      homeAssistantConfigured: Boolean(iotOverview.credentialsStatus?.haConfigured),
    },
  };
}

function buildPatientsSheet(patients: any[]): ExportSheet {
  return {
    name: 'BenhNhan',
    headers: [
      'Mã BN',
      'Họ và Tên',
      'Năm sinh / Ngày sinh',
      'Giới tính',
      'Số điện thoại',
      'CCCD (12 số)',
      'Thẻ BHYT',
      'Địa chỉ',
      'Tiền sử bệnh nền',
      'Dị ứng thuốc',
    ],
    rows: patients.map((p) => [
      p.patientCode || p.id || '',
      p.fullName || '',
      p.dateOfBirth || p.birthYear || '',
      p.gender || '',
      p.phone || '',
      p.nationalId || '',
      p.healthInsuranceNumber || '',
      p.address || '',
      Array.isArray(p.chronicConditions) ? p.chronicConditions.join('; ') : p.chronicConditions || '',
      Array.isArray(p.allergies) ? p.allergies.join('; ') : p.allergies || '',
    ]),
  };
}

function buildPrescriptionsSheet(prescriptions: any[]): ExportSheet {
  return {
    name: 'ToaThuoc',
    headers: [
      'Mã Toa',
      'Ngày khám',
      'Mã BN',
      'Tên Bệnh Nhân',
      'Chẩn đoán',
      'Mã ICD-10',
      'Danh sách thuốc',
      'Số ngày dùng',
      'Tổng tiền (VNĐ)',
      'Ngày tái khám',
      'Ghi chú bác sĩ',
    ],
    rows: prescriptions.map((rx) => {
      const meds = Array.isArray(rx.medications)
        ? rx.medications.map((m: any) => `${m.name || ''} (${m.quantity || m.totalQuantity || ''} ${m.unit || ''})`).join('; ')
        : '';
      return [
        rx.prescriptionCode || rx.id || '',
        rx.examinationDate || rx.createdAt || '',
        rx.patientId || '',
        rx.patientName || '',
        rx.diagnosis || '',
        rx.icd10Code || '',
        meds,
        Number(rx.durationDays || 0),
        Number(rx.totalAmount || rx.totalFee || rx.consultationFee || 0),
        rx.followUpDate || '',
        rx.doctorNote || rx.advice || '',
      ];
    }),
  };
}

function buildPharmacySheet(catalog: any[]): ExportSheet {
  return {
    name: 'KhoThuoc',
    headers: [
      'Mã thuốc',
      'Tên biệt dược',
      'Hoạt chất',
      'Hàm lượng',
      'Dạng bào chế',
      'Đơn vị',
      'Nhóm chuyên khoa',
      'Số đăng ký',
      'Giá tham khảo (VNĐ)',
      'Tồn kho',
      'Cảnh báo lâm sàng',
    ],
    rows: catalog.map((d) => [
      d.id || '',
      d.name || '',
      d.activeIngredient || '',
      d.strength || '',
      d.form || '',
      d.unit || '',
      d.category || '',
      d.registrationNumber || '',
      Number(d.price || d.unitPrice || 0),
      Number(d.stock ?? d.stockQuantity ?? 0),
      d.warningNote || '',
    ]),
  };
}

function buildRevenueSheet(prescriptions: any[]): ExportSheet {
  const byDate = new Map<string, { count: number; total: number; medsCount: number }>();
  for (const rx of prescriptions) {
    const dateKey = String(rx.examinationDate || rx.createdAt || '').slice(0, 10) || 'Không rõ';
    const cur = byDate.get(dateKey) || { count: 0, total: 0, medsCount: 0 };
    cur.count += 1;
    cur.total += Number(rx.totalAmount || rx.totalFee || rx.consultationFee || 0);
    cur.medsCount += Array.isArray(rx.medications) ? rx.medications.length : 0;
    byDate.set(dateKey, cur);
  }
  const rows = Array.from(byDate.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, stats]) => [date, stats.count, stats.medsCount, stats.total]);

  return {
    name: 'DoanhThu',
    headers: ['Ngày', 'Số lượt khám / toa', 'Tổng số khoản thuốc', 'Doanh thu (VNĐ)'],
    rows,
  };
}

function buildAuditLogsSheet(logs: any[]): ExportSheet {
  return {
    name: 'NhatKyAnNinh',
    headers: ['Thời gian', 'Hành động', 'Trạng thái', 'IP', 'User-Agent', 'Chi tiết'],
    rows: logs.map((l) => [
      l.timestamp || '',
      l.action || '',
      l.status || '',
      l.ip || '',
      l.userAgent || '',
      JSON.stringify(l.details || {}),
    ]),
  };
}

function buildIotCameraSheet(safeData: ReturnType<typeof redactCamerasAndIot>): ExportSheet {
  const rows: Array<Array<unknown>> = [];
  for (const c of safeData.cameras) {
    rows.push(['Camera', c.id, c.name, c.room || '', c.protocol || '', c.enabled ? 'BẬT' : 'TẮT']);
  }
  for (const d of safeData.iotDevices) {
    rows.push(['IoT Switch', d.id, d.name, d.room || '', d.provider || '', d.isOn ? 'BẬT' : 'TẮT']);
  }
  return {
    name: 'CameraVaIoT',
    headers: ['Loại', 'ID', 'Tên thiết bị', 'Khu vực', 'Giao thức / Nền tảng', 'Trạng thái'],
    rows,
  };
}

export async function collectClinicExportPayload() {
  const { data } = await dbService.getClinicData();
  const auditLogs = await dbService.getRecentAuditLogs(2000);
  const iotCamera = redactCamerasAndIot();
  return {
    exportedAt: new Date().toISOString(),
    system: 'Phòng Khám Nội Tổng Quát BS. Trần Văn Diệu v2.5 Pro',
    clinicInfo: data?.clinicInfo || {},
    patients: Array.isArray(data?.patients) ? (data!.patients as any[]) : [],
    prescriptions: Array.isArray(data?.prescriptions) ? (data!.prescriptions as any[]) : [],
    pharmacyCatalog: Array.isArray(data?.pharmacyCatalog) ? (data!.pharmacyCatalog as any[]) : [],
    auditLogs,
    iotCamera,
  };
}

export async function buildDatasetExport(
  type: ExportDatasetType,
  format: ExportFormat
): Promise<{ filename: string; contentType: string; content: string }> {
  const stamp = new Date().toISOString().slice(0, 10);
  const payload = await collectClinicExportPayload();

  if (type === 'all') {
    if (format === 'xls') {
      const sheets = [
        buildPatientsSheet(payload.patients),
        buildPrescriptionsSheet(payload.prescriptions),
        buildPharmacySheet(payload.pharmacyCatalog),
        buildRevenueSheet(payload.prescriptions),
        buildAuditLogsSheet(payload.auditLogs),
        buildIotCameraSheet(payload.iotCamera),
      ];
      return {
        filename: `PhongKham_BS_Dieu_ToanBo_${stamp}.xls`,
        contentType: 'application/vnd.ms-excel; charset=utf-8',
        content: toExcelSpreadsheetMl(sheets),
      };
    }
    if (format === 'csv') {
      const rev = buildRevenueSheet(payload.prescriptions);
      return {
        filename: `PhongKham_BS_Dieu_TongHop_${stamp}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: toUtf8BomCsv(rev.headers, rev.rows),
      };
    }
    return {
      filename: `PhongKham_BS_Dieu_ToanBo_${stamp}.json`,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify(payload, null, 2),
    };
  }

  let sheet: ExportSheet;
  let jsonData: unknown;
  switch (type) {
    case 'patients':
      sheet = buildPatientsSheet(payload.patients);
      jsonData = payload.patients;
      break;
    case 'prescriptions':
      sheet = buildPrescriptionsSheet(payload.prescriptions);
      jsonData = payload.prescriptions;
      break;
    case 'pharmacy':
      sheet = buildPharmacySheet(payload.pharmacyCatalog);
      jsonData = payload.pharmacyCatalog;
      break;
    case 'revenue':
      sheet = buildRevenueSheet(payload.prescriptions);
      jsonData = sheet.rows.map(([date, count, medsCount, total]) => ({
        date,
        prescriptionsCount: count,
        medicationsCount: medsCount,
        revenueVnd: total,
      }));
      break;
    case 'audit_logs':
      sheet = buildAuditLogsSheet(payload.auditLogs);
      jsonData = payload.auditLogs;
      break;
    case 'iot_camera':
      sheet = buildIotCameraSheet(payload.iotCamera);
      jsonData = payload.iotCamera;
      break;
    default:
      throw new Error(`Loại dữ liệu xuất khẩu không được hỗ trợ: ${type}`);
  }

  if (format === 'xls') {
    return {
      filename: `PhongKham_${type}_${stamp}.xls`,
      contentType: 'application/vnd.ms-excel; charset=utf-8',
      content: toExcelSpreadsheetMl([sheet]),
    };
  }
  if (format === 'csv') {
    return {
      filename: `PhongKham_${type}_${stamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      content: toUtf8BomCsv(sheet.headers, sheet.rows),
    };
  }
  return {
    filename: `PhongKham_${type}_${stamp}.json`,
    contentType: 'application/json; charset=utf-8',
    content: JSON.stringify(jsonData, null, 2),
  };
}
