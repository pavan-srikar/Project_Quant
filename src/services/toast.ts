// Global toast store backed by sonner.
// Keeps the same lightweight pub-sub API so call sites don't change.

import { toast as sonnerToast } from "sonner";

export interface ToastPayload {
  type: "info" | "success" | "warning" | "error";
  title: string;
  message: string;
}

type Listener = (t: ToastPayload) => void;
const listeners = new Set<Listener>();

function fireToast(type: ToastPayload["type"], title: string, message: string) {
  const payload: ToastPayload = { type, title, message };
  listeners.forEach((fn) => fn(payload));

  const fn =
    type === "success"
      ? sonnerToast.success
      : type === "error"
        ? sonnerToast.error
        : type === "warning"
          ? sonnerToast.warning
          : sonnerToast.info;
  fn(title, { description: message });
}

export const toast = {
  /** Fire a toast (rendered by the sonner Toaster mounted at the app root). */
  fire(type: ToastPayload["type"], title: string, message: string) {
    fireToast(type, title, message);
  },

  success(title: string, message: string) {
    fireToast("success", title, message);
  },
  error(title: string, message: string) {
    fireToast("error", title, message);
  },
  info(title: string, message: string) {
    fireToast("info", title, message);
  },
  warning(title: string, message: string) {
    fireToast("warning", title, message);
  },

  /** Subscribe — returns unsubscribe function. */
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};
