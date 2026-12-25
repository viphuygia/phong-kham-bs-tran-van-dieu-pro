import crypto from 'crypto';
import { dbService } from './databaseService.js';
import { cameraService } from './cameraService.js';
import { encryptSecret, decryptSecret } from './cryptoVault.js';
import type {
  IotDeviceConfig,
  IotTuyaCredentials,
  IotHomeAssistantCredentials,
  IotScene,
  IotOverviewResponse,
} from '../src/types/cameraIot.js';

const DEVICES_KEY = 'iot_devices_v1';
const SCENES_KEY = 'iot_scenes_v1';
const TUYA_CRED_KEY = 'iot_tuya_credentials_v1';
const HA_CRED_KEY = 'iot_ha_credentials_v1';

const TUYA_REGION_ENDPOINTS: Record<IotTuyaCredentials['region'], string> = {
  sg: 'https://openapi-sg.iotbing.com',
  us: 'https://openapi.tuyaus.com',
  eu: 'https://openapi.tuyaeu.com',
  cn: 'https://openapi.tuyacn.com',
  in: 'https://openapi.tuyain.com',
};

/**
 * Ký chữ ký HMAC-SHA256 chuẩn Tuya Cloud OpenAPI v2.0 (tách riêng để kiểm thử unit test)
 */
export function buildTuyaSignature(params: {
  clientId: string;
  secret: string;
  t: string;
  accessToken?: string;
  method: string;
  urlPath: string;
  body?: string;
}): string {
  const contentHash = crypto
    .createHash('sha256')
    .update(params.body || '', 'utf-8')
    .digest('hex');
  const stringToSign = [params.method.toUpperCase(), contentHash, '', params.urlPath].join('\n');
  const signPayload = `${params.clientId}${params.accessToken || ''}${params.t}${stringToSign}`;
  return crypto
    .createHmac('sha256', params.secret)
    .update(signPayload, 'utf-8')
    .digest('hex')
    .toUpperCase();
}

const DEFAULT_DEVICES: IotDeviceConfig[] = [
  {
    id: 'iot_light_exam',
    name: 'Đèn Bàn Khám Chính',
    room: 'Phòng Khám',
    category: 'light',
    provider: 'virtual',
    isOn: true,
    tuyaDpCode: 'switch_1',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'iot_light_wait',
    name: 'Đèn Phòng Chờ Bệnh Nhân',
    room: 'Phòng Chờ',
    category: 'light',
    provider: 'virtual',
    isOn: true,
    tuyaDpCode: 'switch_1',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'iot_signage_led',
    name: 'Bảng Hiệu LED Phòng Khám',
    room: 'Mặt Tiền',
    category: 'signage',
    provider: 'virtual',
    isOn: false,
    tuyaDpCode: 'switch_1',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'iot_ac_clinic',
    name: 'Máy Lạnh Phòng Khám',
    room: 'Phòng Khám',
    category: 'ac',
    provider: 'virtual',
    isOn: false,
    tuyaDpCode: 'switch',
    createdAt: new Date().toISOString(),
  },
];

const DEFAULT_SCENES: IotScene[] = [
  {
    id: 'scene_open_clinic',
    name: 'Mở Cửa Phòng Khám',
    description: 'Bật đèn bàn khám, phòng chờ, bảng hiệu LED và máy lạnh.',
    icon: 'sun',
    actions: [
      { deviceId: 'iot_light_exam', turnOn: true },
      { deviceId: 'iot_light_wait', turnOn: true },
      { deviceId: 'iot_signage_led', turnOn: true },
      { deviceId: 'iot_ac_clinic', turnOn: true },
    ],
  },
  {
    id: 'scene_exam_mode',
    name: 'Chế Độ Khám Bệnh',
    description: 'Bật đèn khám và đèn phòng chờ, tối ưu ánh sáng khám.',
    icon: 'stethoscope',
    actions: [
      { deviceId: 'iot_light_exam', turnOn: true },
      { deviceId: 'iot_light_wait', turnOn: true },
    ],
  },
  {
    id: 'scene_close_security',
    name: 'Đóng Cửa & An Ninh',
    description: 'Tắt toàn bộ thiết bị điện & tự động bật ghi hình tất cả Camera.',
    icon: 'moon',
    actions: [
      { deviceId: 'iot_light_exam', turnOn: false },
      { deviceId: 'iot_light_wait', turnOn: false },
      { deviceId: 'iot_signage_led', turnOn: false },
      { deviceId: 'iot_ac_clinic', turnOn: false },
    ],
    recordAllCameras: true,
  },
];

class IotService {
  private static instance: IotService;
  private tuyaTokenCache: { token: string; expiresAt: number } | null = null;

  private constructor() {}

  public static getInstance(): IotService {
    if (!IotService.instance) {
      IotService.instance = new IotService();
    }
    return IotService.instance;
  }

  public getDevices(): IotDeviceConfig[] {
    const saved = dbService.getSetting<IotDeviceConfig[] | null>(DEVICES_KEY, null);
    if (saved && Array.isArray(saved)) return saved;
    dbService.setSetting(DEVICES_KEY, DEFAULT_DEVICES);
    return [...DEFAULT_DEVICES];
  }

  private saveDevices(devices: IotDeviceConfig[]): void {
    dbService.setSetting(DEVICES_KEY, devices);
  }

  public getScenes(): IotScene[] {
    const saved = dbService.getSetting<IotScene[] | null>(SCENES_KEY, null);
    if (saved && Array.isArray(saved)) return saved;
    dbService.setSetting(SCENES_KEY, DEFAULT_SCENES);
    return [...DEFAULT_SCENES];
  }

  public getTuyaCredentials(): IotTuyaCredentials | null {
    const saved = dbService.getSetting<IotTuyaCredentials | null>(TUYA_CRED_KEY, null);
    if (saved?.accessId && saved?.accessSecret) {
      try {
        return {
          ...saved,
          accessSecret: decryptSecret(saved.accessSecret),
        };
      } catch {
        return null;
      }
    }
    const envId = process.env.TUYA_ACCESS_ID?.trim();
    const envSecret = process.env.TUYA_ACCESS_SECRET?.trim();
    if (envId && envSecret) {
      return {
        accessId: envId,
        accessSecret: envSecret,
        region: (process.env.TUYA_REGION as IotTuyaCredentials['region']) || 'sg',
      };
    }
    return null;
  }

  public getHaCredentials(): IotHomeAssistantCredentials | null {
    const saved = dbService.getSetting<IotHomeAssistantCredentials | null>(HA_CRED_KEY, null);
    if (saved?.baseUrl && saved?.token) {
      try {
        return {
          ...saved,
          token: decryptSecret(saved.token),
        };
      } catch {
        return null;
      }
    }
    const envUrl = process.env.HOME_ASSISTANT_URL?.trim();
    const envToken = process.env.HOME_ASSISTANT_TOKEN?.trim();
    if (envUrl && envToken) {
      return { baseUrl: envUrl, token: envToken };
    }
    return null;
  }

  public updateCredentials(input: {
    tuya?: Partial<IotTuyaCredentials>;
    homeAssistant?: Partial<IotHomeAssistantCredentials>;
  }): void {
    if (input.tuya) {
      const current = this.getTuyaCredentials() || { accessId: '', accessSecret: '', region: 'sg' as const };
      const plainSecret =
        input.tuya.accessSecret && input.tuya.accessSecret !== '••••••••'
          ? String(input.tuya.accessSecret).trim()
          : current.accessSecret;
      const next: IotTuyaCredentials = {
        accessId: input.tuya.accessId !== undefined ? String(input.tuya.accessId).trim() : current.accessId,
        accessSecret: encryptSecret(plainSecret),
        region: input.tuya.region || current.region || 'sg',
      };
      dbService.setSetting(TUYA_CRED_KEY, next);
      this.tuyaTokenCache = null;
    }

    if (input.homeAssistant) {
      const current = this.getHaCredentials() || { baseUrl: '', token: '' };
      const plainToken =
        input.homeAssistant.token && input.homeAssistant.token !== '••••••••'
          ? String(input.homeAssistant.token).trim()
          : current.token;
      const next: IotHomeAssistantCredentials = {
        baseUrl:
          input.homeAssistant.baseUrl !== undefined
            ? String(input.homeAssistant.baseUrl).replace(/\/+$/, '').trim()
            : current.baseUrl,
        token: encryptSecret(plainToken),
      };
      dbService.setSetting(HA_CRED_KEY, next);
    }
  }

  public addDevice(input: Omit<IotDeviceConfig, 'id' | 'createdAt'>): IotDeviceConfig {
    const devices = this.getDevices();
    const device: IotDeviceConfig = {
      id: `iot_${crypto.randomBytes(4).toString('hex')}`,
      name: String(input.name || 'Thiết bị IoT mới').trim(),
      room: String(input.room || 'Phòng Khám').trim(),
      category: input.category || 'switch',
      provider: input.provider || 'virtual',
      isOn: Boolean(input.isOn),
      tuyaDeviceId: input.tuyaDeviceId?.trim() || undefined,
      tuyaDpCode: input.tuyaDpCode?.trim() || 'switch_1',
      haEntityId: input.haEntityId?.trim() || undefined,
      webhookOnUrl: input.webhookOnUrl?.trim() || undefined,
      webhookOffUrl: input.webhookOffUrl?.trim() || undefined,
      webhookMethod: input.webhookMethod === 'POST' ? 'POST' : 'GET',
      createdAt: new Date().toISOString(),
    };
    devices.push(device);
    this.saveDevices(devices);
    return device;
  }

  public updateDevice(id: string, patch: Partial<IotDeviceConfig>): IotDeviceConfig | null {
    const devices = this.getDevices();
    const idx = devices.findIndex((d) => d.id === id);
    if (idx === -1) return null;
    devices[idx] = {
      ...devices[idx],
      ...patch,
      id: devices[idx].id,
      createdAt: devices[idx].createdAt,
    };
    this.saveDevices(devices);
    return devices[idx];
  }

  public deleteDevice(id: string): boolean {
    const devices = this.getDevices();
    const next = devices.filter((d) => d.id !== id);
    if (next.length === devices.length) return false;
    this.saveDevices(next);
    return true;
  }

  private async getTuyaAccessToken(creds: IotTuyaCredentials): Promise<string> {
    if (this.tuyaTokenCache && Date.now() < this.tuyaTokenCache.expiresAt - 60_000) {
      return this.tuyaTokenCache.token;
    }

    const baseUrl = TUYA_REGION_ENDPOINTS[creds.region] || TUYA_REGION_ENDPOINTS.sg;
    const urlPath = '/v1.0/token?grant_type=1';
    const t = String(Date.now());
    const sign = buildTuyaSignature({
      clientId: creds.accessId,
      secret: creds.accessSecret,
      t,
      method: 'GET',
      urlPath,
    });

    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: 'GET',
      headers: {
        client_id: creds.accessId,
        sign,
        t,
        sign_method: 'HMAC-SHA256',
      },
      signal: AbortSignal.timeout(8000),
    });

    const json = (await res.json()) as any;
    if (!json.success || !json.result?.access_token) {
      throw new Error(`Tuya auth failed: ${json.msg || res.statusText}`);
    }

    this.tuyaTokenCache = {
      token: json.result.access_token,
      expiresAt: Date.now() + Number(json.result.expire_time || 7200) * 1000,
    };
    return this.tuyaTokenCache.token;
  }

  private async sendTuyaCommand(device: IotDeviceConfig, turnOn: boolean): Promise<void> {
    const creds = this.getTuyaCredentials();
    if (!creds) {
      throw new Error('Chưa cấu hình Tuya Cloud Access ID / Secret.');
    }
    if (!device.tuyaDeviceId) {
      throw new Error(`Thiết bị "${device.name}" chưa điền Tuya Device ID.`);
    }

    const accessToken = await this.getTuyaAccessToken(creds);
    const baseUrl = TUYA_REGION_ENDPOINTS[creds.region] || TUYA_REGION_ENDPOINTS.sg;
    const urlPath = `/v1.0/iot-03/devices/${encodeURIComponent(device.tuyaDeviceId)}/commands`;
    const body = JSON.stringify({
      commands: [{ code: device.tuyaDpCode || 'switch_1', value: turnOn }],
    });
    const t = String(Date.now());
    const sign = buildTuyaSignature({
      clientId: creds.accessId,
      secret: creds.accessSecret,
      t,
      accessToken,
      method: 'POST',
      urlPath,
      body,
    });

    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        client_id: creds.accessId,
        access_token: accessToken,
        sign,
        t,
        sign_method: 'HMAC-SHA256',
      },
      body,
      signal: AbortSignal.timeout(8000),
    });

    const json = (await res.json()) as any;
    if (!json.success) {
      throw new Error(`Tuya command failed: ${json.msg || res.statusText}`);
    }
  }

  private async sendHomeAssistantCommand(device: IotDeviceConfig, turnOn: boolean): Promise<void> {
    const creds = this.getHaCredentials();
    if (!creds) {
      throw new Error('Chưa cấu hình Home Assistant URL / Long-Lived Token.');
    }
    if (!device.haEntityId || !device.haEntityId.includes('.')) {
      throw new Error(`Thiết bị "${device.name}" chưa điền Entity ID hợp lệ (VD: switch.den_phong).`);
    }

    const domain = device.haEntityId.split('.')[0];
    const service = turnOn ? 'turn_on' : 'turn_off';
    const res = await fetch(`${creds.baseUrl}/api/services/${domain}/${service}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.token}`,
      },
      body: JSON.stringify({ entity_id: device.haEntityId }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      throw new Error(`Home Assistant HTTP ${res.status}: ${res.statusText}`);
    }
  }

  private async sendWebhookCommand(device: IotDeviceConfig, turnOn: boolean): Promise<void> {
    const targetUrl = turnOn ? device.webhookOnUrl : device.webhookOffUrl;
    if (!targetUrl) {
      throw new Error(`Thiết bị "${device.name}" chưa cấu hình URL Webhook khi ${turnOn ? 'BẬT' : 'TẮT'}.`);
    }
    const res = await fetch(targetUrl, {
      method: device.webhookMethod === 'POST' ? 'POST' : 'GET',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      throw new Error(`Webhook HTTP ${res.status}: ${res.statusText}`);
    }
  }

  public async toggleDevice(
    id: string,
    desiredState?: boolean
  ): Promise<{ success: boolean; device?: IotDeviceConfig; error?: string }> {
    const devices = this.getDevices();
    const idx = devices.findIndex((d) => d.id === id);
    if (idx === -1) return { success: false, error: 'Không tìm thấy thiết bị IoT.' };

    const device = devices[idx];
    const nextState = desiredState !== undefined ? desiredState : !device.isOn;

    try {
      if (device.provider === 'tuya_cloud') {
        await this.sendTuyaCommand(device, nextState);
      } else if (device.provider === 'home_assistant') {
        await this.sendHomeAssistantCommand(device, nextState);
      } else if (device.provider === 'http_webhook') {
        await this.sendWebhookCommand(device, nextState);
      }
      // 'virtual' updates immediately in SQLite

      const updated: IotDeviceConfig = {
        ...device,
        isOn: nextState,
        lastToggledAt: new Date().toISOString(),
        lastError: null,
      };
      devices[idx] = updated;
      this.saveDevices(devices);
      return { success: true, device: updated };
    } catch (err) {
      const msg = (err as Error).message;
      devices[idx] = { ...device, lastError: msg };
      this.saveDevices(devices);
      return { success: false, device: devices[idx], error: msg };
    }
  }

  public async executeScene(sceneId: string): Promise<{
    success: boolean;
    scene?: IotScene;
    executedCount: number;
    camerasRecordingStarted: number;
    errors: string[];
  }> {
    const scene = this.getScenes().find((s) => s.id === sceneId);
    if (!scene) {
      return { success: false, executedCount: 0, camerasRecordingStarted: 0, errors: ['Không tìm thấy kịch bản.'] };
    }

    const errors: string[] = [];
    let executedCount = 0;

    await Promise.all(
      scene.actions.map(async (act) => {
        const res = await this.toggleDevice(act.deviceId, act.turnOn);
        if (res.success) executedCount++;
        else if (res.error) errors.push(res.error);
      })
    );

    let camerasRecordingStarted = 0;
    if (scene.recordAllCameras) {
      camerasRecordingStarted = cameraService.startAllRecordings();
    }

    return {
      success: errors.length === 0,
      scene,
      executedCount,
      camerasRecordingStarted,
      errors,
    };
  }

  public getOverview(): IotOverviewResponse {
    const tuya = this.getTuyaCredentials();
    const ha = this.getHaCredentials();
    const maskedId = tuya?.accessId
      ? `${tuya.accessId.slice(0, 4)}••••${tuya.accessId.slice(-3)}`
      : '';

    return {
      devices: this.getDevices(),
      scenes: this.getScenes(),
      credentialsStatus: {
        tuyaConfigured: Boolean(tuya),
        tuyaRegion: tuya?.region || 'sg',
        tuyaAccessIdMasked: maskedId,
        haConfigured: Boolean(ha),
        haBaseUrl: ha?.baseUrl || '',
      },
    };
  }
}

export const iotService = IotService.getInstance();
