import type { ChannelHandler } from "../market-data/bus.ts";
import type { ConnectionState } from "../ws.ts";

export class ApiWsClient {
  private _state: ConnectionState = "disconnected";
  private stateListeners = new Set<(s: ConnectionState) => void>();
  private channelListeners = new Map<string, Set<ChannelHandler>>();
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private manualDisconnect = false;

  get state(): ConnectionState {
    return this._state;
  }

  private setState(next: ConnectionState): void {
    this._state = next;
    for (const cb of Array.from(this.stateListeners)) {
      try {
        cb(next);
      } catch (err) {
        console.error("[ApiWsClient] State listener error:", err);
      }
    }
  }

  connect(_token?: string): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) return;
    this.manualDisconnect = false;
    this.setState("connecting");

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/ws/market`;
    const ws = new WebSocket(url);
    this.socket = ws;

    ws.onopen = () => {
      this.setState("connected");
    };
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as { channel?: string };
        const channel = msg.channel ?? "market-data";
        const handlers = this.channelListeners.get(channel);
        if (!handlers) return;
        for (const handler of Array.from(handlers)) {
          handler(msg);
        }
      } catch {
        // Ignore malformed frames
      }
    };
    ws.onclose = () => {
      this.socket = null;
      if (this.manualDisconnect) {
        this.setState("disconnected");
        return;
      }
      this.setState("reconnecting");
      this.reconnectTimer = setTimeout(() => this.connect(), 2000);
    };
    ws.onerror = () => {
      ws.close();
    };
  }

  disconnect(): void {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
    this.setState("disconnected");
  }

  reauthenticate(_token: string): void {}

  subscribe(channel: string, handler: ChannelHandler): () => void {
    let set = this.channelListeners.get(channel);
    if (!set) {
      set = new Set();
      this.channelListeners.set(channel, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  subscribeAccounts(_accountIds: string[]): void {}
  setSymbolInterest(_symbols: string[]): void {}

  onStateChange(cb: (s: ConnectionState) => void): () => void {
    this.stateListeners.add(cb);
    cb(this._state);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  emit(channel: string, event: unknown): void {
    const handlers = this.channelListeners.get(channel);
    if (!handlers) return;
    for (const handler of Array.from(handlers)) {
      handler(event);
    }
  }
}
