/** Coalesces concurrent reads and reuses responses within a short TTL outside unit tests. */
export function createShortTtlFetcher<T>(ttlMs: number, fetcher: () => Promise<T>) {
  let cached: { at: number; data: T } | null = null;
  let inflight: Promise<T> | null = null;

  return {
    get: (): Promise<T> => {
      if (import.meta.env.MODE !== "test" && cached && Date.now() - cached.at < ttlMs) {
        return Promise.resolve(cached.data);
      }
      if (inflight) return inflight;
      inflight = fetcher()
        .then((data) => {
          cached = { at: Date.now(), data };
          return data;
        })
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },
    invalidate: (): void => {
      cached = null;
    },
  };
}
