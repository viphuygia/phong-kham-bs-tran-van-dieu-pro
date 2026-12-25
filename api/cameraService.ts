import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn, ChildProcess, execSync } from 'child_process';
import { dbService } from './databaseService.js';
import { encryptSecret, decryptSecret } from './cryptoVault.js';
import type {
  CameraConfig,
  CameraStorageSettings,
  CameraRecordingFile,
  CameraRuntimeStatus,
  CameraOverviewResponse,
} from '../src/types/cameraIot.js';

const CAMERAS_KEY = 'camera_configs_v1';
const STORAGE_KEY = 'camera_storage_settings_v1';

const DEFAULT_STORAGE_PATH = path.resolve(process.cwd(), 'server_data', 'camera_recordings');
const HLS_LIVE_ROOT = path.resolve(process.cwd(), 'server_data', 'hls_live');

const DEFAULT_STORAGE_SETTINGS: CameraStorageSettings = {
  storagePath: DEFAULT_STORAGE_PATH,
  segmentSeconds: 300, // 5 phút mỗi đoạn
  retentionDays: 14,
  autoRecordOnStart: false,
};

function isValidSafeId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

class CameraService {
  private static instance: CameraService;
  private streamProcs: Map<string, ChildProcess> = new Map();
  private recordProcs: Map<string, ChildProcess> = new Map();
  private lastErrors: Map<string, string | null> = new Map();
  private ffmpegAvailableCache: boolean | null = null;

  private constructor() {
    this.ensureDir(HLS_LIVE_ROOT);
    const cleanup = () => this.stopAllProcesses();
    process.on('exit', cleanup);
  }

  public static getInstance(): CameraService {
    if (!CameraService.instance) {
      CameraService.instance = new CameraService();
    }
    return CameraService.instance;
  }

  private ensureDir(dir: string): void {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  public checkFfmpegAvailable(): boolean {
    if (this.ffmpegAvailableCache !== null) return this.ffmpegAvailableCache;
    try {
      execSync('ffmpeg -version', { stdio: 'ignore', timeout: 4000, windowsHide: true });
      this.ffmpegAvailableCache = true;
    } catch {
      this.ffmpegAvailableCache = false;
    }
    return this.ffmpegAvailableCache;
  }

  public getCameras(): CameraConfig[] {
    return dbService.getSetting<CameraConfig[]>(CAMERAS_KEY, []);
  }

  private saveCameras(cameras: CameraConfig[]): void {
    dbService.setSetting<CameraConfig[]>(CAMERAS_KEY, cameras);
  }

  public getCameraById(id: string): CameraConfig | null {
    return this.getCameras().find((c) => c.id === id) || null;
  }

  public getStorageSettings(): CameraStorageSettings {
    const saved = dbService.getSetting<Partial<CameraStorageSettings>>(STORAGE_KEY, {});
    return {
      storagePath: (saved.storagePath || DEFAULT_STORAGE_PATH).trim(),
      segmentSeconds: Math.max(60, Math.min(3600, Number(saved.segmentSeconds) || 300)),
      retentionDays: Math.max(1, Math.min(365, Number(saved.retentionDays) || 14)),
      autoRecordOnStart: Boolean(saved.autoRecordOnStart),
    };
  }

  public resolveStorageRoot(): string {
    const settings = this.getStorageSettings();
    const raw = settings.storagePath || DEFAULT_STORAGE_PATH;
    return path.resolve(raw);
  }

  public updateStorageSettings(input: Partial<CameraStorageSettings>): CameraStorageSettings {
    const current = this.getStorageSettings();
    const nextPath = (input.storagePath ?? current.storagePath).trim() || DEFAULT_STORAGE_PATH;
    const resolved = path.resolve(nextPath);

    // Tạo thư mục và kiểm tra quyền ghi thực tế bằng file probe
    this.ensureDir(resolved);
    const probeFile = path.join(resolved, `.write_probe_${Date.now()}`);
    fs.writeFileSync(probeFile, 'ok', 'utf-8');
    fs.unlinkSync(probeFile);

    const updated: CameraStorageSettings = {
      storagePath: resolved,
      segmentSeconds: Math.max(60, Math.min(3600, Number(input.segmentSeconds ?? current.segmentSeconds) || 300)),
      retentionDays: Math.max(1, Math.min(365, Number(input.retentionDays ?? current.retentionDays) || 14)),
      autoRecordOnStart: input.autoRecordOnStart ?? current.autoRecordOnStart,
    };

    dbService.setSetting<CameraStorageSettings>(STORAGE_KEY, updated);
    return updated;
  }

  public addCamera(input: Omit<CameraConfig, 'id' | 'createdAt' | 'updatedAt'>): CameraConfig {
    const cameras = this.getCameras();
    const now = new Date().toISOString();
    const id = `cam_${crypto.randomBytes(4).toString('hex')}`;
    const cam: CameraConfig = {
      id,
      name: String(input.name || 'Camera mới').trim(),
      location: String(input.location || '').trim(),
      protocol: input.protocol || 'rtsp',
      url: String(input.url || '').trim(),
      username: input.username ? String(input.username).trim() : '',
      password: input.password ? encryptSecret(String(input.password)) : '',
      enabled: input.enabled !== false,
      recordEnabled: Boolean(input.recordEnabled),
      createdAt: now,
      updatedAt: now,
    };
    cameras.push(cam);
    this.saveCameras(cameras);
    return cam;
  }

  public updateCamera(id: string, patch: Partial<CameraConfig>): CameraConfig | null {
    const cameras = this.getCameras();
    const idx = cameras.findIndex((c) => c.id === id);
    if (idx === -1) return null;

    const existing = cameras[idx];
    const updated: CameraConfig = {
      ...existing,
      name: patch.name !== undefined ? String(patch.name).trim() : existing.name,
      location: patch.location !== undefined ? String(patch.location).trim() : existing.location,
      protocol: patch.protocol ?? existing.protocol,
      url: patch.url !== undefined ? String(patch.url).trim() : existing.url,
      username: patch.username !== undefined ? String(patch.username).trim() : existing.username,
      password:
        patch.password !== undefined && patch.password !== '••••••••'
          ? patch.password
            ? encryptSecret(String(patch.password))
            : ''
          : existing.password,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
      recordEnabled: patch.recordEnabled !== undefined ? Boolean(patch.recordEnabled) : existing.recordEnabled,
      updatedAt: new Date().toISOString(),
    };

    cameras[idx] = updated;
    this.saveCameras(cameras);
    return updated;
  }

  public deleteCamera(id: string): boolean {
    this.stopStream(id);
    this.stopRecording(id);
    const cameras = this.getCameras();
    const filtered = cameras.filter((c) => c.id !== id);
    if (filtered.length === cameras.length) return false;
    this.saveCameras(filtered);
    return true;
  }

  /**
   * Ghép username/password vào URL RTSP/HTTP nếu có (không làm lộ mật khẩu ra client)
   */
  public buildAuthenticatedUrl(cam: CameraConfig): string {
    const rawUrl = cam.url.trim();
    if (!rawUrl || !cam.username) return rawUrl;
    try {
      const parsed = new URL(rawUrl);
      if (!parsed.username) {
        parsed.username = cam.username;
        if (cam.password) {
          try {
            parsed.password = decryptSecret(cam.password);
          } catch {
            parsed.password = cam.password;
          }
        }
      }
      return parsed.toString();
    } catch {
      return rawUrl;
    }
  }

  public getRuntimeStatus(camId: string): CameraRuntimeStatus {
    const isStreaming = this.streamProcs.has(camId);
    const isRecording = this.recordProcs.has(camId);
    const hlsIndex = path.join(HLS_LIVE_ROOT, camId, 'index.m3u8');
    return {
      cameraId: camId,
      streaming: isStreaming,
      recording: isRecording,
      hlsUrl: isStreaming && fs.existsSync(hlsIndex) ? `/api/cameras/${camId}/hls/index.m3u8` : null,
      lastError: this.lastErrors.get(camId) || null,
    };
  }

  public startStream(camId: string): { success: boolean; error?: string; hlsPath?: string } {
    const cam = this.getCameraById(camId);
    if (!cam) return { success: false, error: 'Không tìm thấy camera.' };
    if (cam.protocol === 'hls') {
      return { success: true, hlsPath: cam.url };
    }
    if (cam.protocol === 'mjpeg' || cam.protocol === 'snapshot' || cam.protocol === 'webcam') {
      return { success: true };
    }
    if (!this.checkFfmpegAvailable()) {
      const msg = 'Máy chủ chưa cài đặt ffmpeg để chuyển đổi luồng RTSP sang HLS.';
      this.lastErrors.set(camId, msg);
      return { success: false, error: msg };
    }
    if (this.streamProcs.has(camId)) {
      return { success: true, hlsPath: `/api/cameras/${camId}/hls/index.m3u8` };
    }

    const outDir = path.join(HLS_LIVE_ROOT, camId);
    this.ensureDir(outDir);
    const playlist = path.join(outDir, 'index.m3u8');
    const sourceUrl = this.buildAuthenticatedUrl(cam);

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      ...(sourceUrl.toLowerCase().startsWith('rtsp://') ? ['-rtsp_transport', 'tcp'] : []),
      '-i',
      sourceUrl,
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'zerolatency',
      '-g',
      '30',
      '-f',
      'hls',
      '-hls_time',
      '2',
      '-hls_list_size',
      '4',
      '-hls_flags',
      'delete_segments+append_list',
      playlist,
    ];

    try {
      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      this.streamProcs.set(camId, proc);
      this.lastErrors.set(camId, null);

      proc.stderr?.on('data', (chunk: Buffer) => {
        const msg = chunk.toString('utf-8').trim();
        if (msg) this.lastErrors.set(camId, msg.slice(0, 240));
      });

      proc.on('close', () => {
        this.streamProcs.delete(camId);
      });

      return { success: true, hlsPath: `/api/cameras/${camId}/hls/index.m3u8` };
    } catch (err) {
      const msg = (err as Error).message;
      this.lastErrors.set(camId, msg);
      return { success: false, error: msg };
    }
  }

  public stopStream(camId: string): void {
    const proc = this.streamProcs.get(camId);
    if (proc) {
      try {
        proc.kill('SIGTERM');
      } catch {}
      this.streamProcs.delete(camId);
    }
  }

  public getHlsFilePath(camId: string, filename: string): string | null {
    if (!isValidSafeId(camId)) return null;
    if (!/^[a-zA-Z0-9._-]+\.(m3u8|ts)$/i.test(filename)) return null;
    const dir = path.resolve(HLS_LIVE_ROOT, camId);
    const full = path.resolve(dir, filename);
    if (!full.startsWith(dir + path.sep)) return null;
    return fs.existsSync(full) ? full : null;
  }

  public startRecording(camId: string): { success: boolean; error?: string } {
    const cam = this.getCameraById(camId);
    if (!cam) return { success: false, error: 'Không tìm thấy camera.' };
    if (cam.protocol === 'webcam') {
      return { success: true }; // Webcam ghi qua MediaRecorder trên trình duyệt & upload về server
    }
    if (!this.checkFfmpegAvailable()) {
      const msg = 'Máy chủ chưa cài đặt ffmpeg để ghi hình camera.';
      this.lastErrors.set(camId, msg);
      return { success: false, error: msg };
    }
    if (this.recordProcs.has(camId)) {
      return { success: true };
    }

    const settings = this.getStorageSettings();
    const today = new Date().toISOString().slice(0, 10);
    const storageDir = path.join(this.resolveStorageRoot(), camId, today);
    this.ensureDir(storageDir);
    this.pruneOldRecordings();

    const sourceUrl = this.buildAuthenticatedUrl(cam);
    const outputPattern = path.join(storageDir, 'rec_%H-%M-%S.mp4');

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      ...(sourceUrl.toLowerCase().startsWith('rtsp://') ? ['-rtsp_transport', 'tcp'] : []),
      '-i',
      sourceUrl,
      '-c:v',
      'copy',
      '-an',
      '-f',
      'segment',
      '-segment_time',
      String(settings.segmentSeconds),
      '-reset_timestamps',
      '1',
      '-strftime',
      '1',
      '-movflags',
      '+frag_keyframe+empty_moov',
      outputPattern,
    ];

    try {
      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      this.recordProcs.set(camId, proc);
      this.lastErrors.set(camId, null);

      proc.stderr?.on('data', (chunk: Buffer) => {
        const msg = chunk.toString('utf-8').trim();
        if (msg) this.lastErrors.set(camId, msg.slice(0, 240));
      });

      proc.on('close', () => {
        this.recordProcs.delete(camId);
      });

      return { success: true };
    } catch (err) {
      const msg = (err as Error).message;
      this.lastErrors.set(camId, msg);
      return { success: false, error: msg };
    }
  }

  public stopRecording(camId: string): void {
    const proc = this.recordProcs.get(camId);
    if (proc) {
      try {
        proc.kill('SIGTERM');
      } catch {}
      this.recordProcs.delete(camId);
    }
  }

  public startAllRecordings(): number {
    let started = 0;
    for (const cam of this.getCameras()) {
      if (cam.enabled && cam.protocol !== 'webcam') {
        const res = this.startRecording(cam.id);
        if (res.success) started++;
      }
    }
    return started;
  }

  /**
   * Lưu bản ghi video upload trực tiếp từ Webcam trình duyệt vào đúng thư mục lưu trữ đã chỉ định
   */
  public saveUploadedRecording(
    camId: string,
    buffer: Buffer,
    ext: 'webm' | 'mp4' = 'webm'
  ): CameraRecordingFile {
    if (!isValidSafeId(camId)) {
      throw new Error('Mã camera không hợp lệ.');
    }
    const cam = this.getCameraById(camId);
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toISOString().slice(11, 19).replace(/:/g, '-');
    const filename = `rec_${timeStr}_${crypto.randomBytes(2).toString('hex')}.${ext}`;

    const dayDir = path.join(this.resolveStorageRoot(), camId, dateStr);
    this.ensureDir(dayDir);
    const fullPath = path.join(dayDir, filename);
    fs.writeFileSync(fullPath, buffer);
    this.pruneOldRecordings();

    return {
      id: `${dateStr}/${filename}`,
      cameraId: camId,
      cameraName: cam?.name || camId,
      filename,
      date: dateStr,
      sizeBytes: buffer.length,
      createdAt: now.toISOString(),
    };
  }

  /**
   * Liệt kê toàn bộ video ghi hình (lọc theo cameraId nếu truyền vào)
   */
  public listRecordings(cameraId?: string): CameraRecordingFile[] {
    const root = this.resolveStorageRoot();
    if (!fs.existsSync(root)) return [];

    const camMap = new Map(this.getCameras().map((c) => [c.id, c.name]));
    const results: CameraRecordingFile[] = [];

    const targetCamIds = cameraId
      ? [cameraId]
      : fs
          .readdirSync(root, { withFileTypes: true })
          .filter((d) => d.isDirectory() && isValidSafeId(d.name))
          .map((d) => d.name);

    for (const cId of targetCamIds) {
      if (!isValidSafeId(cId)) continue;
      const camDir = path.join(root, cId);
      if (!fs.existsSync(camDir)) continue;

      const dayDirs = fs
        .readdirSync(camDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name));

      for (const day of dayDirs) {
        const dayPath = path.join(camDir, day.name);
        const files = fs
          .readdirSync(dayPath)
          .filter((f) => /\.(mp4|webm|mkv)$/i.test(f));

        for (const f of files) {
          const full = path.join(dayPath, f);
          try {
            const stat = fs.statSync(full);
            results.push({
              id: `${day.name}/${f}`,
              cameraId: cId,
              cameraName: camMap.get(cId) || cId,
              filename: f,
              date: day.name,
              sizeBytes: stat.size,
              createdAt: stat.mtime.toISOString(),
            });
          } catch {}
        }
      }
    }

    return results.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  /**
   * Giải quyết đường dẫn tuyệt đối của video ghi hình — CHỐNG PATH TRAVERSAL 100%
   */
  public resolveRecordingFilePath(cameraId: string, relativeId: string): string | null {
    if (!isValidSafeId(cameraId) || !relativeId) return null;
    if (!/^\d{4}-\d{2}-\d{2}\/[a-zA-Z0-9._-]+\.(mp4|webm|mkv)$/i.test(relativeId)) {
      return null;
    }

    const storageRoot = path.resolve(this.resolveStorageRoot());
    const camDir = path.resolve(storageRoot, cameraId);
    const full = path.resolve(camDir, relativeId);

    if (!full.startsWith(camDir + path.sep) || !full.startsWith(storageRoot + path.sep)) {
      return null;
    }
    return fs.existsSync(full) ? full : null;
  }

  public deleteRecording(cameraId: string, relativeId: string): boolean {
    const filePath = this.resolveRecordingFilePath(cameraId, relativeId);
    if (!filePath) return false;
    try {
      fs.unlinkSync(filePath);
      return true;
    } catch {
      return false;
    }
  }

  public pruneOldRecordings(): void {
    try {
      const settings = this.getStorageSettings();
      const root = this.resolveStorageRoot();
      if (!fs.existsSync(root)) return;

      const cutoffMs = Date.now() - settings.retentionDays * 24 * 60 * 60 * 1000;
      const camDirs = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory());

      for (const camDir of camDirs) {
        const camPath = path.join(root, camDir.name);
        const dayDirs = fs
          .readdirSync(camPath, { withFileTypes: true })
          .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name));

        for (const day of dayDirs) {
          const dayDate = Date.parse(`${day.name}T23:59:59Z`);
          if (!Number.isNaN(dayDate) && dayDate < cutoffMs) {
            fs.rmSync(path.join(camPath, day.name), { recursive: true, force: true });
          }
        }
      }
    } catch (err) {
      console.warn('[CameraService] Lỗi dọn video ghi hình cũ:', err);
    }
  }

  public getOverview(): CameraOverviewResponse {
    const cameras = this.getCameras().map((c) => ({
      ...c,
      password: c.password ? '••••••••' : '',
    }));
    const statuses = cameras.map((c) => this.getRuntimeStatus(c.id));
    const storageSettings = this.getStorageSettings();
    const resolvedPath = this.resolveStorageRoot();

    let writable = false;
    try {
      this.ensureDir(resolvedPath);
      fs.accessSync(resolvedPath, fs.constants.W_OK);
      writable = true;
    } catch {}

    const allRecs = this.listRecordings();
    const totalBytes = allRecs.reduce((sum, r) => sum + r.sizeBytes, 0);

    return {
      cameras,
      statuses,
      storageSettings,
      storageStats: {
        writable,
        totalFiles: allRecs.length,
        totalBytes,
        resolvedPath,
      },
      ffmpegAvailable: this.checkFfmpegAvailable(),
    };
  }

  public stopAllProcesses(): void {
    for (const id of this.streamProcs.keys()) this.stopStream(id);
    for (const id of this.recordProcs.keys()) this.stopRecording(id);
  }
}

export const cameraService = CameraService.getInstance();
