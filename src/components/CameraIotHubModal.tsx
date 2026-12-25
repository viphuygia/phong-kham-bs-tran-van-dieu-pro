import React, { useState, useEffect, useRef, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Camera,
  Video,
  VideoOff,
  HardDrive,
  FolderOpen,
  Play,
  Square,
  Trash2,
  Download,
  Plus,
  X,
  RefreshCw,
  Power,
  Lightbulb,
  Wind,
  Lock,
  Bell,
  Plug,
  Sun,
  Moon,
  Stethoscope,
  Shield,
  Zap,
  Settings,
  Grid,
  CheckCircle2,
  AlertCircle,
  Film,
  Tv,
  Sliders,
} from 'lucide-react';
import { getAuthHeaders, getStoredToken } from '../utils/authClient';
import { showToast, showConfirm } from '../utils/uiFeedback';
import type {
  CameraConfig,
  CameraProtocol,
  CameraOverviewResponse,
  CameraRecordingFile,
  IotDeviceConfig,
  IotDeviceCategory,
  IotProvider,
  IotOverviewResponse,
} from '../types/cameraIot';

interface CameraIotHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  isAdmin?: boolean;
}

const RTSP_PRESETS = [
  { label: 'Hikvision', template: 'rtsp://admin:MAT_KHAU@192.168.1.100:554/Streaming/Channels/101' },
  { label: 'Dahua / Imou', template: 'rtsp://admin:MAT_KHAU@192.168.1.101:554/cam/realmonitor?channel=1&subtype=0' },
  { label: 'Ezviz', template: 'rtsp://admin:MA_XAC_THUC@192.168.1.102:554/h264/ch1/main/av_stream' },
  { label: 'TP-Link Tapo', template: 'rtsp://user:MAT_KHAU@192.168.1.103:554/stream1' },
  { label: 'Yoosee', template: 'rtsp://admin:MAT_KHAU@192.168.1.104:554/onvif1' },
];

const PROTOCOL_LABELS: Record<CameraProtocol, string> = {
  rtsp: 'RTSP / ONVIF',
  hls: 'HLS (.m3u8)',
  mjpeg: 'HTTP MJPEG',
  snapshot: 'Snapshot JPG',
  webcam: 'Webcam USB / Máy',
};

const CATEGORY_OPTIONS: Array<{ value: IotDeviceCategory; label: string }> = [
  { value: 'light', label: 'Đèn chiếu sáng' },
  { value: 'switch', label: 'Công tắc thông minh' },
  { value: 'ac', label: 'Máy lạnh / Điều hòa' },
  { value: 'fan', label: 'Quạt / Thông gió' },
  { value: 'signage', label: 'Bảng hiệu LED' },
  { value: 'plug', label: 'Ổ cắm thông minh' },
  { value: 'lock', label: 'Khóa cửa điện tử' },
  { value: 'bell', label: 'Chuông báo' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getIotIcon(cat: IotDeviceCategory) {
  switch (cat) {
    case 'light':
      return Lightbulb;
    case 'ac':
    case 'fan':
      return Wind;
    case 'lock':
      return Lock;
    case 'bell':
      return Bell;
    case 'plug':
      return Plug;
    case 'signage':
      return Tv;
    default:
      return Power;
  }
}

/* --- Sub-component: Live Player for HLS / RTSP->HLS / MJPEG / Snapshot / Webcam --- */
const CameraTilePlayer: React.FC<{
  camera: CameraConfig;
  hlsUrl: string | null;
  streaming: boolean;
  recording: boolean;
  token: string;
  onStartStream: () => void;
  onStopStream: () => void;
  onToggleRecord: () => void;
  onWebcamSaved: () => void;
}> = ({
  camera,
  hlsUrl,
  streaming,
  recording,
  token,
  onStartStream,
  onStopStream,
  onToggleRecord,
  onWebcamSaved,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamRecording, setWebcamRecording] = useState(false);
  const [snapshotTick, setSnapshotTick] = useState(0);

  // Attach HLS player for rtsp/hls
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (camera.protocol !== 'hls' && camera.protocol !== 'rtsp') return;

    const targetUrl =
      camera.protocol === 'hls'
        ? camera.url
        : hlsUrl
        ? `${hlsUrl}?token=${encodeURIComponent(token)}`
        : null;

    if (!targetUrl) return;

    if (Hls.isSupported()) {
      const hls = new Hls({ lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.5 });
      hls.loadSource(targetUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      return () => {
        hls.destroy();
      };
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = targetUrl;
      video.play().catch(() => {});
    }
  }, [camera.protocol, camera.url, hlsUrl, token]);

  // Snapshot auto-refresh every 2s
  useEffect(() => {
    if (camera.protocol !== 'snapshot') return;
    const timer = setInterval(() => setSnapshotTick((t) => t + 1), 2000);
    return () => clearInterval(timer);
  }, [camera.protocol]);

  // Cleanup webcam on unmount
  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const toggleWebcam = async () => {
    if (webcamActive) {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
      setWebcamActive(false);
      setWebcamRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      mediaStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setWebcamActive(true);
    } catch (err) {
      showToast(`Không thể mở Webcam: ${(err as Error).message}`, 'error');
    }
  };

  const toggleWebcamRecord = () => {
    if (!mediaStreamRef.current) {
      showToast('Hãy bật Webcam trước khi ghi hình!', 'warning');
      return;
    }
    if (webcamRecording && recorderRef.current) {
      recorderRef.current.stop();
      setWebcamRecording(false);
      return;
    }
    try {
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const rec = new MediaRecorder(mediaStreamRef.current, { mimeType });
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: 'video/webm' });
        if (blob.size === 0) return;
        try {
          const res = await fetch(`/api/cameras/${camera.id}/recordings/upload`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'video/webm',
            },
            body: blob,
          });
          const data = await res.json();
          if (res.ok && data.success) {
            showToast(`Đã lưu bản ghi Webcam vào thư mục lưu trữ: ${data.recording.filename}`, 'success');
            onWebcamSaved();
          } else {
            showToast(data.error || 'Lỗi lưu bản ghi Webcam.', 'error');
          }
        } catch {
          showToast('Không thể upload bản ghi Webcam lên máy chủ.', 'error');
        }
      };
      rec.start(1000);
      recorderRef.current = rec;
      setWebcamRecording(true);
      showToast(`Đang ghi hình từ Webcam "${camera.name}"...`, 'info');
    } catch (err) {
      showToast(`Lỗi ghi hình Webcam: ${(err as Error).message}`, 'error');
    }
  };

  const isRecActive = camera.protocol === 'webcam' ? webcamRecording : recording;

  return (
    <div className="relative bg-slate-950 rounded-xl overflow-hidden border border-slate-700/80 aspect-video flex items-center justify-center group">
      {camera.protocol === 'webcam' && (
        <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
      )}

      {(camera.protocol === 'hls' || camera.protocol === 'rtsp') && (
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          controls
          className="w-full h-full object-cover"
        />
      )}

      {camera.protocol === 'mjpeg' && (
        <img
          src={`/api/cameras/${camera.id}/proxy?token=${encodeURIComponent(token)}`}
          alt={camera.name}
          className="w-full h-full object-cover"
        />
      )}

      {camera.protocol === 'snapshot' && (
        <img
          src={`/api/cameras/${camera.id}/proxy?token=${encodeURIComponent(token)}&t=${snapshotTick}`}
          alt={camera.name}
          className="w-full h-full object-cover"
        />
      )}

      {/* Empty overlay when RTSP not started or Webcam off */}
      {((camera.protocol === 'rtsp' && !streaming) || (camera.protocol === 'webcam' && !webcamActive)) && (
        <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center gap-2 text-slate-300 p-4 text-center">
          <VideoOff className="w-8 h-8 text-slate-500" />
          <p className="text-xs font-bold">{camera.name}</p>
          <p className="text-[10px] text-slate-400">
            {camera.protocol === 'webcam'
              ? 'Bấm để mở Webcam máy tính / điện thoại'
              : 'Bấm "Phát Live" để chuyển đổi luồng RTSP sang HLS'}
          </p>
          <button
            type="button"
            onClick={camera.protocol === 'webcam' ? toggleWebcam : onStartStream}
            className="mt-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{camera.protocol === 'webcam' ? 'Bật Webcam' : 'Phát Live'}</span>
          </button>
        </div>
      )}

      {/* Top overlay status bar */}
      <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-black/65 backdrop-blur-xs text-white text-[10px] font-bold">
          <span className={`w-2 h-2 rounded-full ${isRecActive ? 'bg-rose-500 animate-pulse' : 'bg-emerald-400'}`} />
          <span className="truncate max-w-[140px]">{camera.name}</span>
          <span className="px-1 rounded bg-white/15 text-[9px] font-mono">
            {PROTOCOL_LABELS[camera.protocol]}
          </span>
        </div>
        {isRecActive && (
          <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black animate-pulse">
            ● REC
          </span>
        )}
      </div>

      {/* Bottom control bar */}
      <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1.5 opacity-95">
        <span className="px-2 py-0.5 rounded bg-black/60 text-slate-200 text-[10px] truncate">
          {camera.location || 'Phòng khám'}
        </span>
        <div className="flex items-center gap-1">
          {camera.protocol === 'webcam' && webcamActive && (
            <>
              <button
                type="button"
                onClick={toggleWebcamRecord}
                className={`px-2 py-1 rounded text-[10px] font-bold text-white cursor-pointer ${
                  webcamRecording ? 'bg-rose-600 hover:bg-rose-700' : 'bg-slate-800/90 hover:bg-rose-600'
                }`}
              >
                {webcamRecording ? 'Dừng & Lưu' : '● Ghi hình'}
              </button>
              <button
                type="button"
                onClick={toggleWebcam}
                className="px-2 py-1 rounded bg-slate-800/90 hover:bg-slate-700 text-white text-[10px] font-bold cursor-pointer"
              >
                Tắt Cam
              </button>
            </>
          )}
          {camera.protocol === 'rtsp' && streaming && (
            <button
              type="button"
              onClick={onStopStream}
              className="px-2 py-1 rounded bg-slate-800/90 hover:bg-slate-700 text-white text-[10px] font-bold cursor-pointer"
            >
              Dừng Live
            </button>
          )}
          {camera.protocol !== 'webcam' && (
            <button
              type="button"
              onClick={onToggleRecord}
              className={`px-2 py-1 rounded text-[10px] font-bold text-white cursor-pointer ${
                recording ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-700/90 hover:bg-emerald-600'
              }`}
            >
              {recording ? '■ Dừng ghi' : '● Ghi hình'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const CameraIotHubModal: React.FC<CameraIotHubModalProps> = ({
  isOpen,
  onClose,
  isAdmin = true,
}) => {
  const [activeTab, setActiveTab] = useState<'live' | 'playback' | 'iot'>('live');
  const [gridCols, setGridCols] = useState<1 | 2 | 3>(2);
  const [camOverview, setCamOverview] = useState<CameraOverviewResponse | null>(null);
  const [recordings, setRecordings] = useState<CameraRecordingFile[]>([]);
  const [selectedRecCamera, setSelectedRecCamera] = useState<string>('all');
  const [playingRec, setPlayingRec] = useState<CameraRecordingFile | null>(null);
  const [iotOverview, setIotOverview] = useState<IotOverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Storage Settings form
  const [storagePathInput, setStoragePathInput] = useState('');
  const [segmentSecondsInput, setSegmentSecondsInput] = useState(300);
  const [retentionDaysInput, setRetentionDaysInput] = useState(14);

  // Add Camera form
  const [showAddCamera, setShowAddCamera] = useState(false);
  const [newCamName, setNewCamName] = useState('');
  const [newCamLocation, setNewCamLocation] = useState('Phòng Khám');
  const [newCamProtocol, setNewCamProtocol] = useState<CameraProtocol>('rtsp');
  const [newCamUrl, setNewCamUrl] = useState('');
  const [newCamUser, setNewCamUser] = useState('');
  const [newCamPass, setNewCamPass] = useState('');

  // Add IoT Device form
  const [showAddIot, setShowAddIot] = useState(false);
  const [newIotName, setNewIotName] = useState('');
  const [newIotRoom, setNewIotRoom] = useState('Phòng Khám');
  const [newIotCategory, setNewIotCategory] = useState<IotDeviceCategory>('switch');
  const [newIotProvider, setNewIotProvider] = useState<IotProvider>('tuya_cloud');
  const [newTuyaDeviceId, setNewTuyaDeviceId] = useState('');
  const [newTuyaDpCode, setNewTuyaDpCode] = useState('switch_1');
  const [newHaEntityId, setNewHaEntityId] = useState('');
  const [newWebhookOn, setNewWebhookOn] = useState('');
  const [newWebhookOff, setNewWebhookOff] = useState('');

  // IoT Credentials form
  const [showIotCreds, setShowIotCreds] = useState(false);
  const [tuyaAccessId, setTuyaAccessId] = useState('');
  const [tuyaAccessSecret, setTuyaAccessSecret] = useState('');
  const [tuyaRegion, setTuyaRegion] = useState<'sg' | 'us' | 'eu' | 'cn' | 'in'>('sg');
  const [haUrl, setHaUrl] = useState('');
  const [haToken, setHaToken] = useState('');

  const token = getStoredToken() || '';

  const loadCameraData = useCallback(async () => {
    try {
      const [ovRes, recRes] = await Promise.all([
        fetch('/api/cameras/overview', { headers: getAuthHeaders() }),
        fetch(`/api/cameras/recordings/all?cameraId=${encodeURIComponent(selectedRecCamera)}`, {
          headers: getAuthHeaders(),
        }),
      ]);
      if (ovRes.ok) {
        const data = await ovRes.json();
        setCamOverview(data);
        setStoragePathInput(data.storageSettings?.storagePath || '');
        setSegmentSecondsInput(data.storageSettings?.segmentSeconds || 300);
        setRetentionDaysInput(data.storageSettings?.retentionDays || 14);
      }
      if (recRes.ok) {
        const recData = await recRes.json();
        setRecordings(recData.recordings || []);
      }
    } catch {}
  }, [selectedRecCamera]);

  const loadIotData = useCallback(async () => {
    try {
      const res = await fetch('/api/iot/overview', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setIotOverview(data);
        setTuyaRegion((data.credentialsStatus?.tuyaRegion as any) || 'sg');
        setHaUrl(data.credentialsStatus?.haBaseUrl || '');
      }
    } catch {}
  }, []);

  const refreshAll = useCallback(async () => {
    setIsLoading(true);
    await Promise.all([loadCameraData(), loadIotData()]);
    setIsLoading(false);
  }, [loadCameraData, loadIotData]);

  useEffect(() => {
    if (isOpen) {
      refreshAll();
    }
  }, [isOpen, refreshAll]);

  useEffect(() => {
    if (isOpen && activeTab === 'playback') {
      loadCameraData();
    }
  }, [selectedRecCamera, activeTab, isOpen, loadCameraData]);

  if (!isOpen) return null;

  const handleSaveStorageSettings = async () => {
    try {
      const res = await fetch('/api/cameras/storage/settings', {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          storagePath: storagePathInput,
          segmentSeconds: segmentSecondsInput,
          retentionDays: retentionDaysInput,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`Đã cập nhật thư mục lưu trữ Camera: ${data.storageSettings.storagePath}`, 'success');
        loadCameraData();
      } else {
        showToast(data.error || 'Không thể lưu cấu hình thư mục.', 'error');
      }
    } catch {
      showToast('Lỗi kết nối khi lưu cấu hình thư mục.', 'error');
    }
  };

  const handleAddCamera = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCamName.trim()) {
      showToast('Vui lòng nhập tên camera.', 'warning');
      return;
    }
    if (newCamProtocol !== 'webcam' && !newCamUrl.trim()) {
      showToast('Vui lòng nhập đường dẫn RTSP / HLS / HTTP của camera.', 'warning');
      return;
    }
    try {
      const res = await fetch('/api/cameras', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          name: newCamName,
          location: newCamLocation,
          protocol: newCamProtocol,
          url: newCamUrl,
          username: newCamUser,
          password: newCamPass,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`Đã thêm camera "${newCamName}"!`, 'success');
        setShowAddCamera(false);
        setNewCamName('');
        setNewCamUrl('');
        setNewCamUser('');
        setNewCamPass('');
        loadCameraData();
      } else {
        showToast(data.error || 'Không thể thêm camera.', 'error');
      }
    } catch {
      showToast('Lỗi kết nối khi thêm camera.', 'error');
    }
  };

  const handleDeleteCamera = async (cam: CameraConfig) => {
    const ok = await showConfirm({
      title: 'Xóa Camera',
      message: `Bạn có chắc muốn xóa camera "${cam.name}" khỏi hệ thống? (Video đã lưu trong thư mục sẽ vẫn được giữ lại.)`,
      danger: true,
      confirmText: 'Xóa camera',
    });
    if (!ok) return;
    const res = await fetch(`/api/cameras/${cam.id}`, { method: 'DELETE', headers: getAuthHeaders() });
    if (res.ok) {
      showToast(`Đã xóa camera "${cam.name}".`, 'info');
      loadCameraData();
    }
  };

  const handleStreamAction = async (camId: string, action: 'start' | 'stop') => {
    const res = await fetch(`/api/cameras/${camId}/stream/${action}`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const data = await res.json();
    if (!res.ok || data.success === false) {
      showToast(data.error || 'Không thể điều khiển luồng video.', 'error');
    }
    loadCameraData();
  };

  const handleToggleRecord = async (camId: string, currentlyRecording: boolean) => {
    const action = currentlyRecording ? 'stop' : 'start';
    const res = await fetch(`/api/cameras/${camId}/record/${action}`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast(currentlyRecording ? 'Đã dừng ghi hình camera.' : 'Đang ghi hình camera vào thư mục lưu trữ!', 'success');
    } else {
      showToast(data.error || 'Không thể bật/tắt ghi hình.', 'error');
    }
    loadCameraData();
  };

  const handleDeleteRecording = async (rec: CameraRecordingFile) => {
    const ok = await showConfirm({
      title: 'Xóa bản ghi video',
      message: `Xóa vĩnh viễn video "${rec.filename}"?`,
      danger: true,
      confirmText: 'Xóa video',
    });
    if (!ok) return;
    const res = await fetch(
      `/api/cameras/${rec.cameraId}/recordings?file=${encodeURIComponent(rec.id)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    );
    if (res.ok) {
      if (playingRec?.id === rec.id && playingRec?.cameraId === rec.cameraId) {
        setPlayingRec(null);
      }
      showToast('Đã xóa bản ghi video.', 'info');
      loadCameraData();
    }
  };

  const handleToggleIot = async (device: IotDeviceConfig) => {
    try {
      const res = await fetch(`/api/iot/devices/${device.id}/toggle`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ state: !device.isOn }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`${device.name}: ${!device.isOn ? 'ĐÃ BẬT' : 'ĐÃ TẮT'}`, 'success');
      } else {
        showToast(data.error || 'Lỗi điều khiển thiết bị IoT.', 'error');
      }
      loadIotData();
    } catch {
      showToast('Không thể kết nối tới máy chủ điều khiển IoT.', 'error');
    }
  };

  const handleRunScene = async (sceneId: string, sceneName: string) => {
    const res = await fetch(`/api/iot/scenes/${sceneId}/run`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const data = await res.json();
    if (data.success) {
      const camNote = data.camerasRecordingStarted
        ? ` • Đã bật ghi ${data.camerasRecordingStarted} camera`
        : '';
      showToast(`Đã chạy kịch bản "${sceneName}" (${data.executedCount} thiết bị)${camNote}`, 'success');
    } else {
      showToast(`Kịch bản "${sceneName}" có lỗi: ${(data.errors || []).join('; ')}`, 'warning');
    }
    loadIotData();
    loadCameraData();
  };

  const handleAddIotDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIotName.trim()) {
      showToast('Vui lòng nhập tên thiết bị.', 'warning');
      return;
    }
    const res = await fetch('/api/iot/devices', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({
        name: newIotName,
        room: newIotRoom,
        category: newIotCategory,
        provider: newIotProvider,
        isOn: false,
        tuyaDeviceId: newTuyaDeviceId,
        tuyaDpCode: newTuyaDpCode,
        haEntityId: newHaEntityId,
        webhookOnUrl: newWebhookOn,
        webhookOffUrl: newWebhookOff,
      }),
    });
    if (res.ok) {
      showToast(`Đã thêm thiết bị "${newIotName}"!`, 'success');
      setShowAddIot(false);
      setNewIotName('');
      setNewTuyaDeviceId('');
      setNewHaEntityId('');
      setNewWebhookOn('');
      setNewWebhookOff('');
      loadIotData();
    }
  };

  const handleDeleteIotDevice = async (device: IotDeviceConfig) => {
    const ok = await showConfirm({
      title: 'Xóa thiết bị IoT',
      message: `Xóa thiết bị "${device.name}" khỏi trung tâm điều khiển?`,
      danger: true,
      confirmText: 'Xóa',
    });
    if (!ok) return;
    const res = await fetch(`/api/iot/devices/${device.id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (res.ok) {
      showToast(`Đã xóa thiết bị "${device.name}".`, 'info');
      loadIotData();
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: any = {};
    if (tuyaAccessId.trim() || tuyaAccessSecret.trim()) {
      payload.tuya = { accessId: tuyaAccessId, accessSecret: tuyaAccessSecret, region: tuyaRegion };
    }
    if (haUrl.trim() || haToken.trim()) {
      payload.homeAssistant = { baseUrl: haUrl, token: haToken };
    }
    const res = await fetch('/api/iot/credentials', {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      showToast('Đã lưu cấu hình kết nối Tuya Cloud & Home Assistant an toàn vào SQLite!', 'success');
      setTuyaAccessSecret('');
      setHaToken('');
      setShowIotCreds(false);
      loadIotData();
    }
  };

  const statusMap = new Map((camOverview?.statuses || []).map((s) => [s.cameraId, s]));
  const gridClass = gridCols === 1 ? 'grid-cols-1' : gridCols === 3 ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 md:grid-cols-2';

  return (
    <div
      className="no-print fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl max-h-[92vh] bg-white dark:bg-[#0f1623] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-slate-900 via-emerald-950 to-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-600/30 border border-emerald-400/40 flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black tracking-tight uppercase truncate">
                Trung Tâm Camera An Ninh (NVR) &amp; IoT Thông Minh
              </h2>
              <p className="text-[11px] text-emerald-200/80 truncate">
                RTSP / ONVIF / HLS / MJPEG / Webcam • Lưu trữ xem lại tùy chỉnh • Công tắc Tuya, Home Assistant &amp; LAN
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await fetch('/api/export/dataset/iot_camera?format=json', { headers: getAuthHeaders() });
                  if (!res.ok) throw new Error(`HTTP ${res.status}`);
                  const blob = await res.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `Camera_IoT_Safe_${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                  showToast('Đã xuất cấu hình Camera & IoT (đã ẩn toàn bộ mật khẩu/secret)!', 'success');
                } catch (err: any) {
                  showToast(err?.message || 'Lỗi xuất cấu hình.', 'error');
                }
              }}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
              title="Xuất cấu hình Camera & IoT an toàn (đã khử mật khẩu/token)"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Xuất JSON</span>
            </button>
            <button
              type="button"
              onClick={refreshAll}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              title="Làm mới trạng thái"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-white/10 hover:bg-rose-600 text-white cursor-pointer"
              aria-label="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-2.5 bg-slate-100 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0 overflow-x-auto">
          {[
            { id: 'live', label: `📹 Xem Trực Tiếp (${camOverview?.cameras?.length || 0})` },
            { id: 'playback', label: `🎞️ Lưu Trữ & Xem Lại (${recordings.length})` },
            { id: 'iot', label: `⚡ Công Tắc IoT & Tuya (${iotOverview?.devices?.length || 0})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3.5 py-2 text-xs font-bold rounded-t-lg border-b-2 transition-all whitespace-nowrap cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-[#0f1623] text-emerald-700 dark:text-emerald-400 border-emerald-600'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* ================= TAB 1: LIVE CAMERAS ================= */}
          {activeTab === 'live' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span
                    className={`px-2 py-1 rounded-md font-bold flex items-center gap-1 ${
                      camOverview?.ffmpegAvailable
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                        : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                    }`}
                  >
                    {camOverview?.ffmpegAvailable ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {camOverview?.ffmpegAvailable
                        ? 'ffmpeg Sẵn Sàng (RTSP → HLS & Ghi MP4)'
                        : 'Thiếu ffmpeg (Chỉ xem HLS/MJPEG/Webcam)'}
                    </span>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px] font-bold">
                    {([1, 2, 3] as const).map((cols) => (
                      <button
                        key={cols}
                        type="button"
                        onClick={() => setGridCols(cols)}
                        className={`px-2 py-1 rounded-md cursor-pointer flex items-center gap-1 ${
                          gridCols === cols
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Grid className="w-3 h-3" />
                        {cols}x{cols === 1 ? 1 : cols}
                      </button>
                    ))}
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowAddCamera((v) => !v)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm Camera</span>
                    </button>
                  )}
                </div>
              </div>

              {showAddCamera && (
                <form
                  onSubmit={handleAddCamera}
                  className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-black text-emerald-900 dark:text-emerald-200 uppercase">
                      Thêm Camera Mới (Hỗ Trợ Tất Cả Các Loại)
                    </h4>
                    <div className="flex flex-wrap gap-1">
                      {RTSP_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setNewCamProtocol('rtsp');
                            setNewCamUrl(p.template);
                          }}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-[10px] font-bold text-emerald-800 dark:text-emerald-300 cursor-pointer"
                        >
                          Mẫu {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <input
                      type="text"
                      value={newCamName}
                      onChange={(e) => setNewCamName(e.target.value)}
                      placeholder="Tên camera (VD: Cổng Chính, Quầy Thuốc)"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      required
                    />
                    <input
                      type="text"
                      value={newCamLocation}
                      onChange={(e) => setNewCamLocation(e.target.value)}
                      placeholder="Vị trí (VD: Phòng Khám, Hành Lang)"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <select
                      value={newCamProtocol}
                      onChange={(e) => setNewCamProtocol(e.target.value as CameraProtocol)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    >
                      {Object.entries(PROTOCOL_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                  {newCamProtocol !== 'webcam' && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                      <input
                        type="text"
                        value={newCamUrl}
                        onChange={(e) => setNewCamUrl(e.target.value)}
                        placeholder="URL: rtsp://... hoặc https://.../live.m3u8 hoặc http://.../video.mjpeg"
                        className="sm:col-span-6 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                        required
                      />
                      <input
                        type="text"
                        value={newCamUser}
                        onChange={(e) => setNewCamUser(e.target.value)}
                        placeholder="User (tùy chọn)"
                        className="sm:col-span-3 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <input
                        type="password"
                        value={newCamPass}
                        onChange={(e) => setNewCamPass(e.target.value)}
                        placeholder="Mật khẩu (tùy chọn)"
                        className="sm:col-span-3 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddCamera(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                    >
                      Lưu Camera
                    </button>
                  </div>
                </form>
              )}

              {(camOverview?.cameras || []).length === 0 ? (
                <div className="p-10 text-center rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 space-y-2">
                  <Video className="w-10 h-10 text-slate-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    Chưa có camera nào được cấu hình
                  </p>
                  <p className="text-xs text-slate-500">
                    Bấm <strong>&ldquo;Thêm Camera&rdquo;</strong> để kết nối Camera Hikvision, Dahua, Ezviz, Imou, Tapo (RTSP/ONVIF), luồng HLS/MJPEG hoặc Webcam USB/Laptop.
                  </p>
                </div>
              ) : (
                <div className={`grid ${gridClass} gap-3`}>
                  {(camOverview?.cameras || []).map((cam) => {
                    const st = statusMap.get(cam.id);
                    return (
                      <div key={cam.id} className="space-y-1">
                        <CameraTilePlayer
                          camera={cam}
                          hlsUrl={st?.hlsUrl || null}
                          streaming={Boolean(st?.streaming)}
                          recording={Boolean(st?.recording)}
                          token={token}
                          onStartStream={() => handleStreamAction(cam.id, 'start')}
                          onStopStream={() => handleStreamAction(cam.id, 'stop')}
                          onToggleRecord={() => handleToggleRecord(cam.id, Boolean(st?.recording))}
                          onWebcamSaved={loadCameraData}
                        />
                        {isAdmin && (
                          <div className="flex items-center justify-between px-1 text-[10px] text-slate-500">
                            <span className="truncate font-mono">{cam.url || 'Webcam thiết bị cục bộ'}</span>
                            <button
                              type="button"
                              onClick={() => handleDeleteCamera(cam)}
                              className="text-rose-500 hover:underline flex items-center gap-0.5 cursor-pointer shrink-0 ml-2"
                            >
                              <Trash2 className="w-3 h-3" />
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 2: PLAYBACK & STORAGE PATH ================= */}
          {activeTab === 'playback' && (
            <div className="space-y-4">
              {/* Storage Configuration Card */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FolderOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <h4 className="text-xs font-black uppercase text-slate-800 dark:text-slate-100">
                      Chỉ Định Thư Mục Lưu Trữ Video Camera (NVR)
                    </h4>
                  </div>
                  <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    <HardDrive className="w-3.5 h-3.5 inline mr-1 text-emerald-500" />
                    {camOverview?.storageStats?.totalFiles || 0} video • {formatBytes(camOverview?.storageStats?.totalBytes || 0)}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs">
                  <div className="md:col-span-6">
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      Đường dẫn thư mục lưu video (trong Docker hoặc ổ đĩa thật)
                    </label>
                    <input
                      type="text"
                      value={storagePathInput}
                      onChange={(e) => setStoragePathInput(e.target.value)}
                      placeholder="/app/server_data/camera_recordings"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Độ dài mỗi đoạn</label>
                    <select
                      value={segmentSecondsInput}
                      onChange={(e) => setSegmentSecondsInput(Number(e.target.value))}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-bold"
                    >
                      <option value={180}>3 phút</option>
                      <option value={300}>5 phút</option>
                      <option value={600}>10 phút</option>
                      <option value={900}>15 phút</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Tự động lưu giữ</label>
                    <select
                      value={retentionDaysInput}
                      onChange={(e) => setRetentionDaysInput(Number(e.target.value))}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-bold"
                    >
                      <option value={7}>7 ngày</option>
                      <option value={14}>14 ngày</option>
                      <option value={30}>30 ngày</option>
                      <option value={90}>90 ngày</option>
                    </select>
                  </div>
                  <div className="md:col-span-2 flex items-end">
                    <button
                      type="button"
                      onClick={handleSaveStorageSettings}
                      disabled={!isAdmin}
                      className="w-full py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white font-bold cursor-pointer"
                    >
                      Lưu Thư Mục
                    </button>
                  </div>
                </div>
              </div>

              {/* Playback Player & Recordings List */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 bg-slate-950 rounded-xl overflow-hidden border border-slate-800 aspect-video flex flex-col items-center justify-center relative">
                  {playingRec ? (
                    <>
                      <video
                        key={`${playingRec.cameraId}/${playingRec.id}`}
                        src={`/api/cameras/${playingRec.cameraId}/recordings/play?file=${encodeURIComponent(
                          playingRec.id
                        )}&token=${encodeURIComponent(token)}`}
                        controls
                        autoPlay
                        className="w-full h-full object-contain"
                      />
                      <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-mono">
                        {playingRec.cameraName} • {playingRec.date} • {playingRec.filename}
                      </div>
                    </>
                  ) : (
                    <div className="text-center text-slate-400 p-6 space-y-2">
                      <Film className="w-10 h-10 mx-auto text-slate-600" />
                      <p className="text-xs font-bold">Chọn một bản ghi bên phải để xem lại (Hỗ trợ tua mượt)</p>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 flex flex-col border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden max-h-[420px]">
                  <div className="px-3 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold">Danh sách Video Ghi Hình</span>
                    <select
                      value={selectedRecCamera}
                      onChange={(e) => setSelectedRecCamera(e.target.value)}
                      className="text-[11px] px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                    >
                      <option value="all">Tất cả Camera</option>
                      {(camOverview?.cameras || []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                    {recordings.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        Chưa có video nào được lưu trong thư mục.
                      </div>
                    ) : (
                      recordings.map((rec) => (
                        <div
                          key={`${rec.cameraId}-${rec.id}`}
                          className={`p-2.5 flex items-center justify-between gap-2 text-xs hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 ${
                            playingRec?.id === rec.id && playingRec?.cameraId === rec.cameraId
                              ? 'bg-emerald-50 dark:bg-emerald-950/40'
                              : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setPlayingRec(rec)}
                            className="flex-1 text-left min-w-0 cursor-pointer"
                          >
                            <div className="font-bold truncate text-slate-800 dark:text-slate-100">
                              {rec.cameraName} — {rec.filename}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {rec.date} • {formatBytes(rec.sizeBytes)}
                            </div>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <a
                              href={`/api/cameras/${rec.cameraId}/recordings/play?file=${encodeURIComponent(
                                rec.id
                              )}&download=1&token=${encodeURIComponent(token)}`}
                              className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-emerald-600"
                              title="Tải video"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleDeleteRecording(rec)}
                                className="p-1.5 rounded hover:bg-rose-100 dark:hover:bg-rose-950 text-rose-500 cursor-pointer"
                                title="Xóa video"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 3: IOT SMART SWITCHES (TUYA / HA / WEBHOOK) ================= */}
          {activeTab === 'iot' && (
            <div className="space-y-4">
              {/* Smart Scenes Bar */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-black uppercase text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-amber-500" />
                    Kịch Bản Thông Minh Phòng Khám (1-Click)
                  </h4>
                  {isAdmin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowIotCreds((v) => !v)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Sliders className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Cấu hình Tuya / Home Assistant</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddIot((v) => !v)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Thêm Công Tắc</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(iotOverview?.scenes || []).map((sc) => {
                    const SceneIcon =
                      sc.icon === 'sun'
                        ? Sun
                        : sc.icon === 'moon'
                        ? Moon
                        : sc.icon === 'shield'
                        ? Shield
                        : Stethoscope;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => handleRunScene(sc.id, sc.name)}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-500 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/30 text-left transition-all flex items-start gap-2.5 cursor-pointer"
                      >
                        <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                          <SceneIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                            {sc.name}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                            {sc.description}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tuya / Home Assistant Credentials Panel */}
              {showIotCreds && (
                <form
                  onSubmit={handleSaveCredentials}
                  className="p-4 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-950/20 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="font-black uppercase text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                      <Settings className="w-4 h-4" />
                      Kết Nối Tài Khoản Tuya Cloud OpenAPI v2.0 &amp; Home Assistant
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      value={tuyaAccessId}
                      onChange={(e) => setTuyaAccessId(e.target.value)}
                      placeholder={
                        iotOverview?.credentialsStatus.tuyaConfigured
                          ? `Access ID (${iotOverview.credentialsStatus.tuyaAccessIdMasked})`
                          : 'Tuya Access ID'
                      }
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                    <input
                      type="password"
                      value={tuyaAccessSecret}
                      onChange={(e) => setTuyaAccessSecret(e.target.value)}
                      placeholder="Tuya Access Secret"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                    <select
                      value={tuyaRegion}
                      onChange={(e) => setTuyaRegion(e.target.value as any)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    >
                      <option value="sg">Singapore (Việt Nam khuyên dùng)</option>
                      <option value="us">US West</option>
                      <option value="eu">Central Europe</option>
                      <option value="cn">China</option>
                      <option value="in">India</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={haUrl}
                      onChange={(e) => setHaUrl(e.target.value)}
                      placeholder="Home Assistant URL (VD: http://192.168.0.10:8123)"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                    <input
                      type="password"
                      value={haToken}
                      onChange={(e) => setHaToken(e.target.value)}
                      placeholder="Home Assistant Long-Lived Access Token"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowIotCreds(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold cursor-pointer"
                    >
                      Đóng
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white font-bold cursor-pointer"
                    >
                      Lưu Cấu Hình IoT
                    </button>
                  </div>
                </form>
              )}

              {/* Add IoT Device Form */}
              {showAddIot && (
                <form
                  onSubmit={handleAddIotDevice}
                  className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3 text-xs"
                >
                  <h4 className="font-black uppercase text-emerald-900 dark:text-emerald-200">
                    Thêm Công Tắc / Thiết Bị Thông Minh Mới
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <input
                      type="text"
                      value={newIotName}
                      onChange={(e) => setNewIotName(e.target.value)}
                      placeholder="Tên thiết bị (VD: Công tắc Đèn)"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      required
                    />
                    <input
                      type="text"
                      value={newIotRoom}
                      onChange={(e) => setNewIotRoom(e.target.value)}
                      placeholder="Phòng / Khu vực"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <select
                      value={newIotCategory}
                      onChange={(e) => setNewIotCategory(e.target.value as IotDeviceCategory)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    >
                      {CATEGORY_OPTIONS.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newIotProvider}
                      onChange={(e) => setNewIotProvider(e.target.value as IotProvider)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    >
                      <option value="tuya_cloud">Tuya Cloud (Smart Life)</option>
                      <option value="home_assistant">Home Assistant (Zigbee/Aqara)</option>
                      <option value="http_webhook">HTTP LAN (Shelly/Tasmota/ESP32)</option>
                      <option value="virtual">Mô phỏng thử nghiệm</option>
                    </select>
                  </div>

                  {newIotProvider === 'tuya_cloud' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        value={newTuyaDeviceId}
                        onChange={(e) => setNewTuyaDeviceId(e.target.value)}
                        placeholder="Tuya Device ID (lấy từ Tuya IoT Platform)"
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                      <input
                        type="text"
                        value={newTuyaDpCode}
                        onChange={(e) => setNewTuyaDpCode(e.target.value)}
                        placeholder="DP Code (VD: switch_1, switch_2, switch_led)"
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </div>
                  )}

                  {newIotProvider === 'home_assistant' && (
                    <input
                      type="text"
                      value={newHaEntityId}
                      onChange={(e) => setNewHaEntityId(e.target.value)}
                      placeholder="Entity ID (VD: switch.den_phong_kham, light.phong_cho)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  )}

                  {newIotProvider === 'http_webhook' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="url"
                        value={newWebhookOn}
                        onChange={(e) => setNewWebhookOn(e.target.value)}
                        placeholder="URL khi BẬT (VD: http://192.168.0.50/relay/0?turn=on)"
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                      <input
                        type="url"
                        value={newWebhookOff}
                        onChange={(e) => setNewWebhookOff(e.target.value)}
                        placeholder="URL khi TẮT (VD: http://192.168.0.50/relay/0?turn=off)"
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddIot(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold cursor-pointer"
                    >
                      Thêm Thiết Bị
                    </button>
                  </div>
                </form>
              )}

              {/* Devices Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {(iotOverview?.devices || []).map((dev) => {
                  const Icon = getIotIcon(dev.category);
                  const providerBadge =
                    dev.provider === 'tuya_cloud'
                      ? 'Tuya Cloud'
                      : dev.provider === 'home_assistant'
                      ? 'Home Assistant'
                      : dev.provider === 'http_webhook'
                      ? 'LAN Webhook'
                      : 'Mô phỏng';
                  return (
                    <div
                      key={dev.id}
                      className={`p-4 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                        dev.isOn
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-400/70 shadow-sm'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                            dev.isOn
                              ? 'bg-emerald-600 text-white shadow-sm'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                          }`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleIot(dev)}
                          className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer flex items-center ${
                            dev.isOn ? 'bg-emerald-600 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                          }`}
                          aria-label={`Bật/tắt ${dev.name}`}
                        >
                          <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
                        </button>
                      </div>

                      <div>
                        <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
                          {dev.name}
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center justify-between mt-1">
                          <span>{dev.room}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono font-bold">
                            {providerBadge}
                          </span>
                        </div>
                        {dev.lastError && (
                          <div className="mt-1.5 text-[10px] text-rose-600 dark:text-rose-400 truncate" title={dev.lastError}>
                            ⚠ {dev.lastError}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800 text-[10px]">
                        <span className={`font-bold ${dev.isOn ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`}>
                          {dev.isOn ? '● ĐANG BẬT' : '○ ĐÃ TẮT'}
                        </span>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleDeleteIotDevice(dev)}
                            className="text-rose-500 hover:underline cursor-pointer"
                          >
                            Xóa
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
