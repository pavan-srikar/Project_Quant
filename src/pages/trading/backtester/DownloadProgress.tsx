import { cn } from "@/lib/utils.ts";
import type { DownloadJobDto } from "../../../services/api/dataClient.ts";

const STATUS_CLASS: Record<string, string> = {
  pending: "text-muted-foreground border-border",
  running: "text-primary border-primary/40",
  ready: "text-success border-success/40",
  skipped: "text-muted-foreground border-border",
  failed: "text-sell border-sell/40",
};

interface DownloadProgressProps {
  job: DownloadJobDto;
}

/** Per-month progress chips for an in-flight/finished Binance Vision download job. */
export function DownloadProgress({ job }: DownloadProgressProps) {
  const finished = job.done + job.skipped + job.failed;
  return (
    <div className="space-y-1.5 rounded border border-border bg-secondary/40 p-2">
      <div className="text-[11px] text-foreground">
        {job.status === "running"
          ? `Downloading ${job.venue_symbol} ${job.interval}…`
          : `${job.venue_symbol} ${job.interval}: ${job.status}`}{" "}
        <span className="font-mono text-muted-foreground">
          ({finished}/{job.total})
        </span>
      </div>
      <div className="flex flex-wrap gap-1">
        {job.months.map((m) => (
          <span
            key={m.month}
            title={m.error ?? `${m.bar_count} bars`}
            className={cn(
              "rounded border px-1.5 py-0.5 font-mono text-[10px]",
              STATUS_CLASS[m.status] ?? "text-muted-foreground border-border",
            )}
          >
            {m.month} {m.status}
          </span>
        ))}
      </div>
    </div>
  );
}
