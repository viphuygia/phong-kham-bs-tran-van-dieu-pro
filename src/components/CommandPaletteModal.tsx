import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  User,
  Pill,
  Camera,
  Wifi,
  BarChart3,
  Scale,
  Lock,
  Palette,
  Stethoscope,
  X,
  CornerDownLeft,
  Sparkles,
  FileText,
  Download,
  Plug,
} from 'lucide-react';
import type { Patient, MedicationCatalogItem } from '../types/medical';
import type { ClinicThemeMode, ClinicLayoutMode } from '../types/theme';
import { matchesVietnameseSearch } from '../utils/vietnameseSearch';

interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  patients: Patient[];
  catalog: MedicationCatalogItem[];
  onSelectPatient: (patientId: string) => void;
  onOpenCameraIot: () => void;
  onOpenRemoteAccess: () => void;
  onOpenExportHub?: () => void;
  onOpenMcpServer?: () => void;
  onOpenReports: () => void;
  onOpenLegal: () => void;
  onOpenPharmacy: () => void;
  onOpenAi: () => void;
  onLockApp: () => void;
  onNavigateTab: (tab: 'consultation' | 'patients' | 'prescriptions' | 'print') => void;
  onThemeChange: (theme: ClinicThemeMode) => void;
  onLayoutChange: (layout: ClinicLayoutMode) => void;
}

interface PaletteEntry {
  id: string;
  group: 'Hành động nhanh' | 'Bệnh nhân' | 'Thuốc (3.100+ biệt dược)' | 'Giao diện';
  title: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
  run: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  patients,
  catalog,
  onSelectPatient,
  onOpenCameraIot,
  onOpenRemoteAccess,
  onOpenExportHub,
  onOpenMcpServer,
  onOpenReports,
  onOpenLegal,
  onOpenPharmacy,
  onOpenAi,
  onLockApp,
  onNavigateTab,
  onThemeChange,
  onLayoutChange,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [isOpen]);

  const actions = useMemo<PaletteEntry[]>(
    () => [
      {
        id: 'act-consult',
        group: 'Hành động nhanh',
        title: 'Khám Bệnh & Kê Toa Thuốc',
        subtitle: 'Chuyển tới màn hình khám chính (Alt+1)',
        icon: Stethoscope,
        run: () => onNavigateTab('consultation'),
      },
      {
        id: 'act-camera-iot',
        group: 'Hành động nhanh',
        title: 'Trung Tâm Camera An Ninh (NVR) & IoT Tuya',
        subtitle: 'Xem live RTSP/HLS/MJPEG/Webcam, lưu trữ & công tắc thông minh',
        icon: Camera,
        run: onOpenCameraIot,
      },
      {
        id: 'act-remote',
        group: 'Hành động nhanh',
        title: 'Kết Nối Từ Xa, Mạng LAN & Sao Lưu SQLite Nóng',
        subtitle: 'Bật/tắt Cloudflare Tunnel, QR Wi-Fi & tạo bản sao lưu 1-Click',
        icon: Wifi,
        run: onOpenRemoteAccess,
      },
      ...(onOpenExportHub
        ? [
            {
              id: 'act-export-hub',
              group: 'Hành động nhanh' as const,
              title: 'Trung Tâm Xuất Dữ Liệu (CSV / Excel / JSON / Mã Hóa)',
              subtitle: 'Xuất 7 phân hệ, sao lưu AES-256-GCM & snapshot SQLite',
              icon: Download,
              run: onOpenExportHub,
            },
          ]
        : []),
      ...(onOpenMcpServer
        ? [
            {
              id: 'act-mcp-server',
              group: 'Hành động nhanh' as const,
              title: 'MCP AI Server & Hướng Dẫn Kết Nối (ChatGPT / Gemini / Claude)',
              subtitle: 'Quản lý API Keys SHA-256, 10 tools & cấu hình copy-paste',
              icon: Plug,
              run: onOpenMcpServer,
            },
          ]
        : []),
      {
        id: 'act-pharmacy',
        group: 'Hành động nhanh',
        title: 'Quản Lý Kho Thuốc Phòng Khám',
        subtitle: `${catalog.length.toLocaleString('vi-VN')} biệt dược Việt Nam`,
        icon: Pill,
        run: onOpenPharmacy,
      },
      {
        id: 'act-reports',
        group: 'Hành động nhanh',
        title: 'Báo Cáo Thống Kê & Doanh Thu',
        subtitle: 'Xuất CSV doanh thu, tồn kho & hạn sử dụng',
        icon: BarChart3,
        run: onOpenReports,
      },
      {
        id: 'act-legal',
        group: 'Hành động nhanh',
        title: 'Kiểm Định Pháp Lý Y Tế Việt Nam & Audit Logs',
        subtitle: 'Luật 15/2023, TT 26/2025/TT-BYT, Luật 91/2025/QH15',
        icon: Scale,
        run: onOpenLegal,
      },
      {
        id: 'act-ai',
        group: 'Hành động nhanh',
        title: 'Trợ Lý Dược Lâm Sàng Gemini AI',
        subtitle: 'Đánh giá ma trận an toàn đơn thuốc 5 tầng',
        icon: Sparkles,
        run: onOpenAi,
      },
      {
        id: 'act-rx-list',
        group: 'Hành động nhanh',
        title: 'Hồ Sơ Toa Thuốc Đã Kê',
        subtitle: 'Tìm kiếm & in lại toa thuốc cũ (Alt+3)',
        icon: FileText,
        run: () => onNavigateTab('prescriptions'),
      },
      {
        id: 'act-lock',
        group: 'Hành động nhanh',
        title: 'Khóa Màn Hình PIN Bảo Mật',
        subtitle: 'Bảo vệ hồ sơ bệnh nhân khi rời bàn khám',
        icon: Lock,
        run: onLockApp,
      },
      {
        id: 'theme-dark',
        group: 'Giao diện',
        title: 'Giao diện: Y Tế Tối BS. Diệu',
        subtitle: 'Chủ đề tối lục bảo mặc định',
        icon: Palette,
        run: () => onThemeChange('classic-dark'),
      },
      {
        id: 'theme-light',
        group: 'Giao diện',
        title: 'Giao diện: Sáng Lâm Sàng (Chống chói)',
        subtitle: 'Tông kem ngọc dịu mắt cho phòng nhiều đèn',
        icon: Palette,
        run: () => onThemeChange('clinical-light'),
      },
      {
        id: 'theme-ocean',
        group: 'Giao diện',
        title: 'Giao diện: Xanh Bệnh Viện Quốc Tế',
        subtitle: 'Ocean Blue chuyên nghiệp',
        icon: Palette,
        run: () => onThemeChange('ocean-medical'),
      },
      {
        id: 'theme-hc',
        group: 'Giao diện',
        title: 'Giao diện: Tương Phản Cao & Chữ Lớn',
        subtitle: 'Dễ nhìn khi làm việc nhiều giờ',
        icon: Palette,
        run: () => onThemeChange('high-contrast'),
      },
      {
        id: 'layout-focus',
        group: 'Giao diện',
        title: 'Bố cục: Tập Trung Kê Đơn',
        subtitle: 'Mở rộng tối đa vùng khám & kê toa',
        icon: Palette,
        run: () => onLayoutChange('focus-prescribing'),
      },
      {
        id: 'layout-compact',
        group: 'Giao diện',
        title: 'Bố cục: Gọn Gàng (Không Cuộn)',
        subtitle: 'Tối ưu màn hình Full HD 1080p',
        icon: Palette,
        run: () => onLayoutChange('compact-pro'),
      },
    ],
    [
      catalog.length,
      onNavigateTab,
      onOpenCameraIot,
      onOpenRemoteAccess,
      onOpenPharmacy,
      onOpenReports,
      onOpenLegal,
      onOpenAi,
      onLockApp,
      onThemeChange,
      onLayoutChange,
    ]
  );

  const results = useMemo<PaletteEntry[]>(() => {
    const q = query.trim();
    const matchedActions = q
      ? actions.filter((a) => matchesVietnameseSearch(`${a.title} ${a.subtitle} ${a.group}`, q))
      : actions.slice(0, 9);

    const matchedPatients: PaletteEntry[] = (q
      ? patients.filter((p) =>
          matchesVietnameseSearch(`${p.fullName} ${p.patientCode} ${p.phone} ${p.nationalId || ''}`, q)
        )
      : patients.slice(0, 4)
    )
      .slice(0, 6)
      .map((p) => ({
        id: `pat-${p.id}`,
        group: 'Bệnh nhân',
        title: `${p.fullName} (${p.patientCode})`,
        subtitle: `Năm sinh: ${p.birthYear} • SĐT: ${p.phone || 'Chưa có'}${p.nationalId ? ` • CCCD: ${p.nationalId}` : ''}`,
        icon: User,
        run: () => onSelectPatient(p.id),
      }));

    const matchedDrugs: PaletteEntry[] = q
      ? catalog
          .filter((d) => matchesVietnameseSearch(`${d.name} ${d.activeIngredient || ''} ${d.category}`, q))
          .slice(0, 6)
          .map((d) => ({
            id: `drug-${d.id}`,
            group: 'Thuốc (3.100+ biệt dược)',
            title: `${d.name}${d.strength ? ` (${d.strength})` : ''}`,
            subtitle: `${d.activeIngredient || 'Đang cập nhật'} • ${d.category}`,
            icon: Pill,
            run: onOpenPharmacy,
          }))
      : [];

    return [...matchedActions, ...matchedPatients, ...matchedDrugs];
  }, [query, actions, patients, catalog, onSelectPatient, onOpenPharmacy]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => Math.min(prev + 1, Math.max(0, results.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault();
      results[activeIndex].run();
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[9999] bg-slate-950/70 backdrop-blur-sm flex items-start justify-center pt-[10vh] p-3"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-white/95 dark:bg-[#0f1623]/95 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Tìm bệnh nhân, thuốc, CCCD, mở Camera/IoT, đổi giao diện..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
            aria-label="Đóng tìm kiếm nhanh"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Không tìm thấy kết quả phù hợp với &ldquo;{query}&rdquo;
            </div>
          ) : (
            results.map((entry, idx) => {
              const Icon = entry.icon;
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    entry.run();
                    onClose();
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-bold truncate">{entry.title}</div>
                    <div
                      className={`text-[10px] truncate ${
                        isSelected ? 'text-emerald-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {entry.group} • {entry.subtitle}
                    </div>
                  </div>
                  {isSelected && <CornerDownLeft className="w-4 h-4 shrink-0 opacity-80" />}
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[10px] text-slate-500">
          <span>↑ ↓ di chuyển • Enter thực hiện • Esc đóng</span>
          <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
            Command Palette (Ctrl+K)
          </span>
        </div>
      </div>
    </div>
  );
};
