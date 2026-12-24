import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Database, Eye, FlaskConical, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { dataApi, type DataInventoryItemDto } from "../../../services/api/dataClient.ts";
import { queryKeys } from "../../../services/queries/keys.ts";
import { toast } from "../../../services/toast.ts";
import { DataPreviewDialog } from "./DataPreviewDialog.tsx";

const FILTER_PILLS = [
  { id: "all", label: "All" },
  { id: "crypto", label: "Crypto" },
  { id: "equities", label: "Stocks" },
  { id: "forex", label: "Forex" },
  { id: "custom", label: "Custom" },
] as const;

const CALENDAR_LABELS: Record<string, string> = {
  crypto: "24/7 UTC",
  nyse: "NYSE ET",
  nse: "NSE IST",
  forex: "FX 17:00 ET",
};

function fmtDate(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  return new Date(ms).toISOString().slice(0, 10);
}

interface DataInventoryTableProps {
  onOpenInBacktester: (symbol: string) => void;
}

/** Searchable local dataset inventory keyed strictly by (venue, venue_symbol). */
export function DataInventoryTable({ onOpenInBacktester }: DataInventoryTableProps) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [assetFilter, setAssetFilter] = useState("all");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [armedDeleteKey, setArmedDeleteKey] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<DataInventoryItemDto | null>(null);

  const inventory = useQuery({
    queryKey: queryKeys.data.inventory(search, assetFilter),
    queryFn: () => dataApi.getInventory(search, assetFilter),
    staleTime: 15_000,
  });

  const handleDelete = async (item: DataInventoryItemDto) => {
    if (armedDeleteKey !== item.key) {
      setArmedDeleteKey(item.key);
      return;
    }
    setArmedDeleteKey(null);
    setDeletingKey(item.key);
    try {
      const res = await dataApi.deleteDataset(item.venue, item.venue_symbol);
      toast.success(
        "Dataset Deleted",
        `${item.source_label} · ${item.display_symbol}: removed ${res.removed_months} month(s)`,
      );
      void qc.invalidateQueries({ queryKey: ["data", "inventory"] });
      void qc.invalidateQueries({ queryKey: ["data", "coverage"] });
      void qc.invalidateQueries({ queryKey: ["symbols"] });
    } catch (err) {
      toast.error("Delete Failed", err instanceof Error ? err.message : "Could not delete dataset");
    } finally {
      setDeletingKey(null);
    }
  };

  const items = inventory.data?.items ?? [];

  return (
    <Card data-testid="data-inventory-card">
      <CardHeader className="p-4 pb-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-1.5 text-sm">
            <Database className="h-4 w-4 text-primary" />
            Downloaded Data Library
            <Badge variant="secondary" className="ml-1 font-mono">
              {items.length}
            </Badge>
          </CardTitle>

          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_PILLS.map((pill) => (
              <Button
                key={pill.id}
                type="button"
                size="sm"
                variant={assetFilter === pill.id ? "default" : "outline"}
                onClick={() => setAssetFilter(pill.id)}
                className="h-7 px-2.5 text-xs"
              >
                {pill.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="relative mt-2 max-w-md">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-testid="inventory-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search instrument, source, asset class, or timeframe…"
            className="pl-7"
          />
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {inventory.isLoading ? (
          <EmptyState message="Loading local data inventory…" className="py-8" />
        ) : inventory.isError ? (
          <EmptyState message="Failed to load inventory from backend." className="py-8" />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Database className="h-5 w-5" />}
            message="No downloaded datasets match your filter yet."
            className="py-8"
          />
        ) : (
          <div className="overflow-auto">
            <Table data-testid="inventory-table" className="min-w-[920px] table-fixed">
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead className="w-[18%] pl-4">Instrument</TableHead>
                  <TableHead className="w-[11%]">Source</TableHead>
                  <TableHead className="w-[9%]">Calendar</TableHead>
                  <TableHead className="w-[15%]">Date Range</TableHead>
                  <TableHead className="w-[10%]">Timeframes</TableHead>
                  <TableHead className="w-[9%] text-right">Bars</TableHead>
                  <TableHead className="w-[6%] text-right">Gaps</TableHead>
                  <TableHead className="w-[22%] pr-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const isExpanded = expandedKey === item.key;
                  return (
                    <TableRow
                      key={item.key}
                      data-testid={`inventory-row-${item.key}`}
                      className="cursor-pointer"
                      onClick={() => setExpandedKey(isExpanded ? null : item.key)}
                    >
                      <TableCell className="pl-4 align-top">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium text-foreground">
                            {item.display_symbol}
                          </span>
                          <Badge variant="outline" className="uppercase">
                            {item.asset_class}
                          </Badge>
                          {(item.failed_months > 0 || item.has_partial) && (
                            <span
                              title={
                                item.failed_months > 0
                                  ? `${item.failed_months} failed month(s) in recent job`
                                  : "Contains mutable current-month partition"
                              }
                            >
                              <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                            </span>
                          )}
                        </div>
                        {isExpanded && (
                          <div className="mt-1 space-y-0.5 break-words text-2xs text-muted-foreground">
                            <div>
                              ID: <span className="font-mono">{item.key}</span> · Adj:{" "}
                              <span className="font-mono">{item.price_adjustment}</span>
                            </div>
                            {item.intervals.map((tf) => (
                              <div key={tf.interval} className="font-mono">
                                {tf.interval}: {tf.months.length} mo ({tf.months[0]} →{" "}
                                {tf.months[tf.months.length - 1]})
                              </div>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="align-top text-xs text-muted-foreground">
                        {item.source_label}
                      </TableCell>
                      <TableCell className="align-top text-xs text-muted-foreground">
                        {CALENDAR_LABELS[item.calendar_profile] ?? item.calendar_profile}
                      </TableCell>
                      <TableCell className="align-top font-mono text-xs text-muted-foreground">
                        {fmtDate(item.first_ts)} → {fmtDate(item.last_ts)}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-wrap gap-1">
                          {item.intervals.map((tf) => (
                            <Badge
                              key={tf.interval}
                              variant={tf.has_partial ? "warning" : "secondary"}
                              className="font-mono"
                            >
                              {tf.interval}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="align-top text-right font-mono text-xs">
                        {item.total_bars.toLocaleString()}
                      </TableCell>
                      <TableCell className="align-top text-right font-mono text-xs text-muted-foreground">
                        {item.total_gaps.toLocaleString()}
                      </TableCell>
                      <TableCell className="pr-4 text-right align-top" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center justify-end gap-1">
                          <Button type="button" size="sm" variant="ghost" title="Open in Backtester" onClick={() => onOpenInBacktester(item.display_symbol)} className="h-7 gap-1 px-2 text-xs">
                            <FlaskConical className="h-3.5 w-3.5" />Test
                          </Button>
                          <Button type="button" size="sm" variant="ghost" title={`Preview ${item.source_label} ${item.display_symbol}`} onClick={() => setPreviewItem(item)} data-testid={`preview-dataset-${item.key}`} className="h-7 gap-1 px-2 text-xs">
                            <Eye className="h-3.5 w-3.5" />Preview
                          </Button>
                          <div className="flex w-14 justify-end">
                            <Button
                              type="button"
                              size={armedDeleteKey === item.key ? "sm" : "icon"}
                              variant={armedDeleteKey === item.key ? "destructive" : "ghost"}
                              aria-label={
                                armedDeleteKey === item.key
                                  ? `Confirm delete ${item.source_label} ${item.display_symbol}`
                                  : `Delete ${item.source_label} ${item.display_symbol} data`
                              }
                              title={
                                armedDeleteKey === item.key
                                  ? `Click again to delete ${item.source_label} ${item.display_symbol}`
                                  : `Delete ${item.source_label} ${item.display_symbol} data`
                              }
                              loading={deletingKey === item.key}
                              disabled={deletingKey === item.key}
                              onBlur={() => {
                                if (armedDeleteKey === item.key) setArmedDeleteKey(null);
                              }}
                              onClick={() => void handleDelete(item)}
                              data-testid={`delete-dataset-${item.key}`}
                              className={
                                armedDeleteKey === item.key
                                  ? "h-7 w-14 px-0 text-2xs"
                                  : "text-muted-foreground hover:text-destructive"
                              }
                            >
                              {armedDeleteKey === item.key ? (
                                "Delete"
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
      <DataPreviewDialog item={previewItem} onClose={() => setPreviewItem(null)} />
    </Card>
  );
}
