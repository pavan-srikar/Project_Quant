import { badgeVariants } from "@/components/ui/badge";
import { cn } from "@/lib/utils.ts";
import type { DownloadJobDto } from "../../../services/api/dataClient.ts";

type BadgeVariant = "default" | "secondary" | "success" | "sell" | "warning";

const STATUS_VARIANT: Record<string, BadgeVariant> = {
  pending: "secondary",
  running: "default",
  ready: "success",
  partial: "warning",
  skipped: "secondary",
  failed: "sell",
};

interface DownloadProgressProps {
  job: DownloadJobDto;
}

/** Per-month progress chips for an in-flight/finished Binance Vision download job. */
export function DownloadProgress({ job }: DownloadProgressProps) {
  const finished = job.done + job.skipped + job.failed;
  return (
    <div className="space-y-1.5 rounded-sm border border-border bg-secondary/40 p-2">
      <div className="text-xs text-foreground">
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
            className={cn(badgeVariants({ variant: STATUS_VARIANT[m.status] ?? "secondary" }), "font-mono")}
          >
            {m.month} {m.status}
          </span>
        ))}
      </div>
    </div>
  );
}
