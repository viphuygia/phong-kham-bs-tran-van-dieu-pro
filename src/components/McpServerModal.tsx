import React, { useState, useEffect } from 'react';
import {
  Plug,
  KeyRound,
  BookOpen,
  Copy,
  Check,
  Trash2,
  Plus,
  X,
  ShieldCheck,
  Activity,
  Loader2,
  AlertTriangle,
  Wifi,
} from 'lucide-react';
import { getAuthHeaders } from '../utils/authClient';
import { showConfirm, showToast } from '../utils/uiFeedback';
import type { NetworkStatusData } from './RemoteAccessModal';

interface McpApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  scope: 'read_only' | 'read_write';
  maskPii: boolean;
  lanOnly: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  requestCount: number;
  revoked: boolean;
}

interface McpServerModalProps {
  isOpen: boolean;
  onClose: () => void;
  networkStatus: NetworkStatusData | null;
}

export const McpServerModal: React.FC<McpServerModalProps> = ({
  isOpen,
  onClose,
  networkStatus,
}) => {
  const [tab, setTab] = useState<'keys' | 'guide'>('keys');
  const [keys, setKeys] = useState<McpApiKeyRow[]>([]);
  const [loading, setLoading] = useState(false);

  // New key form
  const [keyName, setKeyName] = useState('');
  const [scope, setScope] = useState<'read_only' | 'read_write'>('read_only');
  const [maskPii, setMaskPii] = useState(true);
  const [lanOnly, setLanOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);

  // Live test
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    latencyMs: number;
    protocolVersion: string;
    toolsCount: number;
    overview?: any;
  } | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadKeys = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/mcp/keys', { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok && json.success && Array.isArray(json.keys)) {
        setKeys(json.keys);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    if (isOpen) {
      loadKeys();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      showToast('Đã sao chép vào clipboard!', 'success', 2000);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      showToast('Không thể sao chép tự động, vui lòng bôi đen copy.', 'warning');
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch('/api/mcp/keys', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          name: keyName.trim() || 'AI Assistant',
          scope,
          maskPii,
          lanOnly,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success && json.key?.rawKey) {
        setNewlyCreatedKey(json.key.rawKey);
        setKeyName('');
        showToast('Đã tạo MCP API Key mới! Hãy sao chép ngay (chỉ hiện 1 lần).', 'success');
        await loadKeys();
      } else {
        showToast(json?.error || 'Không thể tạo khóa MCP.', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Lỗi kết nối.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeKey = async (id: string, name: string) => {
    const ok = await showConfirm({
      title: 'Thu hồi MCP API Key',
      message: `Thu hồi khóa "${name}"? Ứng dụng AI đang dùng khóa này sẽ bị ngắt kết nối ngay lập tức.`,
      danger: true,
      confirmText: 'Thu hồi khóa',
    });
    if (!ok) return;
    const res = await fetch(`/api/mcp/keys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (res.ok) {
      showToast(`Đã thu hồi khóa "${name}".`, 'success');
      await loadKeys();
    } else {
      showToast('Không thể thu hồi khóa.', 'error');
    }
  };

  const handleSelfTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/mcp/test', { method: 'POST', headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok && json.success) {
        setTestResult({
          latencyMs: json.latencyMs,
          protocolVersion: json.protocolVersion,
          toolsCount: json.toolsCount,
          overview: json.overview,
        });
        showToast(`MCP Server OK (${json.toolsCount} tools, ${json.latencyMs}ms)`, 'success');
      } else {
        showToast(json?.error || 'Kiểm tra MCP thất bại.', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Lỗi kiểm tra MCP.', 'error');
    } finally {
      setTesting(false);
    }
  };

  const activeKeyPlaceholder = newlyCreatedKey || 'pk_mcp_THAY_BANG_KHOA_CUA_BAN';
  const localHttpUrl = `${window.location.origin}/mcp`;
  const lanUrl = networkStatus?.lanIp ? `http://${networkStatus.lanIp}:${networkStatus.port || 3000}/mcp` : 'http://192.168.0.6:3000/mcp';
  const tunnelUrl =
    networkStatus?.tunnel?.status === 'ACTIVE' && networkStatus?.tunnel?.publicUrl
      ? `${networkStatus.tunnel.publicUrl}/mcp`
      : 'https://xxxx.trycloudflare.com/mcp';

  const geminiSnippet = JSON.stringify(
    {
      mcpServers: {
        'phong-kham-bs-dieu': {
          url: localHttpUrl,
          headers: { Authorization: `Bearer ${activeKeyPlaceholder}` },
        },
      },
    },
    null,
    2
  );

  const stdioSnippet = JSON.stringify(
    {
      mcpServers: {
        'phong-kham-bs-dieu-local': {
          command: 'npx',
          args: ['tsx', 'mcp-stdio.ts'],
          cwd: 'C:/Users/admin/antigravity/Phong_Kham',
          env: {
            MCP_MASK_PII: 'true',
            MCP_ALLOW_WRITE: 'true',
          },
        },
      },
    },
    null,
    2
  );

  const cursorSnippet = JSON.stringify(
    {
      mcpServers: {
        'phong-kham-bs-dieu': {
          type: 'http',
          url: localHttpUrl,
          headers: { Authorization: `Bearer ${activeKeyPlaceholder}` },
        },
      },
    },
    null,
    2
  );

  const curlSnippet = `curl -sS -X POST "${localHttpUrl}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${activeKeyPlaceholder}" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"clinic_get_overview","arguments":{}}}'`;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-indigo-900 via-slate-900 to-emerald-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center">
              <Plug className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold uppercase tracking-tight">
                MCP AI Server (ChatGPT · Gemini · Claude · Cursor · Antigravity)
              </h2>
              <p className="text-[11px] text-emerald-200">
                Chuẩn Model Context Protocol 2025-03-26 · 10 công cụ lâm sàng &amp; IoT · Khóa SHA-256 + Ẩn PII mặc định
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

        {/* Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-4 pt-2 gap-2 text-xs font-bold shrink-0">
          <button
            type="button"
            onClick={() => setTab('keys')}
            className={`pb-2.5 px-3 border-b-2 flex items-center gap-1.5 cursor-pointer ${
              tab === 'keys'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Quản Lý MCP API Keys ({keys.filter((k) => !k.revoked).length})
          </button>
          <button
            type="button"
            onClick={() => setTab('guide')}
            className={`pb-2.5 px-3 border-b-2 flex items-center gap-1.5 cursor-pointer ${
              tab === 'guide'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Hướng Dẫn Kết Nối (Copy-Paste)
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {tab === 'keys' && (
            <>
              {/* Live Endpoint Status & Self-test */}
              <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 text-xs min-w-0">
                  <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-300">
                    <Wifi className="w-4 h-4 shrink-0" />
                    <span>Endpoint Streamable HTTP:</span>
                    <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 font-mono text-[11px] truncate">
                      {localHttpUrl}
                    </code>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    LAN: <code className="font-mono">{lanUrl}</code> • Tunnel:{' '}
                    <code className="font-mono">{tunnelUrl}</code>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={testing}
                  onClick={handleSelfTest}
                  className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Activity className="w-4 h-4" />}
                  Kiểm tra MCP Server Live
                </button>
              </div>

              {testResult && (
                <div className="p-3 rounded-xl bg-slate-900 text-emerald-300 border border-emerald-700/60 text-[11px] font-mono space-y-1">
                  <div className="flex items-center gap-2 font-bold">
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      MCP ONLINE · Protocol {testResult.protocolVersion} · {testResult.toolsCount} tools · {testResult.latencyMs}ms
                    </span>
                  </div>
                  {testResult.overview && (
                    <div className="text-slate-300">
                      BN: {testResult.overview.patientsCount} · Toa: {testResult.overview.prescriptionsCount} · Kho thuốc:{' '}
                      {testResult.overview.drugsCount} · Camera: {testResult.overview.camerasCount} · IoT:{' '}
                      {testResult.overview.iotDevicesCount}
                    </div>
                  )}
                </div>
              )}

              {/* Newly Created Key One-Time Reveal */}
              {newlyCreatedKey && (
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-400 dark:border-amber-600 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Sao chép API Key này ngay bây giờ (chỉ hiển thị duy nhất 1 lần):</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-amber-300 dark:border-amber-700 font-mono text-xs text-slate-900 dark:text-emerald-300 break-all">
                      {newlyCreatedKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(newlyCreatedKey, 'new-key')}
                      className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedId === 'new-key' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      Copy
                    </button>
                  </div>
                </div>
              )}

              {/* Create Key Form */}
              <form
                onSubmit={handleCreateKey}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-3"
              >
                <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-emerald-600" />
                  Tạo MCP API Key Mới
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                    placeholder="Tên ứng dụng (VD: ChatGPT, Gemini CLI)"
                    className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    required
                  />
                  <select
                    value={scope}
                    onChange={(e) => setScope(e.target.value as 'read_only' | 'read_write')}
                    className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold"
                  >
                    <option value="read_only">Chỉ ĐỌC (read_only - An toàn nhất)</option>
                    <option value="read_write">Đọc + Điều khiển IoT (read_write)</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={maskPii}
                        onChange={(e) => setMaskPii(e.target.checked)}
                        className="rounded text-emerald-600"
                      />
                      <span>Ẩn PII bệnh nhân (SĐT/CCCD/Địa chỉ)</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={lanOnly}
                        onChange={(e) => setLanOnly(e.target.checked)}
                        className="rounded text-emerald-600"
                      />
                      <span>Chỉ cho phép trong mạng LAN nội bộ</span>
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={creating}
                    className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                    Tạo Khóa API
                  </button>
                </div>
              </form>

              {/* Keys List */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Danh sách khóa API đã cấp ({keys.length}):
                </div>
                {loading ? (
                  <div className="p-6 text-center text-xs text-slate-500">Đang tải...</div>
                ) : keys.length === 0 ? (
                  <div className="p-6 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500">
                    Chưa có khóa MCP nào. Hãy tạo khóa đầu tiên ở trên để kết nối ChatGPT / Gemini / Claude.
                  </div>
                ) : (
                  keys.map((k) => (
                    <div
                      key={k.id}
                      className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        k.revoked
                          ? 'bg-slate-100/60 dark:bg-slate-800/30 border-slate-200 dark:border-slate-800 opacity-60'
                          : 'bg-white dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                          <span>{k.name}</span>
                          <code className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-900 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                            {k.keyPrefix}
                          </code>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] ${
                              k.scope === 'read_write'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            }`}
                          >
                            {k.scope}
                          </span>
                          {k.maskPii && (
                            <span className="px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 text-[10px]">
                              maskPII
                            </span>
                          )}
                          {k.lanOnly && (
                            <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 text-[10px]">
                              LAN-only
                            </span>
                          )}
                          {k.revoked && (
                            <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 text-[10px]">
                              ĐÃ THU HỒI
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Lượt gọi: {k.requestCount} · Tạo: {new Date(k.createdAt).toLocaleString('vi-VN')}
                          {k.lastUsedAt ? ` · Dùng gần nhất: ${new Date(k.lastUsedAt).toLocaleString('vi-VN')}` : ''}
                        </div>
                      </div>
                      {!k.revoked && (
                        <button
                          type="button"
                          onClick={() => handleRevokeKey(k.id, k.name)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 dark:bg-rose-950/60 dark:hover:bg-rose-900 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0 self-end sm:self-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Thu hồi
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {tab === 'guide' && (
            <div className="space-y-4 text-xs">
              {/* 1. ChatGPT */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                  1. ChatGPT (Web / Desktop — Custom MCP Connector qua Cloudflare Tunnel)
                </h3>
                <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                  <li>
                    Mở <strong>Kết Nối Từ Xa &amp; Mạng LAN</strong> trên Header và bật <strong>Cloudflare Tunnel</strong> để lấy link HTTPS công khai.
                  </li>
                  <li>
                    Vào ChatGPT → <strong>Settings → Connectors / Apps → Create</strong> (bật Developer Mode nếu cần).
                  </li>
                  <li>
                    Điền <strong>MCP Server URL</strong>: <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 font-mono text-emerald-700 dark:text-emerald-300">{tunnelUrl}</code>
                  </li>
                  <li>
                    Chọn Authentication: <strong>Bearer Token / API Key</strong> và dán khóa <code className="font-mono">{activeKeyPlaceholder}</code> (khuyến nghị tạo khóa <code>read_only</code> + bật <code>maskPii</code>).
                  </li>
                </ol>
              </div>

              {/* 2. Gemini CLI / Antigravity HTTP */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                    2. Gemini CLI (<code>~/.gemini/settings.json</code>) &amp; Google Antigravity
                  </h3>
                  <button
                    type="button"
                    onClick={() => copyText(geminiSnippet, 'gemini')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === 'gemini' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy JSON
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-emerald-300 font-mono text-[11px] overflow-x-auto">
                  {geminiSnippet}
                </pre>
              </div>

              {/* 3. Claude Desktop (Stdio local) */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                    3. Claude Desktop (<code>claude_desktop_config.json</code> — Local Stdio không mở port)
                  </h3>
                  <button
                    type="button"
                    onClick={() => copyText(stdioSnippet, 'claude')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === 'claude' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy JSON
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-sky-300 font-mono text-[11px] overflow-x-auto">
                  {stdioSnippet}
                </pre>
              </div>

              {/* 4. Cursor */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                    4. Cursor IDE (<code>.cursor/mcp.json</code>)
                  </h3>
                  <button
                    type="button"
                    onClick={() => copyText(cursorSnippet, 'cursor')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === 'cursor' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy JSON
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-amber-300 font-mono text-[11px] overflow-x-auto">
                  {cursorSnippet}
                </pre>
              </div>

              {/* 5. cURL Test */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                    5. Kiểm thử nhanh bằng cURL
                  </h3>
                  <button
                    type="button"
                    onClick={() => copyText(curlSnippet, 'curl')}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === 'curl' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto">
                  {curlSnippet}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
