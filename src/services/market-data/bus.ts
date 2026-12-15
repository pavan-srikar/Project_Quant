/**
 * Tiny in-process UI channel event bus consumed alongside live WebSocket
 * channels for UI sound cues and local pub/sub notifications.
 */
export type ChannelHandler = (event: unknown) => void;

const channels = new Map<string, Set<ChannelHandler>>();

export function subscribeChannel(channel: string, handler: ChannelHandler): () => void {
  let set = channels.get(channel);
  if (!set) {
    set = new Set();
    channels.set(channel, set);
  }
  set.add(handler);
  return () => {
    set?.delete(handler);
  };
}

export function publish(channel: string, event: unknown): void {
  const set = channels.get(channel);
  if (!set) return;
  for (const handler of Array.from(set)) {
    try {
      handler(event);
    } catch (err) {
      console.error(`[EventBus] Handler threw error in channel "${channel}":`, err);
    }
  }
}
