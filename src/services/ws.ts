/**
 * Live WebSocket client connecting to FastAPI `/ws/market`.
 */
import { ApiWsClient } from "./api/apiWsClient.ts";
import type { ChannelHandler } from "./market-data/bus.ts";

export type ConnectionState = "connected" | "connecting" | "reconnecting" | "disconnected";
export type WsHandler = ChannelHandler;

export const wsClient = new ApiWsClient();
