export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ToastEventDetail {
  id: string;
  message: string;
  type: ToastType;
  durationMs: number;
}

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export interface PromptOptions {
  title?: string;
  message: string;
  defaultValue?: string;
  placeholder?: string;
  confirmText?: string;
  cancelText?: string;
}

type ToastListener = (toast: ToastEventDetail) => void;
type ConfirmHandler = (options: ConfirmOptions) => Promise<boolean>;
type PromptHandler = (options: PromptOptions) => Promise<string | null>;

const toastListeners = new Set<ToastListener>();
let confirmHandler: ConfirmHandler | null = null;
let promptHandler: PromptHandler | null = null;

export function subscribeToToasts(listener: ToastListener): () => void {
  toastListeners.add(listener);
  return () => {
    toastListeners.delete(listener);
  };
}

export function registerFeedbackHandlers(handlers: {
  onConfirm: ConfirmHandler;
  onPrompt: PromptHandler;
}): () => void {
  confirmHandler = handlers.onConfirm;
  promptHandler = handlers.onPrompt;
  return () => {
    confirmHandler = null;
    promptHandler = null;
  };
}

export function showToast(
  message: string,
  type: ToastType = 'info',
  durationMs: number = 3800
): void {
  const detail: ToastEventDetail = {
    id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    message,
    type,
    durationMs,
  };
  toastListeners.forEach((fn) => fn(detail));
}

export async function showConfirm(
  messageOrOptions: string | ConfirmOptions
): Promise<boolean> {
  const options: ConfirmOptions =
    typeof messageOrOptions === 'string'
      ? { message: messageOrOptions }
      : messageOrOptions;

  if (confirmHandler) {
    return confirmHandler(options);
  }
  return window.confirm(options.message);
}

export async function showPrompt(
  messageOrOptions: string | PromptOptions,
  defaultValue?: string
): Promise<string | null> {
  const options: PromptOptions =
    typeof messageOrOptions === 'string'
      ? { message: messageOrOptions, defaultValue }
      : messageOrOptions;

  if (promptHandler) {
    return promptHandler(options);
  }
  return window.prompt(options.message, options.defaultValue);
}
