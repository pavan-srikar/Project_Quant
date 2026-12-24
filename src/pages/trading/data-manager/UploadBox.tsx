import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileUp, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  dataApi,
  type UploadPreviewResponseDto,
  type UploadValidateResponseDto,
} from "../../../services/api/dataClient.ts";
import { toast } from "../../../services/toast.ts";
import { UploadMappingForm, type UploadFormState } from "./UploadMappingForm.tsx";

function guessSymbolFromFilename(filename: string): string {
  const base = filename.replace(/\.(csv|tsv|txt|parquet|zip)$/i, "");
  const clean = base.replace(/^DAT_ASCII_/i, "").split(/[_\s-]/)[0] ?? "";
  return clean.toUpperCase().replace(/[^A-Z0-9._=-]/g, "").slice(0, 16);
}

/** Two-step local file uploader (CSV, TSV, Parquet, ZIP) with schema mapping and UTC preview. */
export function UploadBox() {
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [validating, setValidating] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [preview, setPreview] = useState<UploadPreviewResponseDto | null>(null);
  const [validation, setValidation] = useState<UploadValidateResponseDto | null>(null);
  const [form, setForm] = useState<UploadFormState | null>(null);

  const busy = uploading || validating || committing;

  const reset = () => {
    setPreview(null);
    setValidation(null);
    setForm(null);
    setError(null);
  };

  const handleFile = async (file: File) => {
    setError(null);
    setValidation(null);
    setUploading(true);
    try {
      const res = await dataApi.previewUpload(file);
      setPreview(res);
      setForm({
        symbol: guessSymbolFromFilename(res.filename),
        interval: res.detected_interval || "1d",
        assetClass: res.detected_timezone === "FIXED_UTC_MINUS_5" ? "forex" : "equities",
        calendarProfile: "",
        sourceTz: res.detected_timezone || "UTC",
        priceAdjustment: "raw",
        conflictPolicy: "merge",
        mapping: res.suggested_mapping,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse file");
    } finally {
      setUploading(false);
    }
  };

  const handleValidate = async () => {
    if (!preview || !form) return;
    setError(null);
    setValidating(true);
    try {
      const res = await dataApi.validateUpload({
        upload_id: preview.upload_id,
        interval: form.interval,
        mapping: form.mapping,
        source_tz: form.sourceTz,
      });
      setValidation(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview validation failed");
    } finally {
      setValidating(false);
    }
  };

  const handleCommit = async () => {
    if (!preview || !form) return;
    if (!form.symbol.trim()) {
      setError("Enter an instrument symbol before importing.");
      return;
    }
    setError(null);
    setCommitting(true);
    try {
      const res = await dataApi.commitUpload({
        upload_id: preview.upload_id,
        symbol: form.symbol.trim(),
        interval: form.interval,
        mapping: form.mapping,
        source_tz: form.sourceTz,
        asset_class: form.assetClass,
        calendar_profile: form.calendarProfile,
        price_adjustment: form.priceAdjustment,
        conflict_policy: form.conflictPolicy,
      });
      toast.success(
        "Import Complete",
        `${res.venue_symbol} ${res.interval}: ${res.bar_count.toLocaleString()} bars (${res.months_written} mo)`,
      );
      void qc.invalidateQueries({ queryKey: ["data", "inventory"] });
      void qc.invalidateQueries({ queryKey: ["symbols"] });
      reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setCommitting(false);
    }
  };

  return (
    <Card className="flex flex-col" data-testid="upload-box">
      <CardHeader className="p-4 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-1.5 text-sm">
            <FileUp className="h-4 w-4 text-primary" />
            Upload Data File
          </CardTitle>
          <Badge variant="outline">CSV · TSV · Parquet · ZIP</Badge>
        </div>
        <CardDescription className="text-xs">
          Import forex, stocks, or custom archives with timezone normalization and UTC preview.
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-3 p-4 pt-1.5">
        {!preview || !form ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files[0];
              if (f) void handleFile(f);
            }}
            className={`flex flex-1 flex-col items-center justify-center gap-2 rounded-md border border-dashed p-6 text-center transition-colors ${
              dragging ? "border-primary bg-accent-soft" : "border-border bg-secondary/30"
            }`}
          >
            <Upload className="h-6 w-6 text-muted-foreground" />
            <div className="text-xs text-foreground">
              Drag & drop a <span className="font-mono">.csv</span>,{" "}
              <span className="font-mono">.tsv</span>,{" "}
              <span className="font-mono">.parquet</span>, or{" "}
              <span className="font-mono">.zip</span> file here
            </div>
            <div className="text-2xs text-muted-foreground">
              Supports HistData, Dukascopy, MT4/MT5 split Date+Time, and custom exports
            </div>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.tsv,.txt,.parquet,.zip"
              className="hidden"
              data-testid="upload-file-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={uploading}
              onClick={() => inputRef.current?.click()}
            >
              Choose File
            </Button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-secondary/50 px-2 py-1 text-xs">
              <span className="font-mono text-foreground">{preview.filename}</span>
              <span className="text-muted-foreground">
                {preview.row_count.toLocaleString()} rows · {preview.detected_ts_format}
              </span>
            </div>

            <UploadMappingForm
              columns={preview.columns}
              state={form}
              disabled={busy}
              onChange={(next) => {
                setForm(next);
                setValidation(null);
              }}
            />

            {validation && (
              <div className="space-y-1.5 rounded-sm border border-border bg-secondary/30 p-2">
                <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                  <span>{validation.stats.valid_rows.toLocaleString()} valid</span>
                  <span>· {validation.stats.dropped_invalid} invalid dropped</span>
                  <span>· {validation.stats.dropped_duplicates} duplicates</span>
                </div>
                <div className="overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>UTC Timestamp</TableHead>
                        <TableHead className="text-right">O</TableHead>
                        <TableHead className="text-right">H</TableHead>
                        <TableHead className="text-right">L</TableHead>
                        <TableHead className="text-right">C</TableHead>
                        <TableHead className="text-right">Vol</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {validation.preview_rows.map((r) => (
                        <TableRow key={r.ts_utc}>
                          <TableCell className="font-mono text-2xs">{r.ts_utc}</TableCell>
                          <TableCell className="text-right font-mono text-2xs">{r.open}</TableCell>
                          <TableCell className="text-right font-mono text-2xs">{r.high}</TableCell>
                          <TableCell className="text-right font-mono text-2xs">{r.low}</TableCell>
                          <TableCell className="text-right font-mono text-2xs">{r.close}</TableCell>
                          <TableCell className="text-right font-mono text-2xs">{r.volume}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={reset}>
                Clear
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={validating}
                disabled={busy}
                onClick={() => void handleValidate()}
                data-testid="upload-preview-button"
              >
                Preview UTC
              </Button>
              <Button
                type="button"
                size="sm"
                loading={committing}
                disabled={busy}
                onClick={() => void handleCommit()}
                data-testid="upload-commit-button"
              >
                Import to DB
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-sm border border-sell/40 bg-sell/10 px-2 py-1.5 text-xs text-sell">
            {error}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
