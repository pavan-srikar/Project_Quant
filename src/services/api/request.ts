/** Thin HTTP client for the Project Quant API */
import { useFeedStatusStore } from "../stores/feedStatusStore.ts";

/** API base URL — uses VITE_API_URL env var (for direct gateway access) or /api (nginx proxy) */
export const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL.replace(/\/$/, "")}/api`
  : "/api";

const BASE = API_BASE;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function resolveResponse<T>(res: Response): Promise<T> {
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 429) {
      const rl = (json?.detail && typeof json.detail === "object" ? json.detail : json) as Record<
        string,
        unknown
      > | null;
      const retryHdr = Number(res.headers.get("retry-after") || "0");
      const retrySec = Number(rl?.retry_after_sec ?? (retryHdr > 0 ? retryHdr : 60));
      const resetIso = typeof rl?.reset_at_iso === "string" ? rl.reset_at_iso : null;
      const resetMs = resetIso ? Date.parse(resetIso) : Date.now() + retrySec * 1000;
      const provider = typeof rl?.provider === "string" ? rl.provider : "Market Data";
      const rlMsg =
        typeof rl?.message === "string"
          ? rl.message
          : `${provider} rate limit exceeded — retry in ${retrySec}s`;
      useFeedStatusStore.getState().setRateLimit({
        provider,
        retryAfterSec: retrySec,
        resetAtMs: Number.isFinite(resetMs) ? resetMs : Date.now() + retrySec * 1000,
        message: rlMsg,
      });
    }
    const err = json?.error || {};
    const detail = json?.detail;
    const detailMsg =
      typeof detail === "string"
        ? detail
        : detail && typeof detail === "object" && typeof detail.message === "string"
          ? detail.message
          : undefined;
    const code = err.code || (res.status === 429 ? "RATE_LIMIT" : "UNKNOWN");
    const fieldErrors = (err.details?.validation?.fieldErrors ?? {}) as Record<string, string[]>;
    const firstFieldMessage = Object.values(fieldErrors).flat()[0];
    const message = firstFieldMessage || detailMsg || err.message || res.statusText;
    throw new ApiError(res.status, code, message, err.details);
  }
  // Legacy { data: ... } envelopes are unwrapped, but paginated payloads
  // ({ data, total, page, pageSize, totalPages }) must stay intact — their
  // `data` is the row list and the pagination fields live beside it.
  if (json && typeof json === "object" && "data" in json) {
    const isPaginated = "totalPages" in json || "pageSize" in json;
    if (!isPaginated) {
      return json.data;
    }
  }
  return json;
}

export interface RequestOptions extends RequestInit {
  /** Request timeout in milliseconds. Defaults to 20 000 ms. Pass 0 to disable. */
  timeoutMs?: number;
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { timeoutMs = 20_000, ...fetchOpts } = opts;

  const token = localStorage.getItem("access_token");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((fetchOpts.headers as Record<string, string>) || {}),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  // Abort controller for timeout — ensures the button never hangs forever
  // when the server is slow or the connection drops mid-request.
  const controller = new AbortController();
  let tid: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs > 0) {
    tid = setTimeout(() => controller.abort(), timeoutMs);
  }

  const doFetch = (hdrs: Record<string, string>) =>
    fetch(`${BASE}${path}`, { ...fetchOpts, headers: hdrs, signal: controller.signal });

  try {
    const res = await doFetch(headers);
    return resolveResponse<T>(res);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(408, "REQUEST_TIMEOUT", "Request timed out — please try again");
    }
    throw err;
  } finally {
    clearTimeout(tid);
  }
}
