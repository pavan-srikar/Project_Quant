/**
 * WebSocket client facade defaulting to ApiWsClient (`/ws/market`), with explicit
 * `VITE_BACKEND_MODE=demo` opt-in for legacy offline smoke until Phase 4 retires demo.
 */
import { ApiWsClient } from "./api/apiWsClient.ts";
import { publish, subscribeChannel, type ChannelHandler } from "./demo/bus.ts";
import { startDemoFeed } from "./demo/feed.ts";

export type ConnectionState = "connected" | "connecting" | "reconnecting" | "disconnected";
export type WsHandler = ChannelHandler;

class DemoWsClient {
  private _state: ConnectionState = "disconnected";
  private stateListeners = new Set<(s: ConnectionState) => void>();

  get state(): ConnectionState {
    return this._state;
  }

  private setState(next: ConnectionState): void {
    this._state = next;
    for (const cb of Array.from(this.stateListeners)) {
      try {
        cb(next);
      } catch (err) {
        console.error("[DemoWsClient] State listener error:", err);
      }
    }
  }

  connect(_token?: string): void {
    this.setState("connecting");
    startDemoFeed();
    // Resolve to connected on the next tick so onStateChange subscribers
    // registered synchronously after connect() still receive the transition.
    setTimeout(() => this.setState("connected"), 0);
  }

  disconnect(): void {
    this.setState("disconnected");
  }

  reauthenticate(_token: string): void {
    // No auth in demo mode — nothing to refresh.
  }

  subscribe(channel: string, handler: WsHandler): () => void {
    return subscribeChannel(channel, handler);
  }

  subscribeAccounts(_accountIds: string[]): void {
    // All account events already flow through the "account" channel.
  }

  setSymbolInterest(_symbols: string[]): void {
    // The demo feed streams every symbol; nothing to gate.
  }

  onStateChange(cb: (s: ConnectionState) => void): () => void {
    this.stateListeners.add(cb);
    try {
      cb(this._state);
    } catch (err) {
      console.error("[DemoWsClient] Initial state listener error:", err);
    }
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  /** Allow the engine/feed to push events through the same client (parity helper). */
  emit(channel: string, event: unknown): void {
    publish(channel, event);
  }
}

export const wsClient: DemoWsClient | ApiWsClient =
  import.meta.env.VITE_BACKEND_MODE === "demo" ? new DemoWsClient() : new ApiWsClient();
