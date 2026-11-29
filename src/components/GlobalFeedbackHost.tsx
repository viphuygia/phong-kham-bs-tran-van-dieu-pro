import React, { useEffect, useState, useRef } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Info,
  XCircle,
  X,
  HelpCircle,
  Edit3,
} from 'lucide-react';
import {
  ToastEventDetail,
  ConfirmOptions,
  PromptOptions,
  subscribeToToasts,
  registerFeedbackHandlers,
} from '../utils/uiFeedback';

interface ActiveConfirm extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

interface ActivePrompt extends PromptOptions {
  resolve: (value: string | null) => void;
}

export const GlobalFeedbackHost: React.FC = () => {
  const [toasts, setToasts] = useState<ToastEventDetail[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<ActiveConfirm | null>(null);
  const [promptDialog, setPromptDialog] = useState<ActivePrompt | null>(null);
  const [promptInput, setPromptInput] = useState('');
  const promptInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsubToast = subscribeToToasts((toast) => {
      setToasts((prev) => [...prev.slice(-4), toast]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== toast.id));
      }, toast.durationMs);
    });

    const unsubHandlers = registerFeedbackHandlers({
      onConfirm: (options) =>
        new Promise<boolean>((resolve) => {
          setConfirmDialog({ ...options, resolve });
        }),
      onPrompt: (options) =>
        new Promise<string | null>((resolve) => {
          setPromptInput(options.defaultValue || '');
          setPromptDialog({ ...options, resolve });
        }),
    });

    return () => {
      unsubToast();
      unsubHandlers();
    };
  }, []);

  useEffect(() => {
    if (promptDialog) {
      setTimeout(() => promptInputRef.current?.focus(), 40);
    }
  }, [promptDialog]);

  const handleConfirmClose = (result: boolean) => {
    if (confirmDialog) {
      confirmDialog.resolve(result);
      setConfirmDialog(null);
    }
  };

  const handlePromptClose = (submitted: boolean) => {
    if (promptDialog) {
      promptDialog.resolve(submitted ? promptInput : null);
      setPromptDialog(null);
    }
  };

  return (
    <>
      {/* Global Non-Blocking Toast Stack */}
      <div
        aria-live="polite"
        className="no-print fixed bottom-5 right-5 z-[100000] flex flex-col gap-2 max-w-sm w-[calc(100vw-2.5rem)] pointer-events-none"
      >
        {toasts.map((toast) => {
          const styleMap = {
            success:
              'bg-emerald-950/95 border-emerald-500/70 text-emerald-50 shadow-emerald-950/40',
            warning:
              'bg-amber-950/95 border-amber-500/70 text-amber-50 shadow-amber-950/40',
            error:
              'bg-rose-950/95 border-rose-500/70 text-rose-50 shadow-rose-950/40',
            info: 'bg-slate-900/95 border-slate-600/80 text-slate-50 shadow-slate-950/40',
          }[toast.type];

          const IconComponent = {
            success: CheckCircle2,
            warning: AlertTriangle,
            error: XCircle,
            info: Info,
          }[toast.type];

          const iconColor = {
            success: 'text-emerald-400',
            warning: 'text-amber-400',
            error: 'text-rose-400',
            info: 'text-sky-400',
          }[toast.type];

          return (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-xl backdrop-blur-md text-xs leading-relaxed animate-fadeIn ${styleMap}`}
            >
              <IconComponent className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
              <div className="flex-1 whitespace-pre-line font-medium">{toast.message}</div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                className="text-white/60 hover:text-white p-0.5 cursor-pointer shrink-0"
                aria-label="Đóng thông báo"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Confirm Dialog */}
      {confirmDialog && (
        <div
          className="no-print fixed inset-0 z-[100001] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => handleConfirmClose(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmDialog.danger
                    ? 'bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-400'
                    : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400'
                }`}
              >
                <HelpCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                  {confirmDialog.title || 'Xác nhận thao tác'}
                </h3>
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                  {confirmDialog.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleConfirmClose(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {confirmDialog.cancelText || 'Hủy bỏ'}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => handleConfirmClose(true)}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white cursor-pointer shadow-sm ${
                  confirmDialog.danger
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-700 hover:bg-emerald-600'
                }`}
              >
                {confirmDialog.confirmText || 'Đồng ý'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prompt Dialog */}
      {promptDialog && (
        <div
          className="no-print fixed inset-0 z-[100001] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => handlePromptClose(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handlePromptClose(true);
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Edit3 className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                  {promptDialog.title || 'Nhập thông tin'}
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">
                  {promptDialog.message}
                </p>
              </div>
            </div>
            <input
              ref={promptInputRef}
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder={promptDialog.placeholder || 'Nhập nội dung...'}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => handlePromptClose(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {promptDialog.cancelText || 'Hủy bỏ'}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer shadow-sm"
              >
                {promptDialog.confirmText || 'Xác nhận'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
};
