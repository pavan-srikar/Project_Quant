/**
 * API facade defaulting to the Phase 3+ FastAPI backend (`api`), with explicit
 * `VITE_BACKEND_MODE=demo` opt-in for legacy offline smoke until Phase 4 retires demo.
 */
import { backendApi } from "./api/backendClient.ts";
import { demoApi } from "./demo/api.ts";

export type BackendMode = "demo" | "api";

export const BACKEND_MODE: BackendMode =
  import.meta.env.VITE_BACKEND_MODE === "demo" ? "demo" : "api";

export const API_BASE = BACKEND_MODE === "api" ? "/api" : "";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// react-query rejects `undefined` query results, so resolve to null instead.
const benign = () => Promise.resolve(null);

const activeTarget: Record<string, unknown> = BACKEND_MODE === "api" ? backendApi : demoApi;

export const api = new Proxy(activeTarget, {
  get(target, prop: string) {
    if (prop in target) return target[prop];
    return benign;
  },
}) as typeof demoApi & Record<string, any>;
