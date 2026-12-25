import React, { useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileJson,
  FileText,
  Lock,
  Database,
  X,
  Users,
  Pill,
  BarChart3,
  Shield,
  Camera,
  Package,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import {
  downloadServerDataset,
  downloadEncryptedBackup,
  downloadSqliteHotSnapshot,
} from '../utils/exportEngine';
import { showToast } from '../utils/uiFeedback';

interface DataExportHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  isAdmin: boolean;
  counts: {
    patients: number;
    prescriptions: number;
    drugs: number;
  };
}

interface DatasetCard {
  id: 'patients' | 'prescriptions' | 'pharmacy' | 'revenue' | 'audit_logs' | 'iot_camera' | 'all';
  title: string;
  desc: string;
  badge?: string;
  icon: React.FC<{ className?: string }>;
  formats: Array<'csv' | 'xls' | 'json'>;
}

export const DataExportHubModal: React.FC<DataExportHubModalProps> = ({
  isOpen,
  onClose,
  isAdmin,
  counts,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [passphraseConfirm, setPassphraseConfirm] = useState('');

  if (!isOpen) return null;

  const datasets: DatasetCard[] = [
    {
      id: 'patients',
      title: 'Danh Sách Bệnh Nhân',
      desc: 'Họ tên, năm sinh, SĐT, CCCD 12 số, thẻ BHYT, địa chỉ, tiền sử & dị ứng.',
      badge: `${counts.patients.toLocaleString('vi-VN')} BN`,
      icon: Users,
      formats: ['csv', 'xls', 'json'],
    },
    {
      id: 'prescriptions',
      title: 'Lịch Sử Toa Thuốc',
      desc: 'Mã toa, ngày khám, chẩn đoán ICD-10, chi tiết thuốc, số ngày & tổng tiền.',
      badge: `${counts.prescriptions.toLocaleString('vi-VN')} toa`,
      icon: FileText,
      formats: ['csv', 'xls', 'json'],
    },
    {
      id: 'pharmacy',
      title: 'Kho Thuốc Phòng Khám',
      desc: 'Danh mục biệt dược, hoạt chất INN, hàm lượng, SĐK, giá bán & tồn kho.',
      badge: `${counts.drugs.toLocaleString('vi-VN')} thuốc`,
      icon: Pill,
      formats: ['csv', 'xls', 'json'],
    },
    {
      id: 'revenue',
      title: 'Báo Cáo Doanh Thu',
      desc: 'Tổng hợp số lượt khám, tổng khoản thuốc và doanh thu (VNĐ) theo từng ngày.',
      icon: BarChart3,
      formats: ['csv', 'xls', 'json'],
    },
    {
      id: 'audit_logs',
      title: 'Nhật Ký An Ninh (Audit Logs)',
      desc: 'Lịch sử đăng nhập, khóa IP, truy cập MCP, xuất dữ liệu & thay đổi quyền.',
      icon: Shield,
      formats: ['csv', 'xls', 'json'],
    },
    {
      id: 'iot_camera',
      title: 'Cấu Hình Camera & IoT (An Toàn)',
      desc: 'Tự động khử toàn bộ mật khẩu Camera, Tuya Secret & Home Assistant Token.',
      icon: Camera,
      formats: ['csv', 'xls', 'json'],
    },
    {
      id: 'all',
      title: 'Toàn Bộ Dữ Liệu Phòng Khám',
      desc: 'Gộp toàn bộ 6 phân hệ vào 1 file Excel đa sheet (.xls) hoặc JSON duy nhất.',
      badge: 'Tất cả',
      icon: Package,
      formats: ['xls', 'json'],
    },
  ];

  const handleExport = async (
    type: DatasetCard['id'],
    format: 'csv' | 'xls' | 'json'
  ) => {
    const key = `${type}_${format}`;
    setBusyKey(key);
    try {
      const filename = await downloadServerDataset(type, format);
      showToast(`Đã xuất file ${filename}`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Xuất dữ liệu thất bại', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleEncryptedBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.length < 8) {
      showToast('Mật khẩu mã hóa cần tối thiểu 8 ký tự.', 'warning');
      return;
    }
    if (passphrase !== passphraseConfirm) {
      showToast('Mật khẩu xác nhận không khớp.', 'warning');
      return;
    }
    setBusyKey('encrypted');
    try {
      const filename = await downloadEncryptedBackup(passphrase);
      setPassphrase('');
      setPassphraseConfirm('');
      showToast(`Đã tạo bản sao lưu mã hóa AES-256-GCM: ${filename}`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Lỗi tạo bản sao lưu mã hóa.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSqliteSnapshot = async () => {
    setBusyKey('sqlite');
    try {
      const filename = await downloadSqliteHotSnapshot();
      showToast(`Đã tải snapshot SQLite gốc: ${filename}`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Không thể tải snapshot SQLite.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-emerald-800 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center">
              <Download className="w-5 h-5 text-emerald-200" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold uppercase tracking-tight">
                Trung Tâm Xuất Dữ Liệu &amp; Sao Lưu Mã Hóa
              </h2>
              <p className="text-[11px] text-emerald-200">
                Xuất CSV (UTF-8 BOM), Excel (.xls), JSON, AES-256-GCM (.clinic.enc.json) &amp; SQLite gốc
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-5 flex-1">
          {/* 7 Dataset Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {datasets.map((ds) => {
              const Icon = ds.icon;
              const isAll = ds.id === 'all';
              return (
                <div
                  key={ds.id}
                  className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 ${
                    isAll
                      ? 'md:col-span-2 bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                      : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700/80'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-emerald-700/10 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-bold text-slate-900 dark:text-white">{ds.title}</h3>
                        {ds.badge && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-mono font-bold shrink-0">
                            {ds.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{ds.desc}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {ds.formats.includes('csv') && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleExport(ds.id, 'csv')}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-50 dark:bg-slate-900 dark:hover:bg-emerald-950/50 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {busyKey === `${ds.id}_csv` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        )}
                        CSV (UTF-8)
                      </button>
                    )}
                    {ds.formats.includes('xls') && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleExport(ds.id, 'xls')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {busyKey === `${ds.id}_xls` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                        )}
                        Excel (.xls)
                      </button>
                    )}
                    {ds.formats.includes('json') && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleExport(ds.id, 'json')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {busyKey === `${ds.id}_json` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileJson className="w-3.5 h-3.5" />
                        )}
                        JSON
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Encrypted Backup & Raw SQLite */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <form
              onSubmit={handleEncryptedBackup}
              className="p-4 rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50/50 dark:bg-amber-950/20 space-y-2.5"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-300">
                <Lock className="w-4 h-4 shrink-0" />
                <span>Sao Lưu Mã Hóa AES-256-GCM (.clinic.enc.json)</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Khuyến nghị khi cất bản sao lưu lên Google Drive/USB. Sử dụng PBKDF2-SHA256 (120.000 vòng) + AES-256-GCM.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Mật khẩu (tối thiểu 8 ký tự)"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  required
                />
                <input
                  type="password"
                  value={passphraseConfirm}
                  onChange={(e) => setPassphraseConfirm(e.target.value)}
                  placeholder="Nhập lại mật khẩu"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={busyKey !== null}
                className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busyKey === 'encrypted' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                Tải Bản Sao Lưu Mã Hóa
              </button>
            </form>

            <div className="p-4 rounded-xl border border-sky-300 dark:border-sky-800/80 bg-sky-50/50 dark:bg-sky-950/20 flex flex-col justify-between gap-2.5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-sky-900 dark:text-sky-300">
                  <Database className="w-4 h-4 shrink-0" />
                  <span>Tải Snapshot SQLite Gốc (.sqlite)</span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Tạo bản sao nóng (Hot Backup) nguyên vẹn từ <code>clinic.sqlite</code> ngay khi phòng khám đang hoạt động.
                  {!isAdmin && ' (Chỉ dành cho tài khoản SUPER_ADMIN)'}
                </p>
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Mọi lượt xuất dữ liệu đều được ghi nhận vào Audit Logs.</span>
                </div>
              </div>
              <button
                type="button"
                disabled={!isAdmin || busyKey !== null}
                onClick={handleSqliteSnapshot}
                className="w-full py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                {busyKey === 'sqlite' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
                Tải Snapshot clinic.sqlite
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
