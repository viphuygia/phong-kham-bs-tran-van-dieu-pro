export type CameraProtocol = 'rtsp' | 'hls' | 'mjpeg' | 'snapshot' | 'webcam';

export interface CameraConfig {
  id: string;
  name: string;
  location: string;
  protocol: CameraProtocol;
  url: string;
  username?: string;
  password?: string;
  enabled: boolean;
  recordEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CameraStorageSettings {
  storagePath: string;
  segmentSeconds: number;
  retentionDays: number;
  autoRecordOnStart: boolean;
}

export interface CameraRecordingFile {
  id: string; // relative path: YYYY-MM-DD/filename.mp4
  cameraId: string;
  cameraName: string;
  filename: string;
  date: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CameraRuntimeStatus {
  cameraId: string;
  streaming: boolean;
  recording: boolean;
  hlsUrl: string | null;
  lastError: string | null;
}

export interface CameraOverviewResponse {
  cameras: CameraConfig[];
  statuses: CameraRuntimeStatus[];
  storageSettings: CameraStorageSettings;
  storageStats: {
    writable: boolean;
    totalFiles: number;
    totalBytes: number;
    resolvedPath: string;
  };
  ffmpegAvailable: boolean;
}

export type IotProvider = 'tuya_cloud' | 'home_assistant' | 'http_webhook' | 'virtual';

export type IotDeviceCategory =
  | 'light'
  | 'switch'
  | 'ac'
  | 'fan'
  | 'signage'
  | 'lock'
  | 'bell'
  | 'plug';

export interface IotDeviceConfig {
  id: string;
  name: string;
  room: string;
  category: IotDeviceCategory;
  provider: IotProvider;
  isOn: boolean;
  // Tuya Cloud OpenAPI v2.0
  tuyaDeviceId?: string;
  tuyaDpCode?: string; // e.g. 'switch_1', 'switch_led'
  // Home Assistant REST API
  haEntityId?: string; // e.g. 'switch.den_phong_kham'
  // HTTP / Shelly / Tasmota / ESP32 Webhook
  webhookOnUrl?: string;
  webhookOffUrl?: string;
  webhookMethod?: 'GET' | 'POST';
  lastToggledAt?: string;
  lastError?: string | null;
  createdAt: string;
}

export interface IotTuyaCredentials {
  accessId: string;
  accessSecret: string;
  region: 'sg' | 'us' | 'eu' | 'cn' | 'in';
}

export interface IotHomeAssistantCredentials {
  baseUrl: string;
  token: string;
}

export interface IotSceneAction {
  deviceId: string;
  turnOn: boolean;
}

export interface IotScene {
  id: string;
  name: string;
  description: string;
  icon: 'sun' | 'moon' | 'stethoscope' | 'shield';
  actions: IotSceneAction[];
  recordAllCameras?: boolean;
}

export interface IotOverviewResponse {
  devices: IotDeviceConfig[];
  scenes: IotScene[];
  credentialsStatus: {
    tuyaConfigured: boolean;
    tuyaRegion: string;
    tuyaAccessIdMasked: string;
    haConfigured: boolean;
    haBaseUrl: string;
  };
}
