// Global toast facade backed by sonner.

import { toast as sonnerToast } from "sonner";

export interface ToastPayload {
  type: "info" | "success" | "warning" | "error";
  title: string;
  message: string;
}

function fireToast(type: ToastPayload["type"], title: string, message: string) {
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
};
