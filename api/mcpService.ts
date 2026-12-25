import { dbService } from './databaseService.js';
import { iotService } from './iotService.js';
import { cameraService } from './cameraService.js';
import { runComprehensiveLocalSafetyCheck } from '../src/services/offlineClinicalEngine.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export interface McpExecutionContext {
  keyId: string;
  keyName: string;
  scope: 'read_only' | 'read_write';
  maskPii: boolean;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, any>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

function normalizeVietnamese(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function maskPhone(phone: string): string {
  const digits = String(phone || '').replace(/\s+/g, '');
  if (digits.length < 7) return '***';
  return `${digits.slice(0, 3)}****${digits.slice(-3)}`;
}

function maskNationalId(id: string): string {
  const raw = String(id || '').trim();
  if (!raw) return '';
  if (raw.length <= 4) return '****';
  return `${raw.slice(0, 4)}********`;
}

function truncateAddress(address: string): string {
  const parts = String(address || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length <= 2) return parts.join(', ');
  return parts.slice(-2).join(', ');
}

export function maskPatientRecord(p: any, maskPii: boolean) {
  const base = {
    id: p.id,
    patientCode: p.patientCode || p.id,
    fullName: p.fullName || '',
    birthYear: p.birthYear || (p.dateOfBirth ? String(p.dateOfBirth).slice(0, 4) : ''),
    gender: p.gender || '',
    phone: p.phone || '',
    nationalId: p.nationalId || '',
    healthInsuranceNumber: p.healthInsuranceNumber || '',
    address: p.address || '',
    chronicConditions: p.chronicConditions || [],
    allergies: p.allergies || [],
  };

  if (!maskPii) return base;

  return {
    ...base,
    phone: base.phone ? maskPhone(base.phone) : '',
    nationalId: base.nationalId ? maskNationalId(base.nationalId) : '',
    healthInsuranceNumber: base.healthInsuranceNumber ? `${base.healthInsuranceNumber.slice(0, 4)}***` : '',
    address: base.address ? truncateAddress(base.address) : '',
    piiMasked: true,
  };
}

export const MCP_TOOLS = [
  {
    name: 'clinic_get_overview',
    description: 'Lấy tổng quan phòng khám BS. Trần Văn Diệu (số bệnh nhân, đơn thuốc, kho thuốc, camera, IoT, dung lượng SQLite).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'clinic_search_patients',
    description: 'Tìm kiếm bệnh nhân theo tên, số điện thoại, mã BN hoặc bệnh nền (tự động ẩn PII nếu khóa API bật maskPii).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Từ khóa tìm kiếm (tiếng Việt có hoặc không dấu).' },
        limit: { type: 'number', description: 'Số kết quả tối đa (mặc định 15, tối đa 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'clinic_search_prescriptions',
    description: 'Tra cứu đơn thuốc đã kê theo tên bệnh nhân, chẩn đoán ICD-10, tên thuốc hoặc khoảng ngày.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Từ khóa tìm kiếm.' },
        dateFrom: { type: 'string', description: 'Ngày bắt đầu YYYY-MM-DD.' },
        dateTo: { type: 'string', description: 'Ngày kết thúc YYYY-MM-DD.' },
        limit: { type: 'number', description: 'Số kết quả tối đa (mặc định 15, tối đa 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'clinic_search_drugs',
    description: 'Tra cứu trong kho 3.100+ biệt dược thông dụng Việt Nam theo tên thuốc, hoạt chất hoặc nhóm chuyên khoa.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Tên biệt dược hoặc hoạt chất quốc tế (INN).' },
        category: { type: 'string', description: 'Tên nhóm chuyên khoa (tùy chọn).' },
        limit: { type: 'number', description: 'Số kết quả tối đa (mặc định 20, tối đa 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'clinic_check_drug_safety',
    description: 'Chạy bộ máy cảnh báo lâm sàng 5 tầng offline (dị ứng, tương tác thuốc, bệnh nền, sinh hiệu).',
    inputSchema: {
      type: 'object',
      required: ['medications'],
      properties: {
        medications: {
          type: 'array',
          description: 'Danh sách thuốc dự kiến kê.',
          items: {
            type: 'object',
            required: ['name'],
            properties: {
              name: { type: 'string' },
              activeIngredient: { type: 'string' },
            },
          },
        },
        allergies: { type: 'array', items: { type: 'string' }, description: 'Tiền sử dị ứng.' },
        chronicConditions: { type: 'array', items: { type: 'string' }, description: 'Bệnh nền.' },
        bloodPressure: { type: 'string', description: 'Huyết áp dạng 120/80.' },
        pulse: { type: 'number', description: 'Nhịp tim (lần/phút).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'clinic_get_revenue_stats',
    description: 'Thống kê doanh thu và số lượt khám theo ngày trong N ngày gần nhất.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Số ngày cần thống kê (mặc định 30, tối đa 365).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'clinic_list_iot_devices',
    description: 'Liệt kê trạng thái các công tắc thông minh IoT (Tuya / Home Assistant / Webhook / Virtual) và các ngữ cảnh.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'clinic_list_cameras',
    description: 'Liệt kê danh sách camera an ninh phòng khám (không trả về mật khẩu) và trạng thái ghi hình/lưu trữ.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'clinic_toggle_iot_device',
    description: 'Bật/tắt một công tắc thông minh IoT (yêu cầu MCP API Key có quyền read_write).',
    inputSchema: {
      type: 'object',
      required: ['deviceId'],
      properties: {
        deviceId: { type: 'string', description: 'Mã thiết bị IoT (lấy từ clinic_list_iot_devices).' },
        state: { type: 'boolean', description: 'true = BẬT, false = TẮT (bỏ trống để đảo trạng thái).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'clinic_run_iot_scene',
    description: 'Kích hoạt một ngữ cảnh phòng khám IoT (yêu cầu MCP API Key có quyền read_write).',
    inputSchema: {
      type: 'object',
      required: ['sceneId'],
      properties: {
        sceneId: { type: 'string', description: 'Mã ngữ cảnh (VD: scene_open_clinic, scene_close_security).' },
      },
      additionalProperties: false,
    },
  },
];

export const MCP_RESOURCES = [
  {
    uri: 'clinic://info',
    name: 'Thông tin phòng khám BS. Trần Văn Diệu',
    description: 'Thông tin hành chính phòng khám, CCHN, địa chỉ (không chứa secret).',
    mimeType: 'application/json',
  },
  {
    uri: 'clinic://stats',
    name: 'Thống kê nhanh thời gian thực',
    description: 'Số lượng bệnh nhân, toa thuốc, thuốc trong kho, camera & thiết bị IoT.',
    mimeType: 'application/json',
  },
];

export const MCP_PROMPTS = [
  {
    name: 'clinic_daily_briefing',
    description: 'Tạo báo cáo giao ban nhanh buổi sáng cho Bác Sĩ Trần Văn Diệu.',
    arguments: [{ name: 'days', description: 'Số ngày doanh thu gần nhất (mặc định 7)', required: false }],
  },
  {
    name: 'drug_interaction_check',
    description: 'Kiểm tra nhanh an toàn kê đơn và tương tác thuốc theo Dược thư Quốc gia VN.',
    arguments: [
      { name: 'medications', description: 'Tên các thuốc cách nhau bởi dấu phẩy', required: true },
      { name: 'allergies', description: 'Tiền sử dị ứng (nếu có)', required: false },
    ],
  },
];

async function executeTool(
  name: string,
  args: Record<string, any>,
  ctx: McpExecutionContext
): Promise<{ data: unknown; isError?: boolean }> {
  const { data: clinicData } = await dbService.getClinicData();
  const patients = Array.isArray(clinicData?.patients) ? (clinicData!.patients as any[]) : [];
  const prescriptions = Array.isArray(clinicData?.prescriptions) ? (clinicData!.prescriptions as any[]) : [];
  const catalog = Array.isArray(clinicData?.pharmacyCatalog) ? (clinicData!.pharmacyCatalog as any[]) : [];

  switch (name) {
    case 'clinic_get_overview': {
      const diag = dbService.getSqliteDiagnostics();
      const iot = iotService.getOverview();
      const cameras = cameraService.getCameras();
      return {
        data: {
          clinicName: (clinicData?.clinicInfo as any)?.clinicName || 'Phòng Khám Nội Tổng Quát BS. Trần Văn Diệu',
          patientsCount: patients.length,
          prescriptionsCount: prescriptions.length,
          drugsCount: catalog.length,
          camerasCount: cameras.length,
          iotDevicesCount: iot.devices.length,
          iotActiveCount: iot.devices.filter((d) => d.isOn).length,
          sqlite: {
            sizeBytes: diag.sizeBytes,
            auditLogsCount: diag.auditLogsCount,
            walMode: diag.walMode,
          },
          mcpAccess: {
            keyName: ctx.keyName,
            scope: ctx.scope,
            maskPii: ctx.maskPii,
          },
        },
      };
    }

    case 'clinic_search_patients': {
      const query = normalizeVietnamese(args.query || '');
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 15));
      const matched = patients
        .filter((p) => {
          if (!query) return true;
          const haystack = normalizeVietnamese(
            `${p.fullName || ''} ${p.patientCode || ''} ${p.phone || ''} ${(p.chronicConditions || []).join(' ')}`
          );
          return haystack.includes(query);
        })
        .slice(0, limit)
        .map((p) => maskPatientRecord(p, ctx.maskPii));
      return { data: { totalMatched: matched.length, maskPii: ctx.maskPii, patients: matched } };
    }

    case 'clinic_search_prescriptions': {
      const query = normalizeVietnamese(args.query || '');
      const dateFrom = args.dateFrom ? String(args.dateFrom).slice(0, 10) : '';
      const dateTo = args.dateTo ? String(args.dateTo).slice(0, 10) : '';
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 15));

      const matched = prescriptions
        .filter((rx) => {
          const rxDate = String(rx.examinationDate || rx.createdAt || '').slice(0, 10);
          if (dateFrom && rxDate < dateFrom) return false;
          if (dateTo && rxDate > dateTo) return false;
          if (!query) return true;
          const meds = Array.isArray(rx.medications) ? rx.medications.map((m: any) => m.name || '').join(' ') : '';
          const haystack = normalizeVietnamese(
            `${rx.prescriptionCode || ''} ${rx.patientName || ''} ${rx.diagnosis || ''} ${rx.icd10Code || ''} ${meds}`
          );
          return haystack.includes(query);
        })
        .slice(0, limit)
        .map((rx) => ({
          id: rx.id,
          prescriptionCode: rx.prescriptionCode || rx.id,
          date: rx.examinationDate || rx.createdAt || '',
          patientName: rx.patientName || '',
          diagnosis: rx.diagnosis || '',
          icd10Code: rx.icd10Code || '',
          durationDays: Number(rx.durationDays || 0),
          totalAmount: Number(rx.totalAmount || rx.totalFee || rx.consultationFee || 0),
          medications: Array.isArray(rx.medications)
            ? rx.medications.map((m: any) => ({
                name: m.name,
                quantity: m.quantity || m.totalQuantity || 0,
                unit: m.unit || '',
              }))
            : [],
        }));

      return { data: { totalMatched: matched.length, prescriptions: matched } };
    }

    case 'clinic_search_drugs': {
      const query = normalizeVietnamese(args.query || '');
      const category = normalizeVietnamese(args.category || '');
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));

      const matched = catalog
        .filter((d) => {
          if (category && !normalizeVietnamese(d.category || '').includes(category)) return false;
          if (!query) return true;
          const haystack = normalizeVietnamese(`${d.name || ''} ${d.activeIngredient || ''} ${d.category || ''}`);
          return haystack.includes(query);
        })
        .slice(0, limit)
        .map((d) => ({
          id: d.id,
          name: d.name,
          activeIngredient: d.activeIngredient || '',
          strength: d.strength || '',
          unit: d.unit || '',
          category: d.category || '',
          price: Number(d.price || d.unitPrice || 0),
          stock: Number(d.stock ?? d.stockQuantity ?? 0),
          warningNote: d.warningNote || '',
        }));

      return { data: { totalCatalog: catalog.length, returned: matched.length, drugs: matched } };
    }

    case 'clinic_check_drug_safety': {
      const medications = Array.isArray(args.medications) ? args.medications : [];
      const bpRaw = String(args.bloodPressure || '');
      const bpMatch = bpRaw.match(/(\d{2,3})\s*\/\s*(\d{2,3})/);
      const alerts = runComprehensiveLocalSafetyCheck({
        medications,
        allergies: Array.isArray(args.allergies) ? args.allergies : [],
        chronicConditions: Array.isArray(args.chronicConditions) ? args.chronicConditions : [],
        vitals: {
          bloodPressureSystolic: bpMatch ? Number(bpMatch[1]) : undefined,
          bloodPressureDiastolic: bpMatch ? Number(bpMatch[2]) : undefined,
          heartRate: typeof args.pulse === 'number' ? args.pulse : undefined,
        },
      });
      return {
        data: {
          checkedCount: medications.length,
          alertsCount: alerts.length,
          isSafe: alerts.length === 0,
          alerts,
        },
      };
    }

    case 'clinic_get_revenue_stats': {
      const days = Math.max(1, Math.min(365, Number(args.days) || 30));
      const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
      const byDate = new Map<string, { count: number; total: number }>();
      let grandTotal = 0;
      let totalRx = 0;

      for (const rx of prescriptions) {
        const d = String(rx.examinationDate || rx.createdAt || '').slice(0, 10);
        if (!d || d < cutoff) continue;
        const amt = Number(rx.totalAmount || rx.totalFee || rx.consultationFee || 0);
        const cur = byDate.get(d) || { count: 0, total: 0 };
        cur.count += 1;
        cur.total += amt;
        byDate.set(d, cur);
        grandTotal += amt;
        totalRx += 1;
      }

      const daily = Array.from(byDate.entries())
        .sort((a, b) => (a[0] < b[0] ? 1 : -1))
        .map(([date, s]) => ({ date, prescriptions: s.count, revenueVnd: s.total }));

      return { data: { days, totalPrescriptions: totalRx, totalRevenueVnd: grandTotal, daily } };
    }

    case 'clinic_list_iot_devices': {
      const overview = iotService.getOverview();
      return {
        data: {
          devices: overview.devices,
          scenes: overview.scenes,
          providersConfigured: {
            tuya: Boolean(overview.credentialsStatus?.tuyaConfigured),
            homeAssistant: Boolean(overview.credentialsStatus?.haConfigured),
          },
        },
      };
    }

    case 'clinic_list_cameras': {
      const cameras = cameraService.getCameras().map((cam) => {
        const { password: _pw, ...safe } = cam as any;
        return { ...safe, hasPassword: Boolean(_pw) };
      });
      const storage = cameraService.getStorageSettings();
      return {
        data: {
          ffmpegAvailable: cameraService.checkFfmpegAvailable(),
          storagePath: storage.storagePath,
          retentionDays: storage.retentionDays,
          cameras,
        },
      };
    }

    case 'clinic_toggle_iot_device': {
      if (ctx.scope !== 'read_write') {
        return {
          isError: true,
          data: {
            error: 'FORBIDDEN_READ_ONLY',
            message: 'MCP API Key hiện tại chỉ có quyền ĐỌC (read_only). Hãy tạo khóa read_write để điều khiển công tắc IoT.',
          },
        };
      }
      const desired = typeof args.state === 'boolean' ? args.state : undefined;
      const result = await iotService.toggleDevice(String(args.deviceId || ''), desired);
      return { isError: !result.success, data: result };
    }

    case 'clinic_run_iot_scene': {
      if (ctx.scope !== 'read_write') {
        return {
          isError: true,
          data: {
            error: 'FORBIDDEN_READ_ONLY',
            message: 'MCP API Key hiện tại chỉ có quyền ĐỌC (read_only). Hãy tạo khóa read_write để chạy ngữ cảnh IoT.',
          },
        };
      }
      const result = await iotService.executeScene(String(args.sceneId || ''));
      return { data: result };
    }

    default:
      return { isError: true, data: { error: 'UNKNOWN_TOOL', message: `Không tìm thấy tool: ${name}` } };
  }
}

export async function handleMcpJsonRpc(
  message: JsonRpcRequest,
  ctx: McpExecutionContext
): Promise<JsonRpcResponse | null> {
  if (!message || typeof message !== 'object') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }

  const id = message.id ?? null;
  const method = message.method;
  const params = message.params || {};

  // Notifications không cần response
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  try {
    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: 'phong-kham-bs-tran-van-dieu-mcp',
              version: '2.5.0',
            },
          },
        };

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };

      case 'tools/call': {
        const toolName = String(params.name || '');
        const toolArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const execResult = await executeTool(toolName, toolArgs, ctx);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(execResult.data, null, 2) }],
            ...(execResult.isError ? { isError: true } : {}),
          },
        };
      }

      case 'resources/list':
        return { jsonrpc: '2.0', id, result: { resources: MCP_RESOURCES } };

      case 'resources/read': {
        const uri = String(params.uri || '');
        const { data: clinicData } = await dbService.getClinicData();
        if (uri === 'clinic://info') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(
                    {
                      clinicName: (clinicData?.clinicInfo as any)?.clinicName || 'Phòng Khám Nội Tổng Quát BS. Trần Văn Diệu',
                      doctorName: (clinicData?.clinicInfo as any)?.doctorName || 'Trần Văn Diệu',
                      licenseNumber: (clinicData?.clinicInfo as any)?.licenseNumber || '00362/SYT-GPHĐ',
                      address: (clinicData?.clinicInfo as any)?.address || '293/14 Tùng Thiện Vương, P.11, Q.8',
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          };
        }
        if (uri === 'clinic://stats') {
          const overview = await executeTool('clinic_get_overview', {}, ctx);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(overview.data, null, 2),
                },
              ],
            },
          };
        }
        return { jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${uri}` } };
      }

      case 'prompts/list':
        return { jsonrpc: '2.0', id, result: { prompts: MCP_PROMPTS } };

      case 'prompts/get': {
        const promptName = String(params.name || '');
        const pArgs = params.arguments || {};
        if (promptName === 'clinic_daily_briefing') {
          const days = Number(pArgs.days) || 7;
          return {
            jsonrpc: '2.0',
            id,
            result: {
              description: 'Báo cáo giao ban phòng khám',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: `Hãy gọi tool clinic_get_overview, clinic_get_revenue_stats(days=${days}), clinic_list_iot_devices và clinic_list_cameras rồi tóm tắt tình hình phòng khám BS. Trần Văn Diệu ngắn gọn bằng tiếng Việt.`,
                  },
                },
              ],
            },
          };
        }
        if (promptName === 'drug_interaction_check') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              description: 'Kiểm tra an toàn kê đơn',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: `Hãy gọi tool clinic_check_drug_safety cho danh sách thuốc: ${pArgs.medications || ''} (Dị ứng: ${pArgs.allergies || 'không có'}) và giải thích dễ hiểu bằng tiếng Việt.`,
                  },
                },
              ],
            },
          };
        }
        return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown prompt: ${promptName}` } };
      }

      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
    }
  } catch (err: any) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err?.message || 'Internal MCP server error' },
    };
  }
}
