import { afterEach, describe, expect, it, vi } from "vitest";
import { request } from "../services/api/request";

function mockResponse(payload: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => payload,
  };
}

describe("api request response unwrapping", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps paginated envelopes intact (data + total/page/pageSize/totalPages)", async () => {
    const payload = {
      data: [{ id: "t1", symbolName: "BTCUSD" }],
      total: 1,
      page: 1,
      pageSize: 50,
      totalPages: 1,
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockResponse(payload)));

    const res = await request<typeof payload>("/paper/closed-positions?page=1");
    expect(res).toEqual(payload);
    expect(res.data).toHaveLength(1);
    expect(res.totalPages).toBe(1);
  });

  it("still unwraps a plain legacy data envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(mockResponse({ data: { saved: true } })),
    );

    const res = await request<{ saved: boolean }>("/persistence/drawings/BTCUSD");
    expect(res).toEqual({ saved: true });
  });

  it("returns bare arrays and plain objects untouched", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockResponse([{ id: "pos-1" }]))
      .mockResolvedValueOnce(mockResponse({ candles: [], metadata: {} }));
    vi.stubGlobal("fetch", fetchMock);

    const list = await request<{ id: string }[]>("/paper/positions");
    expect(list).toEqual([{ id: "pos-1" }]);

    const candles = await request<{ candles: unknown[]; metadata: Record<string, never> }>(
      "/market/candles",
    );
    expect(candles).toEqual({ candles: [], metadata: {} });
  });
});
