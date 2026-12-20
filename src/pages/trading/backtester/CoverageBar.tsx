import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { dataApi } from "../../../services/api/dataClient.ts";
import { queryKeys } from "../../../services/queries/keys.ts";
import { missingLocalMonths } from "../../../lib/dataCoverage.ts";
import { cn } from "@/lib/utils.ts";

interface CoverageBarProps {
  symbol: string;
  interval: string;
  startDate: string;
  endDate: string;
}

/** "Local data only" status line: downloaded coverage vs the selected backtest window. */
export function CoverageBar({ symbol, interval, startDate, endDate }: CoverageBarProps) {
  const { data, isError, isLoading } = useQuery({
    queryKey: queryKeys.data.coverage(symbol),
    queryFn: () => dataApi.getCoverage(symbol),
    enabled: Boolean(symbol),
    staleTime: 30_000,
    retry: false,
  });

  if (isLoading) return null;
  if (isError || !data) {
    return (
      <div
        className="flex items-center gap-1.5 rounded border border-border bg-secondary/40 px-2.5 py-1.5 text-[11px] text-muted-foreground"
        data-testid="coverage-bar"
      >
        <TriangleAlert className="h-3.5 w-3.5 text-warning" />
        Local data only — backtests need downloaded crypto spot data. Pick a spot symbol or download data
        below.
      </div>
    );
  }

  const missing = missingLocalMonths(data.downloads, interval, startDate, endDate);
  const downloaded = data.downloads
    .map((d) => `${d.interval}: ${d.months.length} month${d.months.length === 1 ? "" : "s"}`)
    .join(" · ");

  if (missing.length > 0) {
    return (
      <div
        className={cn(
          "flex flex-wrap items-center gap-1.5 rounded border border-warning/40 bg-warning/10 px-2.5 py-1.5",
          "text-[11px] text-warning",
        )}
        data-testid="coverage-bar"
      >
        <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
        <span>
          Missing local data for <span className="font-semibold">{missing.join(", ")}</span> (
          {data.venue_symbol}) — open{" "}
          <span className="font-semibold">Download Data</span> first. Backtests never use live data.
        </span>
        {downloaded && <span className="text-muted-foreground">On disk — {downloaded}</span>}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1.5 rounded border border-success/40 bg-success/10 px-2.5 py-1.5",
        "text-[11px] text-success",
      )}
      data-testid="coverage-bar"
    >
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
      <span>
        Local data ready for {data.venue_symbol} {interval} ({startDate} → {endDate})
      </span>
      {downloaded && <span className="text-muted-foreground">On disk — {downloaded}</span>}
    </div>
  );
}
