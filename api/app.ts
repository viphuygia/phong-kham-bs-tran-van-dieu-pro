import express from 'express';
import fs from 'fs';
import compression from 'compression';
import dotenv from 'dotenv';
import { crawlerService } from './crawlerService.js';
import { dbService } from './databaseService.js';
import { tunnelService } from './tunnelService.js';
import { cameraService } from './cameraService.js';
import { iotService } from './iotService.js';
import {
  signToken,
  verifyToken,
  verifyMasterAdmin,
  verifyUserCredentials,
  hashPasswordWithSalt,
} from './authService.js';
import {
  generateTotpSecret,
  buildTotpOtpAuthUri,
  verifyTotpCode,
} from './totpService.js';
import { encryptSecret, decryptSecret } from './cryptoVault.js';
import {
  buildDatasetExport,
  collectClinicExportPayload,
  decryptExportBundle,
  encryptExportBundle,
  type ExportDatasetType,
  type ExportFormat,
} from './exportService.js';
import {
  handleMcpJsonRpc,
  MCP_PROTOCOL_VERSION,
  MCP_TOOLS,
} from './mcpService.js';
import { executeGeminiWithFallback, GEMINI_MODEL_CHAIN } from './geminiService.js';

dotenv.config();

export const app = express();

app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '5mb' }));

// ================= BẢO MẬT & SECURITY HARDENING (LUẬT 91/2025/QH15 & TT 26/2025/TT-BYT) =================
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob: data: https:; worker-src 'self' blob:; connect-src 'self' https:; frame-src 'self' https://accounts.google.com; object-src 'none'; base-uri 'self';"
  );
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// In-Memory Sliding-Window IP Rate Limiter cho toàn hệ thống
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 120;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const record = rateLimitMap.get(ip);
  if (!record || now > record.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  record.count += 1;
  return record.count <= MAX_REQUESTS_PER_WINDOW;
}

// Bộ giới hạn tần suất đăng nhập nghiêm ngặt chống Brute-Force & Credential Stuffing
// Tối đa 5 lần thử sai trong 15 phút trên mỗi IP
interface AdminLockoutRecord {
  failures: number;
  lockedUntil: number;
}
const adminAuthLockoutMap = new Map<string, AdminLockoutRecord>();
export const ADMIN_AUTH_MAX_FAILURES = 5;
export const ADMIN_AUTH_LOCKOUT_MS = 15 * 60 * 1000; // 15 phút

export function checkAdminAuthLockout(ip: string): { isLocked: boolean; remainingSec: number } {
  const now = Date.now();
  const rec = adminAuthLockoutMap.get(ip);
  if (!rec) return { isLocked: false, remainingSec: 0 };
  if (now > rec.lockedUntil) {
    adminAuthLockoutMap.delete(ip);
    return { isLocked: false, remainingSec: 0 };
  }
  return { isLocked: true, remainingSec: Math.ceil((rec.lockedUntil - now) / 1000) };
}

export function recordAdminAuthFailure(ip: string): number {
  const now = Date.now();
  const rec = adminAuthLockoutMap.get(ip) || { failures: 0, lockedUntil: 0 };
  rec.failures += 1;
  if (rec.failures >= ADMIN_AUTH_MAX_FAILURES) {
    rec.lockedUntil = now + ADMIN_AUTH_LOCKOUT_MS;
  }
  adminAuthLockoutMap.set(ip, rec);
  return rec.failures;
}

export function resetAdminAuthFailures(ip: string): void {
  adminAuthLockoutMap.delete(ip);
}

// Dọn dẹp định kỳ bộ nhớ rate-limit & lockout để tránh rò rỉ RAM khi chạy server dài ngày
setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of rateLimitMap.entries()) {
    if (now > rec.resetTime) rateLimitMap.delete(ip);
  }
  for (const [ip, rec] of adminAuthLockoutMap.entries()) {
    if (rec.lockedUntil && now > rec.lockedUntil) adminAuthLockoutMap.delete(ip);
  }
}, 5 * 60 * 1000).unref();

// Hàm làm sạch dữ liệu đầu vào chống XSS, Prototype Pollution & Injection độc hại
export function sanitizeInput<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    return (input as string)
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/javascript:/gi, '')
      .replace(/data:text\/html/gi, '')
      .replace(/on\w+\s*=/gi, '') as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeInput(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const cleanObj: Record<string, any> = {};
    for (const [key, val] of Object.entries(input)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        continue; // Chặn triệt để Prototype Pollution
      }
      cleanObj[key] = sanitizeInput(val);
    }
    return cleanObj as T;
  }
  return input;
}

const apiRouter = express.Router();

// Rate limiting middleware on apiRouter
apiRouter.use((req, res, next) => {
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
  if (!checkRateLimit(clientIp)) {
    dbService.recordAuditLog({
      action: 'RATE_LIMIT_EXCEEDED',
      ip: clientIp,
      status: 'BLOCKED',
      userAgent: req.headers['user-agent'],
      details: { path: req.path, method: req.method },
    });
    return res.status(429).json({
      success: false,
      error: 'Quá nhiều yêu cầu trong thời gian ngắn (Rate limit exceeded). Vui lòng đợi 1 phút.',
    });
  }
  next();
});

// ================= ZERO-TRUST CLINICAL AUTHENTICATION MIDDLEWARE =================
export const authMiddleware: express.RequestHandler = async (req, res, next) => {
  const authHeader = req.headers['authorization'] || (req.headers['x-clinic-auth-token'] as string);
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : (authHeader || queryToken);

  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'UNAUTHORIZED',
      message: 'Yêu cầu đăng nhập. Vui lòng cung cấp khóa phiên làm việc hợp lệ.',
    });
  }

  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({
      success: false,
      error: 'TOKEN_INVALID',
      message: 'Phiên làm việc đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.',
    });
  }

  // Luôn kiểm tra lại trạng thái người dùng trong Database để bắt kịp thay đổi thu hồi quyền
  const latestUser = await dbService.getAuthorizedUser(payload.email);
  if (!latestUser) {
    return res.status(403).json({
      success: false,
      error: 'USER_NOT_FOUND',
      message: 'Tài khoản không tồn tại trên hệ thống phòng khám.',
    });
  }

  if (latestUser.status === 'PENDING') {
    return res.status(403).json({
      success: false,
      error: 'ACCOUNT_PENDING',
      status: 'PENDING',
      message: 'Tài khoản đang chờ Bác sĩ Trần Văn Diệu phê duyệt.',
    });
  }

  if (latestUser.status === 'REVOKED') {
    return res.status(403).json({
      success: false,
      error: 'ACCOUNT_REVOKED',
      status: 'REVOKED',
      message: 'Quyền truy cập của tài khoản này đã bị thu hồi hoặc khóa.',
    });
  }

  // Kiểm tra phiên đăng nhập đang hoạt động (cho phép thu hồi phiên từ xa tức thì)
  if (payload.jti && !dbService.isSessionActive(payload.jti)) {
    return res.status(401).json({
      success: false,
      error: 'SESSION_REVOKED',
      message: 'Phiên đăng nhập này đã bị thu hồi hoặc đã đăng xuất. Vui lòng đăng nhập lại.',
    });
  }

  (req as any).user = latestUser;
  (req as any).sessionJti = payload.jti || '';
  next();
};

export const adminOnlyMiddleware: express.RequestHandler = (req, res, next) => {
  const user = (req as any).user;
  if (!user || user.role !== 'SUPER_ADMIN') {
    return res.status(403).json({
      success: false,
      error: 'PERMISSION_DENIED',
      message: 'Chức năng này chỉ dành riêng cho Quản trị viên tối cao (SUPER_ADMIN).',
    });
  }
  next();
};

// ================= ROUTE DEFINITIONS =================

// ================= AUTHENTICATION & ZERO-TRUST ENDPOINTS =================

// 1. Đăng nhập đầy đủ (Master Admin & Thành viên APPROVED có mật khẩu) + Hỗ trợ 2FA TOTP & Quản lý phiên
const handlePasswordLogin: express.RequestHandler = async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';

    // Kiểm tra khóa tạm thời chống tấn công dò mật khẩu
    const lockout = checkAdminAuthLockout(clientIp);
    if (lockout.isLocked) {
      await dbService.recordAuditLog({
        action: 'AUTH_BRUTE_FORCE_BLOCKED',
        ip: clientIp,
        status: 'BLOCKED',
        userAgent: req.headers['user-agent'],
        details: { remainingSeconds: lockout.remainingSec, path: req.path },
      });
      return res.status(429).json({
        success: false,
        error: `Đã vượt quá số lần thử sai (Tối đa 5 lần). Vui lòng đợi ${Math.ceil(lockout.remainingSec / 60)} phút để thử lại.`,
        retryAfterSeconds: lockout.remainingSec,
      });
    }

    const { emailOrUsername, password, totpCode } = req.body || {};

    if (!emailOrUsername || !password) {
      return res.status(400).json({ success: false, error: 'Thiếu tài khoản hoặc mật khẩu đăng nhập' });
    }

    const authCheck = await verifyUserCredentials(emailOrUsername, password);
    if (!authCheck.valid || !authCheck.email) {
      const fails = recordAdminAuthFailure(clientIp);
      await dbService.recordAuditLog({
        action: fails >= ADMIN_AUTH_MAX_FAILURES ? 'ADMIN_BRUTE_FORCE_TRIGGERED' : 'LOGIN_FAILED',
        ip: clientIp,
        status: fails >= ADMIN_AUTH_MAX_FAILURES ? 'BLOCKED' : 'FAILURE',
        userAgent: req.headers['user-agent'],
        details: { inputUser: emailOrUsername, failureCount: fails, maxAllowed: ADMIN_AUTH_MAX_FAILURES },
      });

      return res.status(401).json({
        success: false,
        error: fails >= ADMIN_AUTH_MAX_FAILURES
          ? 'Đã thử sai quá 5 lần. IP của bạn tạm thời bị khóa trong 15 phút để bảo vệ hệ thống y tế.'
          : `Tài khoản hoặc mật khẩu không chính xác. Bạn còn ${ADMIN_AUTH_MAX_FAILURES - fails} lần thử.`,
      });
    }

    let userRecord = dbService.getUserAuthRecord(authCheck.email);
    if (authCheck.isMasterAdmin && !userRecord) {
      await dbService.upsertAuthorizedUser({
        email: authCheck.email,
        full_name: 'Bác Sĩ Trần Văn Diệu (Master Admin)',
        role: 'SUPER_ADMIN',
        status: 'APPROVED',
        approved_by: 'SYSTEM_MASTER',
      });
      userRecord = dbService.getUserAuthRecord(authCheck.email);
    }

    // Kiểm tra xác thực 2 lớp (2FA TOTP RFC 6238) nếu tài khoản đã kích hoạt
    if (userRecord?.totp_enabled && userRecord.totp_secret) {
      if (!totpCode) {
        return res.status(200).json({
          success: false,
          requires2fa: true,
          message: 'Tài khoản đã bật bảo mật 2 lớp (2FA). Vui lòng nhập mã 6 số từ ứng dụng Google Authenticator / Authy.',
        });
      }
      const decryptedSecret = decryptSecret(userRecord.totp_secret);
      if (!verifyTotpCode(decryptedSecret, String(totpCode))) {
        const fails = recordAdminAuthFailure(clientIp);
        await dbService.recordAuditLog({
          action: 'LOGIN_2FA_FAILED',
          ip: clientIp,
          status: 'FAILURE',
          userAgent: req.headers['user-agent'],
          details: { email: authCheck.email, failureCount: fails },
        });
        return res.status(401).json({
          success: false,
          requires2fa: true,
          error: `Mã xác thực 2 lớp (6 số) không chính xác. Bạn còn ${Math.max(0, ADMIN_AUTH_MAX_FAILURES - fails)} lần thử.`,
        });
      }
    }

    // Đăng nhập thành công -> Reset bộ đếm thử sai của IP này
    resetAdminAuthFailures(clientIp);

    const activeUser = userRecord?.user || (await dbService.getAuthorizedUser(authCheck.email));
    if (!activeUser) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy hồ sơ tài khoản.' });
    }

    const expiresInSec = 7 * 24 * 60 * 60;
    const token = signToken(
      {
        email: activeUser.email,
        role: activeUser.role,
        status: activeUser.status,
        fullName: activeUser.full_name,
        avatarUrl: activeUser.avatar_url,
      },
      expiresInSec
    );
    const decoded = verifyToken(token);
    if (decoded?.jti) {
      dbService.createSession({
        jti: decoded.jti,
        email: activeUser.email,
        role: activeUser.role,
        ip: clientIp,
        userAgent: String(req.headers['user-agent'] || 'Client'),
        expiresInSec,
      });
    }

    await dbService.recordAuditLog({
      action: authCheck.isMasterAdmin ? 'ADMIN_LOGIN_SUCCESS' : 'STAFF_LOGIN_SUCCESS',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { email: activeUser.email, role: activeUser.role, used2fa: Boolean(userRecord?.totp_enabled) },
    });

    return res.json({
      success: true,
      token,
      user: activeUser,
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
};

apiRouter.post('/auth/login-admin', handlePasswordLogin);
apiRouter.post('/auth/login', handlePasswordLogin);

// Đăng xuất -> thu hồi ngay phiên hiện tại trong SQLite
apiRouter.post('/auth/logout', authMiddleware, async (req, res) => {
  const jti = (req as any).sessionJti;
  if (jti) dbService.revokeSession(jti);
  return res.json({ success: true });
});

// Quản lý bảo mật 2 lớp (2FA TOTP RFC 6238)
apiRouter.get('/auth/2fa/status', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const rec = dbService.getUserAuthRecord(user.email);
  return res.json({ success: true, enabled: Boolean(rec?.totp_enabled) });
});

apiRouter.post('/auth/2fa/setup', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const secret = generateTotpSecret();
  const otpauthUri = buildTotpOtpAuthUri({
    secret,
    accountName: user.email,
    issuer: 'PK BS. Trần Văn Diệu',
  });
  dbService.setUserTotp(user.email, encryptSecret(secret), false);
  return res.json({ success: true, secret, otpauthUri });
});

apiRouter.post('/auth/2fa/enable', authMiddleware, async (req, res) => {
  const user = (req as any).user;
  const { code } = req.body || {};
  const rec = dbService.getUserAuthRecord(user.email);
  if (!rec?.totp_secret) {
    return res.status(400).json({ success: false, error: 'Vui lòng tạo mã QR 2FA trước.' });
  }
  const secret = decryptSecret(rec.totp_secret);
  if (!verifyTotpCode(secret, String(code || ''))) {
    return res.status(400).json({ success: false, error: 'Mã xác thực 6 số không đúng. Vui lòng thử lại.' });
  }
  dbService.setUserTotp(user.email, rec.totp_secret, true);
  await dbService.recordAuditLog({
    action: 'USER_2FA_ENABLED',
    ip: (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1',
    status: 'SUCCESS',
    userAgent: req.headers['user-agent'],
    details: { email: user.email },
  });
  return res.json({ success: true, enabled: true });
});

apiRouter.post('/auth/2fa/disable', authMiddleware, async (req, res) => {
  const user = (req as any).user;
  const { code } = req.body || {};
  const rec = dbService.getUserAuthRecord(user.email);
  if (rec?.totp_enabled && rec.totp_secret) {
    const secret = decryptSecret(rec.totp_secret);
    if (!verifyTotpCode(secret, String(code || ''))) {
      return res.status(400).json({ success: false, error: 'Mã xác thực 6 số không đúng để tắt 2FA.' });
    }
  }
  dbService.setUserTotp(user.email, null, false);
  await dbService.recordAuditLog({
    action: 'USER_2FA_DISABLED',
    ip: (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1',
    status: 'SUCCESS',
    userAgent: req.headers['user-agent'],
    details: { email: user.email },
  });
  return res.json({ success: true, enabled: false });
});

// Quản lý Phiên Đăng Nhập (Active Sessions)
apiRouter.get('/auth/sessions', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const currentJti = (req as any).sessionJti;
  const sessions = dbService.listActiveSessions(user.role === 'SUPER_ADMIN' ? undefined : user.email);
  return res.json({
    success: true,
    currentJti,
    sessions: sessions.map((s) => ({ ...s, isCurrent: s.jti === currentJti })),
  });
});

apiRouter.delete('/auth/sessions/:jti', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const targetJti = req.params.jti;
  const all = dbService.listActiveSessions(user.role === 'SUPER_ADMIN' ? undefined : user.email);
  if (!all.some((s) => s.jti === targetJti)) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy phiên đăng nhập.' });
  }
  dbService.revokeSession(targetJti);
  return res.json({ success: true });
});

apiRouter.post('/auth/sessions/revoke-others', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const currentJti = (req as any).sessionJti || '';
  const count = dbService.revokeOtherSessions(user.email, currentJti);
  return res.json({ success: true, revokedCount: count });
});

// Cấp / đặt lại mật khẩu cho thành viên nội bộ (chỉ SUPER_ADMIN)
apiRouter.post('/auth/set-user-password', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  const { email, newPassword } = req.body || {};
  if (!email || !newPassword || String(newPassword).length < 8) {
    return res.status(400).json({ success: false, error: 'Vui lòng cung cấp email và mật khẩu tối thiểu 8 ký tự.' });
  }
  const hash = hashPasswordWithSalt(String(newPassword));
  const ok = dbService.setUserPasswordHash(String(email), hash);
  if (!ok) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản.' });
  }
  await dbService.recordAuditLog({
    action: 'STAFF_PASSWORD_SET',
    ip: (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1',
    status: 'SUCCESS',
    userAgent: req.headers['user-agent'],
    details: { targetEmail: email, setBy: (req as any).user?.email },
  });
  return res.json({ success: true, message: `Đã đặt mật khẩu đăng nhập cho tài khoản ${email}.` });
});

// 2. Đăng nhập Google SSO (Bắt buộc xác thực Google ID Token; email trực tiếp chỉ gửi yêu cầu PENDING)
apiRouter.post('/auth/google', async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const { credential, email: directEmail, name: directName } = req.body || {};

    let userEmail = '';
    let userName = directName ? String(directName) : '';
    let userAvatar = '';
    let isVerifiedGoogleToken = false;

    // Bắt buộc xác thực Google ID Token trực tiếp qua Google tokeninfo endpoint
    if (credential) {
      try {
        const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(String(credential))}`);
        if (verifyRes.ok) {
          const googleData = await verifyRes.json();
          const expectedClientId = (process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '').trim();
          const isEmailVerified = googleData.email_verified === true || googleData.email_verified === 'true';
          const isAudienceValid = !expectedClientId || googleData.aud === expectedClientId;

          if (googleData.email && isEmailVerified && isAudienceValid) {
            userEmail = String(googleData.email).toLowerCase().trim();
            userName = googleData.name || userName;
            userAvatar = googleData.picture || '';
            isVerifiedGoogleToken = true;
          }
        }
      } catch (tokenErr) {
        console.warn('[Auth] Lỗi xác thực Google ID Token:', tokenErr);
      }

      if (!isVerifiedGoogleToken) {
        await dbService.recordAuditLog({
          action: 'GOOGLE_TOKEN_VERIFY_FAILED',
          ip: clientIp,
          status: 'BLOCKED',
          userAgent: req.headers['user-agent'],
          details: { reason: 'INVALID_OR_UNVERIFIED_ID_TOKEN' },
        });
        return res.status(401).json({
          success: false,
          error: 'Mã xác thực Google ID Token không hợp lệ hoặc đã hết hạn.',
        });
      }
    } else if (directEmail) {
      // Không có Google ID Token: chỉ cho phép gửi yêu cầu xin quyền PENDING cho email mới, tuyệt đối không cấp JWT
      userEmail = String(directEmail).toLowerCase().trim();
    }

    if (!userEmail) {
      return res.status(400).json({ success: false, error: 'Không nhận diện được địa chỉ email hợp lệ' });
    }

    const adminEmail = (process.env.ADMIN_EMAIL || 'tranminhhuy3031998@gmail.com').toLowerCase().trim();
    const isMasterAdmin = userEmail === adminEmail;

    // Tìm trong danh sách ủy quyền
    let user = await dbService.getAuthorizedUser(userEmail);

    if (!isVerifiedGoogleToken) {
      // Chặn triệt để Auth Bypass: email không có Google ID Token không được phép đăng nhập tài khoản đã APPROVED hoặc Admin
      if (isMasterAdmin || (user && user.status === 'APPROVED')) {
        await dbService.recordAuditLog({
          action: 'GOOGLE_DIRECT_EMAIL_BYPASS_BLOCKED',
          ip: clientIp,
          status: 'BLOCKED',
          userAgent: req.headers['user-agent'],
          details: { targetEmail: userEmail },
        });
        return res.status(403).json({
          success: false,
          error: 'Tài khoản đã kích hoạt bắt buộc đăng nhập qua nút Google SSO hợp lệ hoặc tab Master Admin (kèm mật khẩu).',
        });
      }
    }

    if (isMasterAdmin && isVerifiedGoogleToken) {
      // Tự động gán quyền SUPER_ADMIN và APPROVED cho Master Admin khi có Google ID Token hợp lệ
      user = await dbService.upsertAuthorizedUser({
        email: userEmail,
        full_name: userName || 'Bác Sĩ Trần Văn Diệu',
        avatar_url: userAvatar,
        role: 'SUPER_ADMIN',
        status: 'APPROVED',
        approved_by: 'AUTO_MASTER_MATCH',
      });
    } else if (!user) {
      // Người dùng mới xin quyền -> tạo PENDING (Phòng chờ), không cấp JWT
      user = await dbService.upsertAuthorizedUser({
        email: userEmail,
        full_name: userName || userEmail.split('@')[0],
        avatar_url: userAvatar,
        role: 'DOCTOR',
        status: 'PENDING',
      });

      await dbService.recordAuditLog({
        action: 'USER_ACCESS_REQUESTED',
        ip: clientIp,
        status: 'SUCCESS',
        userAgent: req.headers['user-agent'],
        details: { email: userEmail, fullName: userName, verifiedToken: isVerifiedGoogleToken },
      });

      return res.json({
        success: true,
        status: 'PENDING',
        user,
        message: 'Yêu cầu đã được ghi nhận và đang chờ Bác sĩ Trần Văn Diệu phê duyệt.',
      });
    }

    if (user.status === 'REVOKED') {
      await dbService.recordAuditLog({
        action: 'USER_LOGIN_BLOCKED_REVOKED',
        ip: clientIp,
        status: 'BLOCKED',
        userAgent: req.headers['user-agent'],
        details: { email: userEmail },
      });
      return res.status(403).json({
        success: false,
        status: 'REVOKED',
        error: 'Quyền truy cập của tài khoản này đã bị thu hồi hoặc khóa.',
      });
    }

    if (user.status === 'PENDING') {
      return res.json({
        success: true,
        status: 'PENDING',
        user,
        message: 'Tài khoản đang chờ Bác sĩ Trần Văn Diệu phê duyệt.',
      });
    }

    // Chỉ cấp JWT khi Google ID Token đã được xác thực hợp lệ
    const expiresInSec = 7 * 24 * 60 * 60;
    const token = signToken(
      {
        email: user.email,
        role: user.role,
        status: user.status,
        fullName: user.full_name,
        avatarUrl: user.avatar_url,
      },
      expiresInSec
    );
    const decoded = verifyToken(token);
    if (decoded?.jti) {
      dbService.createSession({
        jti: decoded.jti,
        email: user.email,
        role: user.role,
        ip: clientIp,
        userAgent: String(req.headers['user-agent'] || 'Client'),
        expiresInSec,
      });
    }

    await dbService.recordAuditLog({
      action: 'USER_LOGIN_SUCCESS',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { email: user.email, role: user.role },
    });

    return res.json({
      success: true,
      status: 'APPROVED',
      token,
      user,
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// 3. Lấy thông tin phiên làm việc hiện tại
apiRouter.get('/auth/me', authMiddleware, async (req, res) => {
  const user = (req as any).user;
  return res.json({ success: true, user });
});

// 4. Danh sách tài khoản (Chỉ SUPER_ADMIN)
apiRouter.get('/auth/users', authMiddleware, adminOnlyMiddleware, async (_req, res) => {
  try {
    const users = await dbService.listAuthorizedUsers();
    return res.json({ success: true, users });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// 5. Phê duyệt / Cập nhật vai trò / Thu hồi quyền tài khoản (Chỉ SUPER_ADMIN)
apiRouter.post('/auth/approve-user', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const adminUser = (req as any).user;
    const { email, status, role } = req.body || {};

    if (!email || !status) {
      return res.status(400).json({ success: false, error: 'Thiếu email hoặc status' });
    }

    const ok = await dbService.updateUserStatus(email, status, role, adminUser.email);
    if (!ok) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản người dùng' });
    }

    await dbService.recordAuditLog({
      action: 'USER_STATUS_UPDATED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { targetEmail: email, newStatus: status, newRole: role, updatedBy: adminUser.email },
    });

    return res.json({ success: true, message: `Đã cập nhật tài khoản ${email} thành ${status}` });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// 6. Nhập trước email người thân trong gia đình (Pre-approve whitelist)
apiRouter.post('/auth/pre-approve', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const adminUser = (req as any).user;
    const { email, fullName, role } = req.body || {};

    if (!email) {
      return res.status(400).json({ success: false, error: 'Thiếu email cần thêm vào danh sách trắng' });
    }

    const created = await dbService.preApproveUser(email, fullName || '', role || 'DOCTOR', adminUser.email);

    await dbService.recordAuditLog({
      action: 'USER_PRE_APPROVED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { targetEmail: email, fullName, role, addedBy: adminUser.email },
    });

    return res.json({ success: true, user: created });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// 7. Xóa tài khoản khỏi danh sách
apiRouter.delete('/auth/user', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const adminUser = (req as any).user;
    const email = String(req.query.email || req.body?.email || '');

    if (!email) {
      return res.status(400).json({ success: false, error: 'Thiếu email cần xóa' });
    }

    await dbService.deleteAuthorizedUser(email);

    await dbService.recordAuditLog({
      action: 'USER_DELETED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { deletedEmail: email, deletedBy: adminUser.email },
    });

    return res.json({ success: true });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// 8. Đổi mật khẩu Quản Trị Viên Master Admin (Bảo vệ chống Brute-force & Salt PBKDF2)
apiRouter.post('/auth/change-password', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    
    // Kiểm tra khóa tạm thời chống tấn công dò mật khẩu
    const lockout = checkAdminAuthLockout(clientIp);
    if (lockout.isLocked) {
      await dbService.recordAuditLog({
        action: 'ADMIN_BRUTE_FORCE_BLOCKED',
        ip: clientIp,
        status: 'BLOCKED',
        userAgent: req.headers['user-agent'],
        details: { remainingSeconds: lockout.remainingSec, path: req.path },
      });
      return res.status(429).json({
        success: false,
        error: `Đã vượt quá số lần thử sai (Tối đa 5 lần). Vui lòng đợi ${Math.ceil(lockout.remainingSec / 60)} phút để thử lại.`,
        retryAfterSeconds: lockout.remainingSec,
      });
    }

    const adminUser = (req as any).user;
    const { currentPassword, newPassword } = req.body || {};

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, error: 'Vui lòng cung cấp mật khẩu hiện tại và mật khẩu mới' });
    }

    if (String(newPassword).length < 8) {
      return res.status(400).json({ success: false, error: 'Mật khẩu mới phải có tối thiểu 8 ký tự' });
    }

    // Xác thực mật khẩu hiện tại (Timing-safe)
    const isCurrentValid = await verifyMasterAdmin(adminUser.email, currentPassword);
    if (!isCurrentValid) {
      const fails = recordAdminAuthFailure(clientIp);
      await dbService.recordAuditLog({
        action: fails >= ADMIN_AUTH_MAX_FAILURES ? 'ADMIN_BRUTE_FORCE_TRIGGERED' : 'ADMIN_PASSWORD_CHANGE_FAILED',
        ip: clientIp,
        status: fails >= ADMIN_AUTH_MAX_FAILURES ? 'BLOCKED' : 'FAILURE',
        userAgent: req.headers['user-agent'],
        details: { email: adminUser.email, reason: 'INVALID_CURRENT_PASSWORD', failureCount: fails },
      });
      return res.status(401).json({
        success: false,
        error: fails >= ADMIN_AUTH_MAX_FAILURES
          ? 'Đã thử sai quá 5 lần. IP của bạn tạm thời bị khóa trong 15 phút để bảo vệ hệ thống.'
          : `Mật khẩu hiện tại không chính xác. Bạn còn ${ADMIN_AUTH_MAX_FAILURES - fails} lần thử.`,
      });
    }

    // Đổi mật khẩu thành công -> Reset bộ đếm thử sai
    resetAdminAuthFailures(clientIp);

    // Mã hóa mật khẩu mới với salt + PBKDF2 (SHA-512)
    const newHash = hashPasswordWithSalt(String(newPassword));
    await dbService.setAdminPasswordHash(newHash);

    await dbService.recordAuditLog({
      action: 'ADMIN_PASSWORD_CHANGED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { email: adminUser.email, changedBy: adminUser.email },
    });

    return res.json({
      success: true,
      message: 'Đổi mật khẩu quản trị viên thành công. Mật khẩu mới đã được lưu an toàn lên hệ thống đám mây Supabase.',
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// Health & System Status
apiRouter.get('/health', (_req, res) => {
  const storage = dbService.getStorageStatus();
  res.json({
    status: 'ONLINE',
    system: 'Hệ thống Quản lý Phòng Khám BS. Trần Văn Diệu',
    storage,
    timestamp: new Date().toISOString(),
  });
});

// Audit Logs
apiRouter.get('/security/audit-logs', authMiddleware, adminOnlyMiddleware, async (_req, res) => {
  try {
    const logs = await dbService.getRecentAuditLogs(100);
    return res.json({ success: true, count: logs.length, logs });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/security/audit-event', authMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const { action, status, details } = req.body || {};
    if (!action) return res.status(400).json({ success: false, error: 'Thiếu trường action' });

    await dbService.recordAuditLog({
      action: String(action),
      ip: clientIp,
      status: status === 'FAILURE' || status === 'BLOCKED' ? status : 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: typeof details === 'object' ? details : {},
    });
    return res.json({ success: true });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// AI Copilot
apiRouter.post('/ai/clinic-copilot', authMiddleware, async (req, res) => {
  try {
    const {
      action,
      query,
      currentPatient,
      allPatientsSummary,
      currentPrescription,
      allPrescriptionsCount,
      pharmacyCatalogSummary,
      vitals,
      diagnosis,
      symptoms,
      model: preferredModel,
    } = req.body;

    const anonymizedPatientCode = currentPatient?.patientCode || 'BN-NOI-BO';
    const patientAge = currentPatient?.birthYear
      ? new Date().getFullYear() - Number(currentPatient.birthYear)
      : '---';
    const chronicList = currentPatient?.chronicConditions || currentPatient?.medicalHistory || [];

    const contextPrompt = `
=== DỮ LIỆU PHÒNG KHÁM BÁC SĨ TRẦN VĂN DIỆU (ẨN DANH PII THEO NĐ 13/2023/NĐ-CP & HIPAA) ===
Bác sĩ phụ trách: Bác Sĩ Trần Văn Diệu (CCHN: 04512/HCM-CCHN, Trưởng Phòng Khám Nội Khoa)
Tổng số bệnh nhân đang quản lý: ${allPatientsSummary?.totalPatients || 'Nhiều'} bệnh nhân
Tổng số đơn thuốc đã lưu trữ: ${allPrescriptionsCount || 'Nhiều'} đơn
Danh mục thuốc sẵn có trong kho phòng khám (44+ loại thuốc):
${pharmacyCatalogSummary || 'Amlor, Lipitor, Glucophage, Nexium, Augmentin, v.v.'}

=== THÔNG TIN LÂM SÀNG BỆNH NHÂN ĐANG KHÁM (MÃ: ${anonymizedPatientCode}) ===
- Năm sinh: ${currentPatient?.birthYear || '---'} (${patientAge} tuổi), Giới tính: ${currentPatient?.gender === 'nam' ? 'Nam' : 'Nữ'}
- Tiền sử bệnh lý: ${chronicList.join(', ') || 'Không có'}
- Dị ứng: ${(currentPatient?.allergies || []).join(', ') || 'Không ghi nhận'}
- Sinh hiệu: HA: ${vitals?.bloodPressure || 'Chưa đo'} mmHg | Mạch: ${vitals?.pulse || 'Chưa đo'} ck/phút | Cân nặng: ${vitals?.weight || 'Chưa đo'} kg
- Triệu chứng: ${symptoms || 'Khám sức khỏe định kỳ'}
- Chẩn đoán: ${diagnosis || 'Chưa chẩn đoán'}
- Các thuốc trong đơn:
${(currentPrescription || [])
  .map((m: any, idx: number) => {
    const morning = m.dosage?.morning ?? m.morning ?? 0;
    const noon = m.dosage?.noon ?? m.noon ?? 0;
    const afternoon = m.dosage?.afternoon ?? m.afternoon ?? 0;
    const evening = m.dosage?.evening ?? m.evening ?? 0;
    return `${idx + 1}. ${m.name} ${m.strength || ''}: Sáng ${morning}, Trưa ${noon}, Chiều ${afternoon}, Tối ${evening} - ${m.instructions || ''}`;
  })
  .join('\n') || 'Chưa có thuốc nào trong đơn'}

=== YÊU CẦU TỪ BÁC SĨ TRẦN VĂN DIỆU ===
Hành động: ${action}
Nội dung: ${query || 'Phân tích dữ liệu lâm sàng toàn diện'}

QUY CHUẨN ĐÁNH GIÁ MA TRẬN Y KHOA 5 TẦNG BẮT BUỘC:
1. 🔴 Tầng 1 - Dị ứng & Dị ứng chéo: Đối chiếu tiền sử dị ứng với từng hoạt chất.
2. 🟠 Tầng 2 - Tương tác Thuốc - Thuốc & Trùng Hoạt Chất: Phát hiện tương tác kỵ nhau và trùng nhóm dược lý.
3. 🟡 Tầng 3 - Đối soát Bệnh nền & Sinh hiệu: Kiểm tra huyết áp (<100 hoặc >=160), nhịp tim (<60), mức lọc cầu thận eGFR/CrCl, bệnh dạ dày thiếu PPI, đái tháo đường dùng corticoid.
4. 🔵 Tầng 4 - Liều Tối Đa 24h & Cách Dùng: Kiểm tra tổng mg/ngày vượt ngưỡng Dược thư và chuẩn hóa giờ uống (Trước/Sau ăn).
5. 🟣 Tầng 5 - Lưu ý Lâm sàng & Theo dõi: Dặn dò tác dụng phụ buồn ngủ, hạ đường huyết, ho khan, men gan/thận.
KẾT LUẬN: Đưa ra ĐIỂM AN TOÀN ĐƠN THUỐC (0 - 100 điểm) và Khuyến nghị can thiệp dược lâm sàng rõ ràng.
`;

    const result = await executeGeminiWithFallback({
      prompt: contextPrompt,
      preferredModel,
      temperature: 0.1,
    });

    res.json({
      text: result.text,
      model: result.model,
      latencyMs: result.latencyMs,
      fallbackUsed: result.fallbackUsed,
      attemptedModels: result.attemptedModels,
      error: result.error,
    });
  } catch (err: unknown) {
    console.error('Gemini Copilot API error:', err);
    res.status(200).json({ text: null, error: (err as Error).message });
  }
});

// AI Assistant Legacy (Bảo vệ bằng authMiddleware)
apiRouter.post('/ai/assistant', authMiddleware, async (req, res) => {
  try {
    const { action, diagnosis, symptoms, patientName, patientAge, allergies, medications, question, model: preferredModel } = req.body;

    let prompt = '';
    if (action === 'check_interactions') {
      prompt = `Kiểm tra tương tác thuốc cho Bác sĩ Trần Văn Diệu:\n- Danh sách thuốc: ${(medications || []).join(', ')}\n- Bệnh nhân: ${patientName || 'Bệnh nhân'} (${patientAge || 60} tuổi)\n- Tiền sử dị ứng: ${(allergies || []).join(', ')}\n- Chẩn đoán: ${diagnosis || 'Chưa rõ'}\nHãy phân tích tương tác đối kháng, chống chỉ định và hướng dẫn liều dùng.`;
    } else if (action === 'suggest_rx') {
      prompt = `Gợi ý phác đồ điều trị cho Bác Sĩ Trần Văn Diệu:\n- Chẩn đoán: ${diagnosis}\n- Triệu chứng: ${symptoms || 'Khám tổng quát'}\n- Dị ứng: ${(allergies || []).join(', ')}`;
    } else {
      prompt = `Bác Sĩ Trần Văn Diệu hỏi: ${question || 'Hướng dẫn dược lý lâm sàng'}`;
    }

    const result = await executeGeminiWithFallback({
      prompt,
      preferredModel,
      systemInstruction:
        'Bạn là Trợ lý AI Y Khoa đắc lực của Bác Sĩ Trần Văn Diệu tại Phòng Khám BS. Diệu. Trả lời bằng tiếng Việt y khoa chuẩn mực, súc tích.',
    });

    res.json({
      text: result.text,
      model: result.model,
      latencyMs: result.latencyMs,
      fallbackUsed: result.fallbackUsed,
      attemptedModels: result.attemptedModels,
      error: result.error,
    });
  } catch (err: unknown) {
    res.status(200).json({ text: null, error: (err as Error).message });
  }
});

// Tra cứu thuốc theo Dược Thư
apiRouter.post('/ai/lookup-drug', authMiddleware, async (req, res) => {
  try {
    const { drugName, model: preferredModel } = req.body;
    if (!drugName || typeof drugName !== 'string') {
      return res.status(400).json({ error: 'Missing drugName' });
    }

    const prompt = `Tra cứu thông tin biệt dược lâm sàng "${drugName}" theo Dược Thư Quốc Gia Việt Nam và Cục Quản Lý Dược (DAV).
BẮT BUỘC trả về DUY NHẤT một chuỗi JSON hợp lệ theo đúng cấu trúc sau (không kèm markdown thừa):
{
  "name": "Tên biệt dược chính xác kèm hàm lượng",
  "activeIngredient": "Tên hoạt chất quốc tế INN chính xác",
  "strength": "Hàm lượng chính xác (VD: 40mg, 500mg, 5mg/1.25mg)",
  "form": "Dạng bào chế chuẩn (Viên nén bao phim, Viên nang, Hỗn dịch...)",
  "unit": "viên hoặc gói hoặc chai hoặc ống hoặc tuýp hoặc bình",
  "category": "BẮT BUỘC chọn đúng 1 trong 11 nhóm: 'Dạ dày - Tiêu hóa', 'Kháng sinh', 'Tim mạch - Huyết áp', 'Đái tháo đường', 'Kháng viêm - Phù nề', 'Giảm đau - Hạ sốt', 'Vitamin & Bổ dưỡng', 'Tuần hoàn não', 'Cơ xương khớp', 'Hô hấp - Tai mũi họng', 'Mỡ máu - Tim mạch'",
  "defaultDosage": { "morning": 1, "noon": 0, "afternoon": 0, "evening": 0, "timing": "sau_an" },
  "defaultDurationDays": 14,
  "defaultInstructions": "Hướng dẫn uống chi tiết, chuẩn thời điểm",
  "warningNote": "Cảnh báo chống chỉ định và tương tác y khoa quan trọng",
  "registrationNumber": "Số đăng ký Bộ Y Tế lưu hành tại VN (VD: VN-..., VD-...)",
  "manufacturer": "Hãng sản xuất chính hãng",
  "estimatedPriceVnd": 15000
}`;

    const result = await executeGeminiWithFallback({
      prompt,
      preferredModel,
      jsonMode: true,
      temperature: 0.1,
    });

    if (!result.success || !result.text) {
      return res.status(200).json({
        data: null,
        model: result.model,
        latencyMs: result.latencyMs,
        reason: result.error || 'AI_UNAVAILABLE',
      });
    }

    try {
      const parsed = JSON.parse(result.text || '{}');
      return res.json({
        data: parsed,
        model: result.model,
        latencyMs: result.latencyMs,
        fallbackUsed: result.fallbackUsed,
      });
    } catch {
      return res.json({
        data: null,
        rawText: result.text,
        model: result.model,
        latencyMs: result.latencyMs,
      });
    }
  } catch (err: unknown) {
    res.status(200).json({ data: null, error: (err as Error).message });
  }
});

// Danh sách Model AI hỗ trợ
apiRouter.get('/ai/models', (_req, res) => {
  res.json({
    success: true,
    defaultModel: GEMINI_MODEL_CHAIN[0],
    models: [
      { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', tag: 'Mặc định chính (Khuyên dùng)', default: true },
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', tag: 'Thế hệ mới 3.8' },
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', tag: 'Tốc độ cực nhanh' },
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', tag: 'Dự phòng ổn định' },
      { id: 'offline-engine', name: 'Offline Clinical Engine', tag: 'Quy tắc lâm sàng 0ms' },
    ],
  });
});

// Crawler Bot APIs
// Crawler routes (Yêu cầu đăng nhập)
apiRouter.use('/crawler', authMiddleware);

apiRouter.get('/crawler/status', (_req, res) => {
  try {
    res.json({ success: true, ...crawlerService.getStatus() });
  } catch (err: unknown) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.get('/crawler/pending', (_req, res) => {
  try {
    res.json({ success: true, items: crawlerService.getPendingItems() });
  } catch (err: unknown) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/crawler/settings', (req, res) => {
  try {
    res.json({ success: true, settings: crawlerService.updateSettings(req.body) });
  } catch (err: unknown) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/crawler/run', async (req, res) => {
  try {
    const { clinicCatalogNames, category, keyword, exclusionList, model } = req.body || {};
    const result = await crawlerService.runCrawl(
      'manual',
      clinicCatalogNames || [],
      category,
      keyword,
      exclusionList,
      model
    );
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    res.status(400).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/crawler/approve', (req, res) => {
  try {
    const { id, customEdits } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Thiếu ID thuốc' });
    res.json({ success: true, item: crawlerService.approveItem(id, customEdits) });
  } catch (err: unknown) {
    res.status(400).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/crawler/approve-all', (_req, res) => {
  try {
    const approvedList = crawlerService.approveAllPending();
    res.json({ success: true, count: approvedList.length, items: approvedList });
  } catch (err: unknown) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/crawler/reject', (req, res) => {
  try {
    const { id, reason } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Thiếu ID thuốc' });
    res.json({ success: true, item: crawlerService.rejectItem(id, reason) });
  } catch (err: unknown) {
    res.status(400).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/crawler/reject-all', (_req, res) => {
  try {
    const count = crawlerService.rejectAllPending();
    res.json({ success: true, count });
  } catch (err: unknown) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.put('/crawler/item/:id', (req, res) => {
  try {
    res.json({ success: true, item: crawlerService.updatePendingItem(req.params.id, req.body) });
  } catch (err: unknown) {
    res.status(400).json({ success: false, error: (err as Error).message });
  }
});

// Vercel Cron Job: Daily Maintenance (chạy dưới 30s - Bảo vệ bằng Vercel Cron Header / CRON_SECRET / SUPER_ADMIN)
apiRouter.get('/cron/daily-maintenance', async (req, res) => {
  try {
    const isVercelCron = req.headers['x-vercel-cron'] === '1';
    const authHeader = req.headers['authorization'] || '';
    const cronSecret = process.env.CRON_SECRET;
    const isSecretMatch = Boolean(cronSecret && (authHeader === `Bearer ${cronSecret}` || req.headers['x-cron-secret'] === cronSecret));
    
    let isSuperAdmin = false;
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      const payload = verifyToken(token);
      if (payload && payload.role === 'SUPER_ADMIN') {
        isSuperAdmin = true;
      }
    }

    if (!isVercelCron && !isSecretMatch && !isSuperAdmin) {
      return res.status(401).json({
        success: false,
        error: 'UNAUTHORIZED_CRON',
        message: 'Yêu cầu bảo mật: Endpoint Cron Job chỉ được phép kích hoạt bởi Vercel Cron hoặc Quản trị viên SUPER_ADMIN.',
      });
    }

    const pingResult = await dbService.pingDatabase();
    const { data } = await dbService.getClinicData();
    const catalogCount = (data?.pharmacyCatalog as unknown[])?.length || 0;

    let crawlResult = null;
    try {
      crawlResult = await crawlerService.runCrawl('scheduled', []);
    } catch (crawlErr) {
      console.warn('[Cron] Lỗi crawler nhẹ trong cron maintenance:', crawlErr);
    }

    return res.json({
      success: true,
      job: 'daily-maintenance',
      antiPause: pingResult,
      currentCatalogCount: catalogCount,
      crawlResult,
      executedAt: new Date().toISOString(),
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// Clinic Sync (Cloud & Local Hybrid - Yêu cầu xác thực tài khoản đã APPROVED)
apiRouter.get('/clinic/sync', authMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const clientEtag = req.headers['if-none-match'];
    const authUser = (req as any).user;
    const isLightweight = req.query.light === '1';
    const isPolling = req.query.poll === '1';

    // Kiểm tra nhanh ETag trong RAM/SQLite ở tốc độ 0.01ms trước khi đọc payload
    const fastEtag = dbService.getClinicEtag();
    if (clientEtag && fastEtag && clientEtag === fastEtag) {
      return res.status(304).end();
    }

    const { data, etag } = await dbService.getClinicData({ lightweight: isLightweight });

    if (clientEtag && clientEtag === etag) {
      return res.status(304).end();
    }

    res.setHeader('ETag', etag);

    if (!isPolling) {
      dbService.recordAuditLog({
        action: 'CLINIC_SYNC_PULL',
        ip: clientIp,
        status: 'SUCCESS',
        userAgent: req.headers['user-agent'],
        details: {
          user: authUser?.email,
          role: authUser?.role,
          patientsCount: (data?.patients as unknown[])?.length || 0,
          prescriptionsCount: (data?.prescriptions as unknown[])?.length || 0,
        },
      });
    }

    return res.json({ success: true, hasServerData: Boolean(data), data, etag });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/clinic/sync', authMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const authUser = (req as any).user;
    
    // Làm sạch dữ liệu y tế trước khi lưu vào Supabase (Chống XSS, Prototype Pollution)
    const sanitizedPayload = sanitizeInput(req.body || {});
    const result = await dbService.saveClinicData(sanitizedPayload);

    dbService.recordAuditLog({
      action: 'CLINIC_SYNC_PUSH',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: {
        user: authUser?.email,
        role: authUser?.role,
        updatedAt: result.updatedAt,
        etag: result.etag,
      },
    });

    res.setHeader('ETag', result.etag);
    return res.json({ success: true, updatedAt: result.updatedAt, etag: result.etag });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// ================= QUẢN LÝ MẠNG LAN, SQLITE & CLOUDFLARE TUNNEL (CHỈ DÀNH CHO SUPER_ADMIN) =================
apiRouter.get('/system/network-status', authMiddleware, adminOnlyMiddleware, (_req, res) => {
  try {
    const sqliteDiag = dbService.getSqliteDiagnostics();
    const status = tunnelService.getStatus(sqliteDiag);
    return res.json({
      success: true,
      ...status,
      sqliteDiagnostics: sqliteDiag,
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/system/tunnel/start', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const authUser = (req as any).user;

    const result = await tunnelService.startTunnel();
    const sqliteDiag = dbService.getSqliteDiagnostics();
    const fullStatus = tunnelService.getStatus(sqliteDiag);

    await dbService.recordAuditLog({
      action: 'CLOUDFLARE_TUNNEL_START',
      ip: clientIp,
      status: result.success ? 'SUCCESS' : 'FAILURE',
      userAgent: req.headers['user-agent'],
      details: {
        admin: authUser?.email,
        publicUrl: result.publicUrl,
        tunnelStatus: result.status,
      },
    });

    return res.json({
      ...result,
      network: fullStatus,
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/system/tunnel/stop', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const authUser = (req as any).user;

    const result = tunnelService.stopTunnel();
    const sqliteDiag = dbService.getSqliteDiagnostics();
    const fullStatus = tunnelService.getStatus(sqliteDiag);

    await dbService.recordAuditLog({
      action: 'CLOUDFLARE_TUNNEL_STOP',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: {
        admin: authUser?.email,
      },
    });

    return res.json({
      ...result,
      network: fullStatus,
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// ================= SAO LƯU NÓNG SQLITE (HOT BACKUP - CHỈ DÀNH CHO SUPER_ADMIN) =================
apiRouter.get('/system/backups', authMiddleware, adminOnlyMiddleware, (_req, res) => {
  try {
    const backups = dbService.listBackups();
    return res.json({ success: true, count: backups.length, backups });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/system/backups/create', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const authUser = (req as any).user;

    const backup = await dbService.createHotBackup('manual');
    await dbService.recordAuditLog({
      action: 'SQLITE_BACKUP_CREATED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: {
        admin: authUser?.email,
        filename: backup.filename,
        sizeBytes: backup.sizeBytes,
      },
    });

    return res.json({
      success: true,
      backup,
      backups: dbService.listBackups(),
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.get('/system/backups/download/:filename', authMiddleware, adminOnlyMiddleware, (req, res) => {
  try {
    const filePath = dbService.getBackupFilePath(req.params.filename);
    if (!filePath) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy bản sao lưu hợp lệ.' });
    }
    return res.download(filePath, req.params.filename);
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// ================= CAMERA AN NINH ĐA CHUẨN & NVR LƯU TRỮ XEM LẠI =================
apiRouter.get('/cameras/overview', authMiddleware, (_req, res) => {
  try {
    return res.json({ success: true, ...cameraService.getOverview() });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/cameras', authMiddleware, adminOnlyMiddleware, (req, res) => {
  try {
    const cam = cameraService.addCamera(req.body || {});
    return res.json({ success: true, camera: { ...cam, password: cam.password ? '••••••••' : '' } });
  } catch (err: unknown) {
    return res.status(400).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.put('/cameras/storage/settings', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const updated = cameraService.updateStorageSettings(req.body || {});
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    await dbService.recordAuditLog({
      action: 'CAMERA_STORAGE_UPDATED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { storagePath: updated.storagePath, retentionDays: updated.retentionDays, segmentSeconds: updated.segmentSeconds },
    });
    return res.json({ success: true, storageSettings: updated });
  } catch (err: unknown) {
    return res.status(400).json({ success: false, error: `Không thể chỉ định thư mục lưu trữ: ${(err as Error).message}` });
  }
});

apiRouter.put('/cameras/:id', authMiddleware, adminOnlyMiddleware, (req, res) => {
  try {
    const updated = cameraService.updateCamera(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ success: false, error: 'Không tìm thấy camera.' });
    return res.json({ success: true, camera: { ...updated, password: updated.password ? '••••••••' : '' } });
  } catch (err: unknown) {
    return res.status(400).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.delete('/cameras/:id', authMiddleware, adminOnlyMiddleware, (req, res) => {
  try {
    const ok = cameraService.deleteCamera(req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: 'Không tìm thấy camera.' });
    return res.json({ success: true });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/cameras/:id/stream/start', authMiddleware, (req, res) => {
  const result = cameraService.startStream(req.params.id);
  return res.status(result.success ? 200 : 400).json({ ...result, status: cameraService.getRuntimeStatus(req.params.id) });
});

apiRouter.post('/cameras/:id/stream/stop', authMiddleware, (req, res) => {
  cameraService.stopStream(req.params.id);
  return res.json({ success: true, status: cameraService.getRuntimeStatus(req.params.id) });
});

apiRouter.get('/cameras/:id/hls/:file', authMiddleware, (req, res) => {
  const filePath = cameraService.getHlsFilePath(req.params.id, req.params.file);
  if (!filePath) return res.status(404).end();
  if (req.params.file.endsWith('.m3u8')) {
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-cache');
  } else {
    res.setHeader('Content-Type', 'video/mp2t');
  }
  return res.sendFile(filePath);
});

apiRouter.get('/cameras/:id/proxy', authMiddleware, async (req, res) => {
  try {
    const cam = cameraService.getCameraById(req.params.id);
    if (!cam) return res.status(404).json({ success: false, error: 'Không tìm thấy camera.' });
    const url = cameraService.buildAuthenticatedUrl(cam);
    const upstream = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!upstream.ok) return res.status(502).json({ success: false, error: `Camera trả về HTTP ${upstream.status}` });
    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    if (contentType.includes('multipart/x-mixed-replace') && upstream.body) {
      const reader = upstream.body.getReader();
      req.on('close', () => {
        reader.cancel().catch(() => {});
      });
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      return res.end();
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    return res.send(buf);
  } catch (err: unknown) {
    return res.status(502).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/cameras/:id/record/start', authMiddleware, adminOnlyMiddleware, (req, res) => {
  const result = cameraService.startRecording(req.params.id);
  return res.status(result.success ? 200 : 400).json({ ...result, status: cameraService.getRuntimeStatus(req.params.id) });
});

apiRouter.post('/cameras/:id/record/stop', authMiddleware, adminOnlyMiddleware, (req, res) => {
  cameraService.stopRecording(req.params.id);
  return res.json({ success: true, status: cameraService.getRuntimeStatus(req.params.id) });
});

apiRouter.post(
  '/cameras/:id/recordings/upload',
  authMiddleware,
  express.raw({ type: ['video/webm', 'video/mp4', 'application/octet-stream'], limit: '100mb' }),
  (req, res) => {
    try {
      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        return res.status(400).json({ success: false, error: 'Dữ liệu video trống.' });
      }
      const contentType = String(req.headers['content-type'] || '');
      const ext: 'webm' | 'mp4' = contentType.includes('mp4') ? 'mp4' : 'webm';
      const saved = cameraService.saveUploadedRecording(req.params.id, body, ext);
      return res.json({ success: true, recording: saved });
    } catch (err: unknown) {
      return res.status(400).json({ success: false, error: (err as Error).message });
    }
  }
);

apiRouter.get('/cameras/recordings/all', authMiddleware, (req, res) => {
  const camId = typeof req.query.cameraId === 'string' && req.query.cameraId !== 'all' ? req.query.cameraId : undefined;
  return res.json({ success: true, recordings: cameraService.listRecordings(camId) });
});

apiRouter.get('/cameras/:id/recordings/play', authMiddleware, (req, res) => {
  const relId = typeof req.query.file === 'string' ? req.query.file : '';
  const filePath = cameraService.resolveRecordingFilePath(req.params.id, relId);
  if (!filePath) return res.status(404).json({ success: false, error: 'Không tìm thấy bản ghi video.' });

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const contentType = filePath.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4';

  if (req.query.download === '1') {
    return res.download(filePath);
  }

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunkSize = end - start + 1;
    const stream = fs.createReadStream(filePath, { start, end });
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    return stream.pipe(res);
  }

  res.writeHead(200, {
    'Content-Length': fileSize,
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
  });
  return fs.createReadStream(filePath).pipe(res);
});

apiRouter.delete('/cameras/:id/recordings', authMiddleware, adminOnlyMiddleware, (req, res) => {
  const relId = typeof req.query.file === 'string' ? req.query.file : '';
  const ok = cameraService.deleteRecording(req.params.id, relId);
  return res.status(ok ? 200 : 404).json({ success: ok });
});

// ================= TRUNG TÂM IOT THÔNG MINH (TUYA / HOME ASSISTANT / WEBHOOK) =================
apiRouter.get('/iot/overview', authMiddleware, (_req, res) => {
  try {
    return res.json({ success: true, ...iotService.getOverview() });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.put('/iot/credentials', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    iotService.updateCredentials(req.body || {});
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    await dbService.recordAuditLog({
      action: 'IOT_CREDENTIALS_UPDATED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { updatedTuya: Boolean(req.body?.tuya), updatedHA: Boolean(req.body?.homeAssistant) },
    });
    return res.json({ success: true, ...iotService.getOverview() });
  } catch (err: unknown) {
    return res.status(400).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/iot/devices', authMiddleware, adminOnlyMiddleware, (req, res) => {
  try {
    const device = iotService.addDevice(req.body || {});
    return res.json({ success: true, device });
  } catch (err: unknown) {
    return res.status(400).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.put('/iot/devices/:id', authMiddleware, adminOnlyMiddleware, (req, res) => {
  const updated = iotService.updateDevice(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ success: false, error: 'Không tìm thấy thiết bị.' });
  return res.json({ success: true, device: updated });
});

apiRouter.delete('/iot/devices/:id', authMiddleware, adminOnlyMiddleware, (req, res) => {
  const ok = iotService.deleteDevice(req.params.id);
  return res.status(ok ? 200 : 404).json({ success: ok });
});

apiRouter.post('/iot/devices/:id/toggle', authMiddleware, async (req, res) => {
  try {
    const desired = typeof req.body?.state === 'boolean' ? req.body.state : undefined;
    const result = await iotService.toggleDevice(req.params.id, desired);
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    await dbService.recordAuditLog({
      action: 'IOT_DEVICE_TOGGLED',
      ip: clientIp,
      status: result.success ? 'SUCCESS' : 'FAILURE',
      userAgent: req.headers['user-agent'],
      details: { deviceId: req.params.id, isOn: result.device?.isOn, error: result.error },
    });
    return res.status(result.success ? 200 : 400).json(result);
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

apiRouter.post('/iot/scenes/:id/run', authMiddleware, async (req, res) => {
  try {
    const result = await iotService.executeScene(req.params.id);
    return res.json(result);
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: (err as Error).message });
  }
});

// Helper kiểm tra IP mạng LAN nội bộ (phục vụ khóa bảo mật lanOnly cho MCP API Key)
function isPrivateLanIp(rawIp: string): boolean {
  const ip = String(rawIp || '').trim().replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const m172 = ip.match(/^172\.(\d{1,3})\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

// ================= TRUNG TÂM XUẤT DỮ LIỆU TOÀN DIỆN (CSV / EXCEL / JSON / MÃ HÓA / SQLITE) =================
const VALID_EXPORT_TYPES: ExportDatasetType[] = [
  'patients',
  'prescriptions',
  'pharmacy',
  'revenue',
  'audit_logs',
  'iot_camera',
  'all',
];

apiRouter.get('/export/dataset/:type', authMiddleware, async (req, res) => {
  const type = String(req.params.type || '') as ExportDatasetType;
  const rawFormat = String(req.query.format || 'csv').toLowerCase();
  const format: ExportFormat = rawFormat === 'xls' || rawFormat === 'json' ? rawFormat : 'csv';
  if (!VALID_EXPORT_TYPES.includes(type)) {
    return res.status(400).json({ success: false, error: `Loại dữ liệu không hợp lệ: ${type}` });
  }
  try {
    const result = await buildDatasetExport(type, format);
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    await dbService.recordAuditLog({
      action: 'DATA_EXPORTED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { type, format, filename: result.filename },
    });
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(result.content);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Lỗi xuất dữ liệu.' });
  }
});

apiRouter.get('/export/all', authMiddleware, async (req, res) => {
  const rawFormat = String(req.query.format || 'json').toLowerCase();
  const format: ExportFormat = rawFormat === 'xls' || rawFormat === 'csv' ? rawFormat : 'json';
  try {
    const result = await buildDatasetExport('all', format);
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    await dbService.recordAuditLog({
      action: 'DATA_EXPORTED_ALL',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { format, filename: result.filename },
    });
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(result.content);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Lỗi xuất toàn bộ dữ liệu.' });
  }
});

apiRouter.post('/export/encrypted', authMiddleware, async (req, res) => {
  try {
    const passphrase = String(req.body?.passphrase || '');
    if (passphrase.length < 8) {
      return res.status(400).json({
        success: false,
        error: 'Mật khẩu mã hóa phải có ít nhất 8 ký tự.',
      });
    }
    const payload = await collectClinicExportPayload();
    const bundle = encryptExportBundle(payload, passphrase);
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `PhongKham_BS_Dieu_Encrypted_${stamp}.clinic.enc.json`;
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    await dbService.recordAuditLog({
      action: 'DATA_EXPORTED_ENCRYPTED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { filename, kdf: bundle.kdf, cipher: bundle.cipher },
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(JSON.stringify(bundle, null, 2));
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Không thể mã hóa bản sao lưu.' });
  }
});

apiRouter.post('/export/decrypt-preview', authMiddleware, adminOnlyMiddleware, (req, res) => {
  try {
    const bundle = req.body?.bundle;
    const passphrase = String(req.body?.passphrase || '');
    const decoded = decryptExportBundle(bundle, passphrase) as any;
    return res.json({
      success: true,
      summary: {
        exportedAt: decoded?.exportedAt || null,
        system: decoded?.system || null,
        patientsCount: Array.isArray(decoded?.patients) ? decoded.patients.length : 0,
        prescriptionsCount: Array.isArray(decoded?.prescriptions) ? decoded.prescriptions.length : 0,
        pharmacyCount: Array.isArray(decoded?.pharmacyCatalog) ? decoded.pharmacyCatalog.length : 0,
        auditLogsCount: Array.isArray(decoded?.auditLogs) ? decoded.auditLogs.length : 0,
      },
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Không thể giải mã.' });
  }
});

apiRouter.get('/export/sqlite', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const entry = await dbService.createHotBackup('export');
    const filePath = dbService.getBackupFilePath(entry.filename);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy file snapshot SQLite.' });
    }
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    await dbService.recordAuditLog({
      action: 'SQLITE_SNAPSHOT_EXPORTED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { filename: entry.filename, sizeBytes: entry.sizeBytes },
    });
    res.setHeader('Content-Type', 'application/x-sqlite3');
    res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(filePath);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Lỗi tạo snapshot SQLite.' });
  }
});

// ================= MCP SERVER (MODEL CONTEXT PROTOCOL) CHO CHATGPT / GEMINI / CLAUDE / CURSOR =================
function setMcpCorsHeaders(res: express.Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, x-mcp-api-key, Mcp-Session-Id, MCP-Protocol-Version'
  );
  res.setHeader('Cache-Control', 'no-store');
}

function extractMcpApiKey(req: express.Request): string {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const headerKey = req.headers['x-mcp-api-key'];
  if (typeof headerKey === 'string') return headerKey.trim();
  return '';
}

apiRouter.options('/mcp', (_req, res) => {
  setMcpCorsHeaders(res);
  return res.status(204).end();
});

apiRouter.get('/mcp', (req, res) => {
  setMcpCorsHeaders(res);
  const rawKey = extractMcpApiKey(req);
  const verified = rawKey ? dbService.verifyMcpApiKey(rawKey) : null;
  const accept = String(req.headers.accept || '');

  if (verified && accept.includes('text/event-stream')) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Connection', 'keep-alive');
    res.write(`event: endpoint\ndata: /mcp\n\n`);
    const heartbeat = setInterval(() => {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 20000);
    req.on('close', () => clearInterval(heartbeat));
    return;
  }

  return res.json({
    name: 'phong-kham-bs-tran-van-dieu-mcp',
    version: '2.5.0',
    protocolVersion: MCP_PROTOCOL_VERSION,
    transport: 'streamable-http',
    auth: 'Bearer <MCP_API_KEY>',
    toolsCount: MCP_TOOLS.length,
    status: 'READY',
  });
});

apiRouter.post('/mcp', async (req, res) => {
  setMcpCorsHeaders(res);
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
  const rawKey = extractMcpApiKey(req);
  const verified = rawKey ? dbService.verifyMcpApiKey(rawKey) : null;

  if (!verified) {
    await dbService.recordAuditLog({
      action: 'MCP_AUTH_FAILED',
      ip: clientIp,
      status: 'BLOCKED',
      userAgent: req.headers['user-agent'],
      details: { hasKey: Boolean(rawKey) },
    });
    return res.status(401).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: {
        code: -32001,
        message: 'Unauthorized: Vui lòng cung cấp MCP API Key hợp lệ qua header Authorization: Bearer <pk_mcp_...>',
      },
    });
  }

  if (verified.lanOnly && !isPrivateLanIp(clientIp)) {
    await dbService.recordAuditLog({
      action: 'MCP_LAN_ONLY_BLOCKED',
      ip: clientIp,
      status: 'BLOCKED',
      userAgent: req.headers['user-agent'],
      details: { keyName: verified.name },
    });
    return res.status(403).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: {
        code: -32003,
        message: 'Forbidden: Khóa MCP này chỉ cho phép kết nối từ mạng LAN nội bộ.',
      },
    });
  }

  const ctx = {
    keyId: verified.id,
    keyName: verified.name,
    scope: verified.scope,
    maskPii: verified.maskPii,
  };

  if (Array.isArray(req.body)) {
    const responses = [];
    for (const msg of req.body) {
      if (msg?.method === 'tools/call') {
        await dbService.recordAuditLog({
          action: 'MCP_TOOL_CALLED',
          ip: clientIp,
          status: 'SUCCESS',
          userAgent: req.headers['user-agent'],
          details: { keyName: verified.name, tool: msg?.params?.name, scope: verified.scope },
        });
      }
      const r = await handleMcpJsonRpc(msg, ctx);
      if (r) responses.push(r);
    }
    if (responses.length === 0) return res.status(202).end();
    return res.json(responses);
  }

  if (req.body?.method === 'tools/call') {
    await dbService.recordAuditLog({
      action: 'MCP_TOOL_CALLED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { keyName: verified.name, tool: req.body?.params?.name, scope: verified.scope },
    });
  }

  const rpcResponse = await handleMcpJsonRpc(req.body, ctx);
  if (!rpcResponse) return res.status(202).end();
  return res.json(rpcResponse);
});

apiRouter.delete('/mcp', (_req, res) => {
  setMcpCorsHeaders(res);
  return res.status(204).end();
});

apiRouter.get('/mcp/keys', authMiddleware, adminOnlyMiddleware, (_req, res) => {
  try {
    return res.json({ success: true, keys: dbService.listMcpApiKeys() });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message });
  }
});

apiRouter.post('/mcp/keys', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  try {
    const { name, scope, maskPii, lanOnly } = req.body || {};
    const created = dbService.createMcpApiKey({
      name: String(name || 'MCP AI Client'),
      scope: scope === 'read_write' ? 'read_write' : 'read_only',
      maskPii: maskPii !== false,
      lanOnly: Boolean(lanOnly),
    });
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    await dbService.recordAuditLog({
      action: 'MCP_KEY_CREATED',
      ip: clientIp,
      status: 'SUCCESS',
      userAgent: req.headers['user-agent'],
      details: { id: created.id, name: created.name, scope: created.scope, maskPii: created.maskPii, lanOnly: created.lanOnly },
    });
    return res.json({ success: true, key: created });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Không thể tạo khóa MCP.' });
  }
});

apiRouter.delete('/mcp/keys/:id', authMiddleware, adminOnlyMiddleware, async (req, res) => {
  const ok = dbService.revokeMcpApiKey(req.params.id);
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
  await dbService.recordAuditLog({
    action: 'MCP_KEY_REVOKED',
    ip: clientIp,
    status: ok ? 'SUCCESS' : 'FAILURE',
    userAgent: req.headers['user-agent'],
    details: { id: req.params.id },
  });
  return res.status(ok ? 200 : 404).json({ success: ok });
});

apiRouter.post('/mcp/test', authMiddleware, adminOnlyMiddleware, async (_req, res) => {
  const start = Date.now();
  try {
    const testCtx = {
      keyId: 'internal-selftest',
      keyName: 'Internal Self-Test',
      scope: 'read_only' as const,
      maskPii: true,
    };
    const initRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' }, testCtx);
    const listRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, testCtx);
    const callRes = await handleMcpJsonRpc(
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'clinic_get_overview', arguments: {} } },
      testCtx
    );
    const overviewText = (callRes?.result as any)?.content?.[0]?.text || '{}';
    const tools = (listRes?.result as any)?.tools || [];
    return res.json({
      success: true,
      latencyMs: Date.now() - start,
      protocolVersion: (initRes?.result as any)?.protocolVersion || MCP_PROTOCOL_VERSION,
      toolsCount: tools.length,
      overview: JSON.parse(overviewText),
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Self-test MCP thất bại.' });
  }
});

// Mount router under BOTH /api and / to handle all routing environments seamlessly
app.use('/api', apiRouter);
app.use('/', apiRouter);
