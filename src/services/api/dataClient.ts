import { API_BASE, request } from "./request.ts";

export interface DataCoverageIntervalDto {
  interval: string;
  months: string[];
  bar_count: number;
  gap_count?: number;
  first_ts: number | null;
  last_ts: number | null;
  has_partial?: boolean;
}

export interface DataCoverageDto {
  symbol: string;
  venue: string;
  venue_symbol: string;
  downloads: DataCoverageIntervalDto[];
}

export interface DownloadMonthStateDto {
  month: string;
  status: "pending" | "running" | "ready" | "partial" | "skipped" | "failed";
  bar_count: number;
  gap_count: number;
  error: string | null;
}

export interface DownloadJobDto {
  job_id: string;
  venue?: string;
  venue_symbol: string;
  interval: string;
  status: "running" | "succeeded" | "failed" | "cancelled";
  total: number;
  done: number;
  skipped: number;
  failed: number;
  error: string | null;
  sync_warning?: string | null;
  months: DownloadMonthStateDto[];
}

export interface StartDownloadPayload {
  symbol: string;
  interval: string;
  start_month: string;
  end_month: string;
  force?: boolean;
  venue?: string;
}

export interface DataInventoryItemDto {
  key: string;
  venue: string;
  venue_symbol: string;
  display_symbol: string;
  source_label: string;
  asset_class: string;
  calendar_profile: string;
  price_adjustment: string;
  first_ts: number | null;
  last_ts: number | null;
  total_bars: number;
  total_gaps: number;
  failed_months: number;
  has_partial: boolean;
  intervals: DataCoverageIntervalDto[];
}

export interface DataInventoryResponseDto {
  items: DataInventoryItemDto[];
  total: number;
}

export interface UploadColumnMapping {
  ts: string | null;
  date: string | null;
  time: string | null;
  open: string | null;
  high: string | null;
  low: string | null;
  close: string | null;
  volume: string | null;
  quote_volume: string | null;
  trade_count: string | null;
}

export interface UploadPreviewResponseDto {
  upload_id: string;
  filename: string;
  columns: string[];
  row_count: number;
  was_headerless: boolean;
  suggested_mapping: UploadColumnMapping;
  detected_ts_format: string;
  detected_interval: string;
  detected_timezone: string;
  sample_rows: Array<Record<string, string | null>>;
}

export interface UploadValidationRowDto {
  ts_utc: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface UploadValidateResponseDto {
  stats: {
    raw_rows: number;
    valid_rows: number;
    dropped_invalid: number;
    dropped_duplicates: number;
  };
  preview_rows: UploadValidationRowDto[];
}

export interface CommitUploadPayload {
  upload_id: string;
  symbol: string;
  interval: string;
  mapping: UploadColumnMapping;
  source_tz: string;
  asset_class: string;
  calendar_profile: string;
  price_adjustment: "raw" | "split_adjusted" | "dividend_adjusted";
  conflict_policy: "merge" | "overwrite" | "fail";
  quote_asset?: string;
}

export interface CommitUploadResponseDto {
  venue: string;
  venue_symbol: string;
  instrument_id: string;
  interval: string;
  months_written: number;
  bar_count: number;
  gap_count: number;
  stats: UploadValidateResponseDto["stats"];
}

export interface DeleteDatasetResponseDto {
  venue: string;
  venue_symbol: string;
  interval: string | null;
  removed_months: number;
  removed_files: number;
  instrument_deactivated: boolean;
}

export interface PreviewCandleDto {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface DataPreviewResponseDto {
  venue: string;
  venue_symbol: string;
  interval: string;
  total_bars: number;
  returned_bars: number;
  skipped_invalid?: number;
  has_more?: boolean;
  has_newer?: boolean;
  /** Epoch milliseconds for the earliest bar in the dataset. */
  first_ts: number | null;
  /** Epoch milliseconds for the latest bar in the dataset. */
  last_ts: number | null;
  candles: PreviewCandleDto[];
}

export const dataApi = {
  getCoverage: async (symbol: string, venue?: string): Promise<DataCoverageDto> => {
    const qs = new URLSearchParams({ symbol });
    if (venue) qs.set("venue", venue);
    const res = await request<Partial<DataCoverageDto> | null>(`/data/coverage?${qs.toString()}`);
    const dto = res ?? {};
    return {
      symbol: dto.symbol ?? symbol,
      venue: dto.venue ?? "",
      venue_symbol: dto.venue_symbol ?? symbol,
      downloads: (dto.downloads ?? []).map((d) => ({ ...d, months: d.months ?? [] })),
    };
  },

  getInventory: async (search = "", assetClass = ""): Promise<DataInventoryResponseDto> => {
    const qs = new URLSearchParams();
    if (search.trim()) qs.set("search", search.trim());
    if (assetClass.trim() && assetClass !== "all") qs.set("asset_class", assetClass.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const res = await request<Partial<DataInventoryResponseDto> | null>(`/data/inventory${suffix}`);
    return { items: res?.items ?? [], total: res?.total ?? 0 };
  },

  startDownload: (payload: StartDownloadPayload) =>
    request<{ job_id: string; status: string; total: number; venue?: string }>("/data/download", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getDownloadJob: (jobId: string) =>
    request<DownloadJobDto>(`/data/download/${encodeURIComponent(jobId)}`),

  cancelDownload: (jobId: string) =>
    request<DownloadJobDto>(`/data/download/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
    }),

  deleteDataset: (venue: string, venueSymbol: string, interval?: string) => {
    const qs = interval ? `?interval=${encodeURIComponent(interval)}` : "";
    return request<DeleteDatasetResponseDto>(
      `/data/${encodeURIComponent(venue)}/${encodeURIComponent(venueSymbol)}${qs}`,
      { method: "DELETE" },
    );
  },

  removeCustomInstrument: (venue: string, venueSymbol: string) =>
    request<{ removed_instrument_id: string }>(
      `/data/instruments/${encodeURIComponent(venue)}/${encodeURIComponent(venueSymbol)}`,
      { method: "DELETE" },
    ),

  previewDataset: (params: {
    venue: string;
    venueSymbol: string;
    interval: string;
    limit?: number;
    /** Strict upper bound in UTC epoch seconds (matches candles[].time). */
    beforeTs?: number;
    /** Strict lower bound in UTC epoch seconds (matches candles[].time). */
    afterTs?: number;
    signal?: AbortSignal;
  }) => {
    const qs = new URLSearchParams({
      venue: params.venue,
      venue_symbol: params.venueSymbol,
      interval: params.interval,
      limit: String(params.limit ?? 600),
    });
    if (params.beforeTs !== undefined) {
      qs.set("before_ts", String(params.beforeTs));
    }
    if (params.afterTs !== undefined) {
      qs.set("after_ts", String(params.afterTs));
    }
    return request<DataPreviewResponseDto>(`/data/preview?${qs.toString()}`, {
      signal: params.signal,
    });
  },

  previewUpload: async (file: File): Promise<UploadPreviewResponseDto> => {
    const token = localStorage.getItem("access_token");
    const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(
      `${API_BASE}/data/upload/preview?filename=${encodeURIComponent(file.name)}`,
      { method: "POST", headers, body: file },
    );
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const msg =
        typeof json?.detail === "string" ? json.detail : json?.error?.message || res.statusText;
      throw new Error(msg || "Failed to inspect upload file");
    }
    return json as UploadPreviewResponseDto;
  },

  validateUpload: (body: {
    upload_id: string;
    interval: string;
    mapping: UploadColumnMapping;
    source_tz: string;
  }) =>
    request<UploadValidateResponseDto>("/data/upload/validate", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  commitUpload: (body: CommitUploadPayload) =>
    request<CommitUploadResponseDto>("/data/upload", {
      method: "POST",
      body: JSON.stringify(body),
      timeoutMs: 120_000,
    }),
};
