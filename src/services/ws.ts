/**
 * Live WebSocket client connecting to FastAPI `/ws/market`.
 */
import { ApiWsClient } from "./api/apiWsClient.ts";

export type ChannelHandler = (event: unknown) => void;
export type ConnectionState = "connected" | "connecting" | "reconnecting" | "disconnected";
export type WsHandler = ChannelHandler;

export const wsClient = new ApiWsClient();
