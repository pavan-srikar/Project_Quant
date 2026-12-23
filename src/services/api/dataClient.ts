import { request } from "./request.ts";

export interface DataCoverageIntervalDto {
  interval: string;
  months: string[];
  bar_count: number;
  first_ts: number | null;
  last_ts: number | null;
}

export interface DataCoverageDto {
  symbol: string;
  venue: string;
  venue_symbol: string;
  downloads: DataCoverageIntervalDto[];
}

export interface DownloadMonthStateDto {
  month: string;
  status: "pending" | "running" | "ready" | "skipped" | "failed";
  bar_count: number;
  gap_count: number;
  error: string | null;
}

export interface DownloadJobDto {
  job_id: string;
  venue_symbol: string;
  interval: string;
  status: "running" | "succeeded" | "failed";
  total: number;
  done: number;
  skipped: number;
  failed: number;
  error: string | null;
  months: DownloadMonthStateDto[];
}

export interface StartDownloadPayload {
  symbol: string;
  interval: string;
  start_month: string;
  end_month: string;
  force?: boolean;
}

export const dataApi = {
  getCoverage: async (symbol: string): Promise<DataCoverageDto> => {
    const res = await request<Partial<DataCoverageDto> | null>(
      `/data/coverage?symbol=${encodeURIComponent(symbol)}`,
    );
    const dto = res ?? {};
    return {
      symbol: dto.symbol ?? symbol,
      venue: dto.venue ?? "",
      venue_symbol: dto.venue_symbol ?? symbol,
      downloads: (dto.downloads ?? []).map((d) => ({
        ...d,
        months: d.months ?? [],
      })),
    };
  },
  startDownload: (payload: StartDownloadPayload) =>
    request<{ job_id: string; status: string; total: number }>("/data/download", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getDownloadJob: (jobId: string) =>
    request<DownloadJobDto>(`/data/download/${encodeURIComponent(jobId)}`),
};
