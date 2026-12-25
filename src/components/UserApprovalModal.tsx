import React, { useState, useEffect, useMemo } from 'react';
import { showConfirm, showPrompt } from '../utils/uiFeedback';
import {
  Users,
  CheckCircle2,
  XCircle,
  UserPlus,
  Shield,
  Clock,
  RefreshCw,
  X,
  AlertCircle,
  UserCheck,
  Ban,
  Mail,
  HeartHandshake,
  KeyRound,
  Search,
  Smartphone,
  Monitor,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { ClinicUser, UserRole } from '../types/auth';
import {
  fetchUsers,
  approveUser,
  preApproveUser,
  deleteUser,
  setUserPassword,
  get2faStatus,
  setup2fa,
  enable2fa,
  disable2fa,
  fetchActiveSessions,
  revokeSessionById,
  revokeOtherSessions,
  type ActiveSessionInfo,
} from '../utils/authClient';
import { useSmartPagination } from '../hooks/useSmartPagination';
import { ClinicPaginationBar } from './ClinicPaginationBar';
import { matchesVietnameseSearch } from '../utils/vietnameseSearch';

interface UserApprovalModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUsersUpdated?: () => void;
  onOpenChangePassword?: () => void;
}

export const UserApprovalModal: React.FC<UserApprovalModalProps> = ({
  isOpen,
  onClose,
  onUsersUpdated,
  onOpenChangePassword,
}) => {
  const [tab, setTab] = useState<'pending' | 'approved' | 'preapprove' | 'security_report' | 'totp' | 'sessions'>('pending');
  const [users, setUsers] = useState<ClinicUser[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // 2FA TOTP State
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [totpLoading, setTotpLoading] = useState(false);
  const [totpSetupData, setTotpSetupData] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState('');

  // Active Sessions State
  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  // Pre-approve form state
  const [preEmail, setPreEmail] = useState('');
  const [preName, setPreName] = useState('');
  const [preRole, setPreRole] = useState<UserRole>('DOCTOR');
  const [isSubmittingPre, setIsSubmittingPre] = useState(false);

  // Selected roles per pending user
  const [roleMap, setRoleMap] = useState<Record<string, UserRole>>({});

  const loadUsers = async () => {
    setIsLoading(true);
    setActionError(null);
    const data = await fetchUsers();
    setUsers(data);
    setIsLoading(false);
  };

  const load2fa = async () => {
    setTotpLoading(true);
    const res = await get2faStatus();
    if (res.success) setTotpEnabled(Boolean(res.enabled));
    setTotpLoading(false);
  };

  const loadSessions = async () => {
    setSessionsLoading(true);
    const list = await fetchActiveSessions();
    setSessions(list);
    setSessionsLoading(false);
  };

  useEffect(() => {
    if (isOpen) {
      loadUsers();
      load2fa();
      loadSessions();
    }
  }, [isOpen]);

  const [userSearchTerm, setUserSearchTerm] = useState('');

  const pendingUsers = useMemo(() => users.filter((u) => u.status === 'PENDING'), [users]);
  const approvedUsers = useMemo(() => users.filter((u) => u.status === 'APPROVED'), [users]);

  const filteredPendingUsers = useMemo(() => {
    if (!userSearchTerm.trim()) return pendingUsers;
    return pendingUsers.filter((u) =>
      matchesVietnameseSearch(`${u.full_name || ''} ${u.email} ${u.role}`, userSearchTerm)
    );
  }, [pendingUsers, userSearchTerm]);

  const pendingPagination = useSmartPagination<ClinicUser>({
    items: filteredPendingUsers,
    initialPageSize: 10,
    resetDependencies: [userSearchTerm],
  });

  const filteredApprovedUsers = useMemo(() => {
    if (!userSearchTerm.trim()) return approvedUsers;
    return approvedUsers.filter((u) =>
      matchesVietnameseSearch(`${u.full_name || ''} ${u.email} ${u.role}`, userSearchTerm)
    );
  }, [approvedUsers, userSearchTerm]);

  const approvedPagination = useSmartPagination<ClinicUser>({
    items: filteredApprovedUsers,
    initialPageSize: 10,
    resetDependencies: [userSearchTerm],
  });

  if (!isOpen) return null;

  const handleSetStaffPassword = async (email: string) => {
    const newPwd = await showPrompt({
      title: 'Cấp / Đặt lại mật khẩu nhân viên',
      message: `Nhập mật khẩu đăng nhập mới cho ${email} (tối thiểu 8 ký tự):`,
      placeholder: 'VD: BacSi@2026!',
      confirmText: 'Lưu mật khẩu',
    });
    if (!newPwd) return;
    if (newPwd.length < 8) {
      setActionError('Mật khẩu nhân viên phải có ít nhất 8 ký tự.');
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    const res = await setUserPassword(email, newPwd);
    if (res.success) {
      setActionSuccess(res.message || `Đã cấp mật khẩu đăng nhập cho ${email}.`);
    } else {
      setActionError(res.error || 'Không thể cấp mật khẩu.');
    }
  };

  const handleStart2faSetup = async () => {
    setActionError(null);
    setActionSuccess(null);
    setTotpLoading(true);
    const res = await setup2fa();
    setTotpLoading(false);
    if (res.success && res.secret && res.otpauthUri) {
      setTotpSetupData({ secret: res.secret, otpauthUri: res.otpauthUri });
      setTotpCodeInput('');
    } else {
      setActionError(res.error || 'Không thể khởi tạo 2FA TOTP.');
    }
  };

  const handleEnable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    setTotpLoading(true);
    const res = await enable2fa(totpCodeInput.trim());
    setTotpLoading(false);
    if (res.success) {
      setTotpEnabled(true);
      setTotpSetupData(null);
      setTotpCodeInput('');
      setActionSuccess('Đã kích hoạt xác thực 2 lớp (2FA TOTP) thành công!');
    } else {
      setActionError(res.error || 'Mã 6 số không đúng, vui lòng thử lại.');
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    setTotpLoading(true);
    const res = await disable2fa(totpCodeInput.trim());
    setTotpLoading(false);
    if (res.success) {
      setTotpEnabled(false);
      setTotpCodeInput('');
      setActionSuccess('Đã tắt xác thực 2 lớp (2FA TOTP).');
    } else {
      setActionError(res.error || 'Mã 6 số không đúng, không thể tắt 2FA.');
    }
  };

  const handleRevokeSession = async (jti: string) => {
    const ok = await showConfirm({
      title: 'Ngắt phiên đăng nhập',
      message: 'Thiết bị này sẽ bị đăng xuất ngay lập tức khỏi hệ thống. Tiếp tục?',
      danger: true,
      confirmText: 'Ngắt phiên',
    });
    if (!ok) return;
    const success = await revokeSessionById(jti);
    if (success) {
      setActionSuccess('Đã thu hồi phiên đăng nhập thành công.');
      await loadSessions();
    } else {
      setActionError('Không thể thu hồi phiên đăng nhập.');
    }
  };

  const handleRevokeOtherSessions = async () => {
    const ok = await showConfirm({
      title: 'Đăng xuất mọi thiết bị khác',
      message: 'Toàn bộ các phiên đăng nhập khác của tài khoản bạn (trừ thiết bị hiện tại) sẽ bị ngắt ngay lập tức.',
      danger: true,
      confirmText: 'Đăng xuất tất cả',
    });
    if (!ok) return;
    const res = await revokeOtherSessions();
    if (res.success) {
      setActionSuccess(`Đã đăng xuất ${res.revokedCount ?? 0} phiên thiết bị khác.`);
      await loadSessions();
    } else {
      setActionError('Không thể đăng xuất các thiết bị khác.');
    }
  };

  const handleRoleChange = (email: string, role: UserRole) => {
    setRoleMap((prev) => ({ ...prev, [email]: role }));
  };

  const handleApprove = async (email: string) => {
    setActionError(null);
    setActionSuccess(null);
    const role = roleMap[email] || 'DOCTOR';
    const res = await approveUser(email, 'APPROVED', role);
    if (res.success) {
      setActionSuccess(`Đã phê duyệt tài khoản ${email} với vai trò ${role}`);
      await loadUsers();
      if (onUsersUpdated) onUsersUpdated();
    } else {
      setActionError(res.error || 'Phê duyệt thất bại');
    }
  };

  const handleRevoke = async (email: string) => {
    const ok = await showConfirm({
      title: 'Thu hồi quyền truy cập',
      message: `Bạn có chắc muốn thu hồi quyền truy cập của ${email}?`,
      danger: true,
      confirmText: 'Thu hồi quyền',
    });
    if (!ok) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    const res = await approveUser(email, 'REVOKED');
    if (res.success) {
      setActionSuccess(`Đã khóa quyền truy cập của ${email}`);
      await loadUsers();
      if (onUsersUpdated) onUsersUpdated();
    } else {
      setActionError(res.error || 'Thu hồi thất bại');
    }
  };

  const handleDelete = async (email: string) => {
    const ok = await showConfirm({
      title: 'Xóa tài khoản',
      message: `Xóa hoàn toàn tài khoản ${email} khỏi hệ thống?`,
      danger: true,
      confirmText: 'Xóa tài khoản',
    });
    if (!ok) {
      return;
    }
    const res = await deleteUser(email);
    if (res.success) {
      setActionSuccess(`Đã xóa tài khoản ${email}`);
      await loadUsers();
      if (onUsersUpdated) onUsersUpdated();
    }
  };

  const handlePreApproveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preEmail.trim()) {
      setActionError('Vui lòng nhập địa chỉ email Google');
      return;
    }
    setIsSubmittingPre(true);
    setActionError(null);
    setActionSuccess(null);

    const res = await preApproveUser(preEmail.trim().toLowerCase(), preName.trim(), preRole);
    setIsSubmittingPre(false);

    if (res.success) {
      setActionSuccess(`Đã thêm ${preEmail} vào Danh Sách Trắng. Người thân có thể đăng nhập Google vào thẳng ngay!`);
      setPreEmail('');
      setPreName('');
      await loadUsers();
      if (onUsersUpdated) onUsersUpdated();
    } else {
      setActionError(res.error || 'Thêm vào danh sách trắng thất bại');
    }
  };

  const getRoleLabel = (role: UserRole) => {
    switch (role) {
      case 'SUPER_ADMIN':
        return 'Quản trị viên tối cao (Admin)';
      case 'DOCTOR':
        return 'Bác Sĩ Khám Bệnh';
      case 'RECEPTIONIST':
        return 'Tiếp Tân / Lễ Tân';
      case 'PHARMACIST':
        return 'Dược Sĩ / Thu Ngân';
      default:
        return role;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-xs animate-fadeIn">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-emerald-800 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center">
              <Shield className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold uppercase tracking-tight">
                Quản Lý Thành Viên & Phê Duyệt Zero-Trust
              </h3>
              <p className="text-[11px] text-emerald-200">
                Phân quyền truy cập hồ sơ bệnh án Bác sĩ Trần Văn Diệu
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onOpenChangePassword && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenChangePassword();
                }}
                className="px-2.5 py-1 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-lg text-xs flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                title="Đổi mật khẩu tài khoản Master Admin"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Đổi MK Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Selection */}
        <div className="flex overflow-x-auto no-scrollbar border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-4 pt-2 gap-1.5 text-xs font-bold shrink-0">
          <button
            type="button"
            onClick={() => setTab('pending')}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer ${
              tab === 'pending'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            Chờ Phê Duyệt
            {pendingUsers.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-mono animate-pulse">
                {pendingUsers.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('approved')}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer ${
              tab === 'approved'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            Đã Phê Duyệt ({approvedUsers.length})
          </button>

          <button
            type="button"
            onClick={() => setTab('preapprove')}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer ${
              tab === 'preapprove'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Thêm Trước Người Thân (Whitelist)
          </button>

          <button
            type="button"
            onClick={() => setTab('security_report')}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              tab === 'security_report'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Shield className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Báo Cáo An Ninh
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('totp');
              load2fa();
            }}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              tab === 'totp'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            2FA (TOTP)
            {totpEnabled && (
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-600 text-white text-[9px] font-bold">ON</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('sessions');
              loadSessions();
            }}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              tab === 'sessions'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            Phiên ({sessions.length})
          </button>
        </div>

        {/* Content Area */}
        <div className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-3">
          {actionError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          {actionSuccess && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {/* TAB 1: PENDING USERS */}
          {tab === 'pending' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-medium">Chờ phê duyệt ({filteredPendingUsers.length} tài khoản):</span>
                <div className="flex items-center gap-2">
                  <div className="relative w-44 sm:w-52">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Tìm tên, email..."
                      value={userSearchTerm}
                      onChange={(e) => setUserSearchTerm(e.target.value)}
                      className="w-full pl-7 pr-3 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={loadUsers}
                    className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                    Làm mới
                  </button>
                </div>
              </div>

              {filteredPendingUsers.length === 0 ? (
                <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                  <HeartHandshake className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-400">
                    {userSearchTerm ? 'Không tìm thấy tài khoản chờ duyệt khớp với từ khóa' : 'Hiện tại không có tài khoản nào trong phòng chờ!'}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Khi người thân đăng nhập Google lần đầu, yêu cầu sẽ hiển thị tại đây.
                  </p>
                </div>
              ) : (
                <>
                  {pendingPagination.paginatedItems.map((u) => (
                    <div
                      key={u.id || u.email}
                      className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {u.avatar_url ? (
                          <img
                            src={u.avatar_url}
                            alt={u.full_name || u.email}
                            className="w-10 h-10 rounded-full border border-amber-300 object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-amber-100 flex items-center justify-center font-bold shrink-0">
                            {u.email.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                            {u.full_name || 'Người dùng mới'}
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
                            {u.email}
                          </div>
                          <div className="text-[10px] text-amber-700 dark:text-amber-400">
                            Chờ từ: {new Date(u.requested_at || Date.now()).toLocaleTimeString('vi-VN')} {new Date(u.requested_at || Date.now()).toLocaleDateString('vi-VN')}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        <select
                          value={roleMap[u.email] || u.role || 'DOCTOR'}
                          onChange={(e) => handleRoleChange(u.email, e.target.value as UserRole)}
                          className="py-1 px-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium focus:ring-1 focus:ring-emerald-500"
                        >
                          <option value="DOCTOR">Bác Sĩ</option>
                          <option value="RECEPTIONIST">Lễ Tân</option>
                          <option value="PHARMACIST">Dược Sĩ / Thu Ngân</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => handleApprove(u.email)}
                          className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow-2xs cursor-pointer transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Duyệt
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRevoke(u.email)}
                          className="px-2.5 py-1.5 bg-rose-100 hover:bg-rose-200 text-rose-800 dark:bg-rose-950/60 dark:hover:bg-rose-900 dark:text-rose-300 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Từ chối
                        </button>
                      </div>
                    </div>
                  ))}
                  {filteredPendingUsers.length > 0 && (
                    <ClinicPaginationBar
                      pagination={pendingPagination}
                      pageSizeOptions={[5, 10, 20]}
                      itemLabel="yêu cầu chờ duyệt"
                    />
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 2: APPROVED USERS */}
          {tab === 'approved' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>Tài khoản đã phê duyệt ({filteredApprovedUsers.length}):</span>
                <div className="relative w-44 sm:w-52">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Tìm tên, email..."
                    value={userSearchTerm}
                    onChange={(e) => setUserSearchTerm(e.target.value)}
                    className="w-full pl-7 pr-3 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {filteredApprovedUsers.length === 0 ? (
                <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-500">
                  Không tìm thấy tài khoản nào khớp với từ khóa tìm kiếm.
                </div>
              ) : (
                <>
                  {approvedPagination.paginatedItems.map((u) => {
                    const isSuperAdmin = u.role === 'SUPER_ADMIN';
                    return (
                      <div
                        key={u.id || u.email}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/40 flex items-center justify-between gap-3 shadow-2xs"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {u.avatar_url ? (
                            <img
                              src={u.avatar_url}
                              alt={u.full_name || u.email}
                              className="w-9 h-9 rounded-full border border-emerald-500 object-cover shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 flex items-center justify-center font-bold text-xs shrink-0">
                              {u.email.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <span className="truncate">{u.full_name || u.email}</span>
                              {isSuperAdmin && (
                                <span className="px-1.5 py-0.2 rounded bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-300 text-[10px] font-bold">
                                  MASTER ADMIN
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 truncate">
                              {u.email} · {getRoleLabel(u.role)}
                            </div>
                          </div>
                        </div>

                        {!isSuperAdmin && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <select
                              value={u.role}
                              onChange={(e) => handleRoleChange(u.email, e.target.value as UserRole)}
                              onBlur={() => {
                                if (roleMap[u.email] && roleMap[u.email] !== u.role) {
                                  handleApprove(u.email);
                                }
                              }}
                              className="py-1 px-2 text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium"
                            >
                              <option value="DOCTOR">Bác Sĩ</option>
                              <option value="RECEPTIONIST">Lễ Tân</option>
                              <option value="PHARMACIST">Dược Sĩ / Thu Ngân</option>
                            </select>

                            <button
                              type="button"
                              onClick={() => handleSetStaffPassword(u.email)}
                              title="Cấp hoặc đặt lại mật khẩu đăng nhập cho nhân viên"
                              className="px-2 py-1 text-[11px] font-bold bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/80 rounded-lg cursor-pointer transition-colors flex items-center gap-1"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span className="hidden sm:inline">Cấp MK</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleRevoke(u.email)}
                              title="Khóa hoặc thu hồi quyền truy cập"
                              className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg cursor-pointer transition-colors"
                            >
                              <Ban className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {filteredApprovedUsers.length > 0 && (
                    <ClinicPaginationBar
                      pagination={approvedPagination}
                      pageSizeOptions={[5, 10, 20]}
                      itemLabel="thành viên"
                    />
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 3: PRE-APPROVE FAMILY WHITELIST */}
          {tab === 'preapprove' && (
            <form onSubmit={handlePreApproveSubmit} className="space-y-4">
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <UserPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  Cơ chế Thêm Trước (Pre-approve Whitelist):
                </p>
                <p>
                  Nhập trước email Google của người thân trong gia đình hoặc trợ lý phòng khám tại đây. Khi họ bấm nút <strong>'Đăng nhập bằng Google'</strong> lần đầu, hệ thống sẽ tự động đối chiếu và cho vào thẳng ngay lập tức mà không phải qua phòng chờ!
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Email Google của người thân (@gmail.com) *
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={preEmail}
                    onChange={(e) => setPreEmail(e.target.value)}
                    placeholder="nguoithan@gmail.com"
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Họ và tên người thân (Hiển thị)
                </label>
                <input
                  type="text"
                  value={preName}
                  onChange={(e) => setPreName(e.target.value)}
                  placeholder="Ví dụ: Vợ / Con / Trợ lý Lễ tân"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Vai trò phân quyền
                </label>
                <select
                  value={preRole}
                  onChange={(e) => setPreRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="DOCTOR">Bác Sĩ Khám Bệnh</option>
                  <option value="RECEPTIONIST">Lễ Tân (Tiếp nhận & Quản lý danh sách bệnh nhân)</option>
                  <option value="PHARMACIST">Dược Sĩ / Thu Ngân (Phát thuốc & Thu tiền đơn thuốc)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={isSubmittingPre}
                className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 active:scale-98 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <UserPlus className="w-4 h-4" />
                {isSubmittingPre ? 'Đang thêm vào Whitelist...' : 'Thêm Vào Danh Sách Trắng'}
              </button>
            </form>
          )}

          {/* TAB 4: BÁO CÁO AN NINH HỆ THỐNG (6 LỚP KHIÊN BẢO VỆ) */}
          {tab === 'security_report' && (
            <div className="space-y-3.5">
              <div className="p-3 bg-slate-900 border border-emerald-500/30 rounded-xl flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  <span className="font-bold text-white">Trạng thái lá chắn bảo mật:</span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold text-[10px] border border-emerald-500/40">
                    6/6 KHIÊN ACTIVE
                  </span>
                </div>
                <span className="text-[11px] text-slate-400 font-mono">TT 26/2025 &amp; Luật 91/2025</span>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                {/* Khiên 1 */}
                <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-950/15 dark:bg-emerald-950/20 flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
                    <Shield className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        1. Khóa Bí Mật & Chống Rò Rỉ (Secret Leakage Scan)
                      </h4>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        ACTIVE
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                      100% Khóa nhạy cảm (SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY, JWT_SECRET, ADMIN_INITIAL_PASSWORD) được cô lập tại Serverless Backend. Client bundle sạch 100%.
                    </p>
                  </div>
                </div>

                {/* Khiên 2 */}
                <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-950/15 dark:bg-emerald-950/20 flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
                    <KeyRound className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        2. Chống Brute-Force & Timing Attack (Login Rate Limiter & PBKDF2)
                      </h4>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        ACTIVE
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                      Giới hạn tối đa 5 lần thử sai / 15 phút trên mỗi IP cho các endpoint đăng nhập & đổi mật khẩu. So sánh băm qua crypto.timingSafeEqual chống tấn công thời gian.
                    </p>
                  </div>
                </div>

                {/* Khiên 3 */}
                <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-950/15 dark:bg-emerald-950/20 flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
                    <Shield className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        3. HTTP Security Headers & Giới Hạn Payload DoS (1MB Max)
                      </h4>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        ACTIVE
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                      Gia cố header X-Frame-Options: DENY (chống Clickjacking), X-Content-Type-Options: nosniff, Referrer-Policy và trần tải trọng express.json 1MB chống tràn RAM.
                    </p>
                  </div>
                </div>

                {/* Khiên 4 */}
                <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-950/15 dark:bg-emerald-950/20 flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
                    <Ban className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        4. Chống XSS, Prototype Pollution & Làm Sạch Dữ Liệu
                      </h4>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        ACTIVE
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                      Hàm sanitizeInput() khử độc đệ quy mọi chuỗi đầu vào (thẻ script, event handlers, javascript:) và xóa các khóa độc __proto__, constructor trước khi lưu DB.
                    </p>
                  </div>
                </div>

                {/* Khiên 5 */}
                <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-950/15 dark:bg-emerald-950/20 flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
                    <Clock className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        5. Khóa Bảo Vệ Cron Job & Phân Quyền RBAC Nghiêm Ngặt
                      </h4>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        ACTIVE
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                      Endpoint /api/cron/daily-maintenance chỉ cho phép Vercel Cron Header hoặc SUPER_ADMIN. Các quyền phê duyệt / đổi mật khẩu kiểm tra nghiêm ngặt 2 tầng backend.
                    </p>
                  </div>
                </div>

                {/* Khiên 6 */}
                <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-950/15 dark:bg-emerald-950/20 flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
                    <HeartHandshake className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        6. Khóa Màn Hình Tự Động, 2FA TOTP &amp; AES-256-GCM Vault
                      </h4>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        ACTIVE
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                      Tự động khóa PIN sau 15 phút không thao tác, mã hóa AES-256-GCM cho khóa Tuya/HA/Camera, hỗ trợ xác thực 2 lớp RFC 6238 và thu hồi phiên đăng nhập tức thì.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: XÁC THỰC 2 LỚP (2FA TOTP) */}
          {tab === 'totp' && (
            <div className="space-y-4">
              <div className={`p-4 rounded-xl border flex items-center justify-between gap-3 ${
                totpEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
              }`}>
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    totpEnabled ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'
                  }`}>
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                      Xác Thực 2 Lớp (Google Authenticator / Authy / Apple Passwords)
                    </h4>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                      {totpEnabled
                        ? 'ĐANG BẬT — Tài khoản của bạn yêu cầu mã OTP 6 chữ số mỗi khi đăng nhập bằng mật khẩu.'
                        : 'CHƯA BẬT — Nên kích hoạt để bảo vệ tối đa khi mở Cloudflare Tunnel ra Internet.'}
                    </p>
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                  totpEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}>
                  {totpEnabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}
                </span>
              </div>

              {!totpEnabled && !totpSetupData && (
                <button
                  type="button"
                  disabled={totpLoading}
                  onClick={handleStart2faSetup}
                  className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
                >
                  <Smartphone className="w-4 h-4" />
                  {totpLoading ? 'Đang tạo khóa bí mật...' : 'Bật Xác Thực 2 Lớp (Tạo Mã QR)'}
                </button>
              )}

              {!totpEnabled && totpSetupData && (
                <form onSubmit={handleEnable2fa} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 space-y-4">
                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    <img
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(totpSetupData.otpauthUri)}`}
                      alt="Mã QR 2FA TOTP"
                      className="w-40 h-40 rounded-xl border border-slate-200 bg-white p-1.5 shrink-0"
                    />
                    <div className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                      <p className="font-bold text-slate-900 dark:text-white">Bước 1: Quét mã QR bằng ứng dụng Authenticator</p>
                      <p className="text-[11px]">Mở Google Authenticator, Authy hoặc Apple Passwords trên điện thoại rồi quét mã QR bên cạnh.</p>
                      <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                        <div className="text-[10px] text-slate-500">Hoặc nhập mã thủ công (Base32):</div>
                        <code className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400 break-all">
                          {totpSetupData.secret}
                        </code>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={totpCodeInput}
                      onChange={(e) => setTotpCodeInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="Nhập mã 6 chữ số xác nhận"
                      className="flex-1 px-3 py-2 text-sm font-mono tracking-[0.35em] text-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      required
                    />
                    <button
                      type="submit"
                      disabled={totpLoading || totpCodeInput.length !== 6}
                      className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      Xác nhận &amp; Bật 2FA
                    </button>
                  </div>
                </form>
              )}

              {totpEnabled && (
                <form onSubmit={handleDisable2fa} className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 space-y-3">
                  <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                    Tắt xác thực 2 lớp (yêu cầu nhập mã OTP 6 số hiện tại):
                  </p>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={totpCodeInput}
                      onChange={(e) => setTotpCodeInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="Nhập mã OTP 6 số"
                      className="flex-1 px-3 py-2 text-sm font-mono tracking-[0.35em] text-center rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                      required
                    />
                    <button
                      type="submit"
                      disabled={totpLoading || totpCodeInput.length !== 6}
                      className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      Tắt 2FA
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* TAB 6: PHIÊN ĐĂNG NHẬP ĐANG HOẠT ĐỘNG (ACTIVE SESSIONS) */}
          {tab === 'sessions' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 dark:text-slate-400 font-medium">
                  Có <strong>{sessions.length}</strong> phiên đăng nhập đang hoạt động:
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={loadSessions}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
                    Làm mới
                  </button>
                  {sessions.filter((s) => !s.isCurrent).length > 0 && (
                    <button
                      type="button"
                      onClick={handleRevokeOtherSessions}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Đăng xuất các thiết bị khác
                    </button>
                  )}
                </div>
              </div>

              {sessions.length === 0 ? (
                <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-500">
                  Không có phiên đăng nhập nào được ghi nhận.
                </div>
              ) : (
                <div className="space-y-2">
                  {sessions.map((s) => (
                    <div
                      key={s.jti}
                      className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        s.isCurrent
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                          : 'bg-white dark:bg-slate-800/40 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                          <Monitor className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="truncate">{s.email}</span>
                          <span className="px-1.5 py-0.2 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-mono">{s.role}</span>
                          {s.isCurrent && (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-600 text-white text-[9px]">THIẾT BỊ NÀY</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                          IP: {s.ip} · Tạo lúc: {new Date(s.createdAt).toLocaleString('vi-VN')}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {s.userAgent}
                        </div>
                      </div>

                      {!s.isCurrent && (
                        <button
                          type="button"
                          onClick={() => handleRevokeSession(s.jti)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 dark:bg-rose-950/60 dark:hover:bg-rose-900 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer self-end sm:self-center"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Thu hồi
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/40 border-t border-slate-200 dark:border-slate-800 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 rounded-lg text-xs font-bold cursor-pointer transition-colors"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
