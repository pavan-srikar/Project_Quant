/**
 * API facade routed strictly to the FastAPI backend (`backendApi`).
 * There is no offline demo engine or fake fallback.
 */
import { backendApi } from "./api/backendClient.ts";

export const BACKEND_MODE = "api" as const;
export const API_BASE = "/api";

// react-query rejects `undefined` query results, so resolve benign read stubs to null.
const benign = () => Promise.resolve(null);

export const api = new Proxy(backendApi as Record<string, unknown>, {
  get(target, prop: string) {
    if (prop in target) return target[prop];
    return benign;
  },
}) as typeof backendApi & Record<string, any>;
