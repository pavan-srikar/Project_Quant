import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { defaultDownloadRange } from "../../../lib/dataCoverage.ts";
import { dataApi, type DownloadJobDto } from "../../../services/api/dataClient.ts";
import { useSymbols } from "../../../services/queries.ts";
import { queryKeys } from "../../../services/queries/keys.ts";
import { toast } from "../../../services/toast.ts";
import { DownloadProgress } from "./DownloadProgress.tsx";

const INTERVALS = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;

interface DownloadDataDialogProps {
  open: boolean;
  onClose: () => void;
  defaultSymbol: string;
}

/** Modal to download Binance Vision spot klines into the local Parquet lake. */
export function DownloadDataDialog({ open, onClose, defaultSymbol }: DownloadDataDialogProps) {
  const { data: symbols = [] } = useSymbols();
  const crypto = useMemo(() => {
    const spot = symbols.filter((s) => s.venue === "binance_spot" || s.market === "spot");
    return spot.length > 0 ? spot : symbols;
  }, [symbols]);

  const initialRange = useMemo(() => defaultDownloadRange(), []);
  const [symbol, setSymbol] = useState("");
  const [interval, setIntervalVal] = useState("1m");
  const [startMonth, setStartMonth] = useState(initialRange.start);
  const [endMonth, setEndMonth] = useState(initialRange.end);
  const [force, setForce] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<DownloadJobDto | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    if (!open) return;
    setError(null);
    setJob(null);
    setJobId(null);
    setSubmitting(false);
    setForce(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setSymbol((prev) => {
      if (prev && crypto.some((s) => s.name === prev)) return prev;
      if (crypto.some((s) => s.name === defaultSymbol)) return defaultSymbol;
      return crypto[0]?.name ?? "";
    });
  }, [open, crypto, defaultSymbol]);

  const coverage = useQuery({
    queryKey: queryKeys.data.coverage(symbol),
    queryFn: () => dataApi.getCoverage(symbol),
    enabled: open && Boolean(symbol),
    staleTime: 30_000,
    retry: false,
  });

  useEffect(() => {
    if (!jobId) return;
    let stopped = false;
    const timer: { current?: ReturnType<typeof setInterval> } = {};
    const tick = async () => {
      try {
        const next = await dataApi.getDownloadJob(jobId);
        if (stopped) return;
        setJob(next);
        if (next.status !== "running") {
          if (timer.current) clearInterval(timer.current);
          setJobId(null);
          setSubmitting(false);
          void qc.invalidateQueries({ queryKey: ["data", "coverage"] });
          if (next.status === "succeeded") {
            toast.success(
              "Download Complete",
              `${next.done} month(s) downloaded, ${next.skipped} skipped`,
            );
          } else {
            toast.error("Download Finished With Errors", next.error ?? `${next.failed} month(s) failed`);
          }
        }
      } catch (err) {
        if (stopped) return;
        if (timer.current) clearInterval(timer.current);
        setJobId(null);
        setSubmitting(false);
        setError(err instanceof Error ? err.message : "Download status check failed");
      }
    };
    void tick();
    timer.current = setInterval(() => void tick(), 700);
    return () => {
      stopped = true;
      if (timer.current) clearInterval(timer.current);
    };
  }, [jobId, qc]);

  if (!open) return null;

  const running = submitting || jobId !== null;
  const onDisk = (coverage.data?.downloads ?? []).map(
    (d) => `${d.interval}: ${d.months.join(", ")}`,
  );

  const handleStart = async () => {
    setError(null);
    if (!symbol) {
      setError("Pick a crypto symbol");
      return;
    }
    if (!startMonth || !endMonth || startMonth > endMonth) {
      setError("Pick a valid month range (start must be before or equal to end)");
      return;
    }
    setSubmitting(true);
    setJob(null);
    try {
      const res = await dataApi.startDownload({
        symbol,
        interval,
        start_month: startMonth,
        end_month: endMonth,
        force,
      });
      setJobId(res.job_id);
    } catch (err) {
      setSubmitting(false);
      setError(err instanceof Error ? err.message : "Failed to start download");
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        hideClose
        aria-label="Download crypto data"
        data-testid="download-data-dialog"
        className="max-w-md text-xs"
      >
        <div className="flex items-center justify-between">
          <DialogHeader className="space-y-0">
            <DialogTitle className="flex items-center gap-1.5">
              <Download className="h-4 w-4 text-primary" />
              Download crypto data
            </DialogTitle>
          </DialogHeader>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Close download dialog"
            className="h-7 w-7"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <DialogDescription className="text-[11px]">
          Binance Vision monthly klines → local Parquet lake. Backtests only read downloaded data.
        </DialogDescription>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="block text-[10px] uppercase text-muted-foreground">Symbol</span>
            <Select
              value={symbol === "" ? "__none__" : symbol}
              disabled={running}
              onValueChange={(v) => setSymbol(v === "__none__" ? "" : v)}
            >
              <SelectTrigger
                data-testid="download-symbol"
                className="h-7 w-full rounded border border-border bg-secondary px-2 text-foreground text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {crypto.length === 0 && <SelectItem value="__none__">Loading…</SelectItem>}
                {crypto.map((s) => (
                  <SelectItem key={s.id} value={s.name}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>

          <label className="space-y-1">
            <span className="block text-[10px] uppercase text-muted-foreground">Timeframe</span>
            <Select value={interval} disabled={running} onValueChange={setIntervalVal}>
              <SelectTrigger
                data-testid="download-interval"
                className="h-7 w-full rounded border border-border bg-secondary px-2 text-foreground text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTERVALS.map((tf) => (
                  <SelectItem key={tf} value={tf}>
                    {tf}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>

          <label className="space-y-1">
            <span className="block text-[10px] uppercase text-muted-foreground">Start month</span>
            <input
              type="month"
              value={startMonth}
              disabled={running}
              onChange={(e) => setStartMonth(e.target.value)}
              data-testid="download-start-month"
              className="h-7 w-full rounded border border-border bg-secondary px-2 font-mono text-foreground text-xs"
            />
          </label>

          <label className="space-y-1">
            <span className="block text-[10px] uppercase text-muted-foreground">End month</span>
            <input
              type="month"
              value={endMonth}
              disabled={running}
              onChange={(e) => setEndMonth(e.target.value)}
              data-testid="download-end-month"
              className="h-7 w-full rounded border border-border bg-secondary px-2 font-mono text-foreground text-xs"
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <input
            type="checkbox"
            checked={force}
            disabled={running}
            onChange={(e) => setForce(e.target.checked)}
          />
          Re-download months that already exist
        </label>

        {onDisk.length > 0 && (
          <div className="text-[11px] text-muted-foreground" data-testid="download-on-disk">
            On disk: {onDisk.join(" · ")}
          </div>
        )}

        {job && <DownloadProgress job={job} />}

        {error && (
          <div className="rounded border border-sell/40 bg-sell/10 px-2 py-1.5 text-[11px] text-sell">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-1.5">
          <Button type="button" size="sm" variant="ghost" onClick={onClose} className="h-7 text-xs">
            Close
          </Button>
          <Button
            type="button"
            size="sm"
            variant="default"
            loading={running}
            disabled={running || !symbol}
            onClick={() => void handleStart()}
            className="h-7 gap-1 text-xs"
            data-testid="download-start-button"
          >
            <Download className="h-3.5 w-3.5" />
            Download
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
