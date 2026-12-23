import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { dataApi, type DownloadJobDto, type StartDownloadPayload } from "../../../services/api/dataClient.ts";
import { toast } from "../../../services/toast.ts";

/** Background download job state, polling, cancel, and completion toasts. */
export function useDownloadJob() {
  const qc = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<DownloadJobDto | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          void qc.invalidateQueries({ queryKey: ["data", "inventory"] });
          void qc.invalidateQueries({ queryKey: ["data", "coverage"] });
          if (next.sync_warning) {
            toast.warning("Sync Warning", next.sync_warning);
          } else if (next.status === "succeeded") {
            toast.success(
              "Download Complete",
              `${next.done} month(s) saved, ${next.skipped} skipped`,
            );
          } else if (next.status === "cancelled") {
            toast.warning("Download Cancelled", `${next.done} month(s) saved before cancel`);
          } else {
            toast.error("Download Failed", next.error ?? `${next.failed} month(s) failed`);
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

  const start = async (payload: StartDownloadPayload) => {
    setError(null);
    setSubmitting(true);
    setJob(null);
    try {
      const res = await dataApi.startDownload(payload);
      setJobId(res.job_id);
    } catch (err) {
      setSubmitting(false);
      setError(err instanceof Error ? err.message : "Failed to start download");
    }
  };

  const cancel = async () => {
    if (!jobId) return;
    try {
      await dataApi.cancelDownload(jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel download");
    }
  };

  return {
    job,
    jobId,
    running: submitting || jobId !== null,
    error,
    setError,
    start,
    cancel,
  };
}
