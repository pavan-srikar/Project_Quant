/** Thin HTTP client for the PropSim API */
import { useFeedStatusStore } from "../stores/feedStatusStore.ts";
import { toast as globalToast } from "../toast.ts";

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

// Singleton promise prevents concurrent token refresh calls (e.g. multiple
// simultaneous 401s triggering parallel /auth/refresh requests).
let _refreshPromise: Promise<string | null> | null = null;

async function tryTokenRefresh(): Promise<string | null> {
  if (_refreshPromise) return _refreshPromise;
  _refreshPromise = (async () => {
    const rt = localStorage.getItem("refresh_token");
    if (!rt) return null;
    // Give the refresh its own 10 s deadline so a slow /auth/refresh
    // can't hold any caller past its own timeoutMs.
    const refreshController = new AbortController();
    const refreshTid = setTimeout(() => refreshController.abort(), 10_000);
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: rt }),
        signal: refreshController.signal,
      });
      clearTimeout(refreshTid);
      if (!res.ok) return null;
      const json = await res.json().catch(() => null);
      const data = json?.data ?? json;
      if (!data?.accessToken) return null;
      localStorage.setItem("access_token", data.accessToken);
      if (data.refreshToken) localStorage.setItem("refresh_token", data.refreshToken);
      return data.accessToken as string;
    } catch {
      return null;
    } finally {
      clearTimeout(refreshTid);
      _refreshPromise = null;
    }
  })();
  return _refreshPromise;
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
    if (code === "DEMO_READ_ONLY") {
      globalToast.warning("Demo Mode", "This action is disabled in the read-only demo");
    }
    const fieldErrors = (err.details?.validation?.fieldErrors ?? {}) as Record<string, string[]>;
    const firstFieldMessage = Object.values(fieldErrors).flat()[0];
    const message = firstFieldMessage || detailMsg || err.message || res.statusText;
    throw new ApiError(res.status, code, message, err.details);
  }
  return json?.data ?? json;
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

    if (res.status === 401) {
      // Only attempt a token refresh when we actually sent an Authorization header.
      // Without one (e.g. POST /auth/login with wrong credentials) a 401 simply
      // means "bad credentials" — we must NOT dispatch session:expired or show
      // "Session expired" to the user; the server error message should surface instead.
      if (token) {
        const newToken = await tryTokenRefresh();
        if (newToken) {
          const retryRes = await doFetch({ ...headers, Authorization: `Bearer ${newToken}` });
          return resolveResponse<T>(retryRes);
        }
        window.dispatchEvent(new CustomEvent("session:expired"));
        throw new ApiError(401, "UNAUTHORIZED", "Session expired");
      }
      // No auth token → fall through; resolveResponse will surface the server error message
    }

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
