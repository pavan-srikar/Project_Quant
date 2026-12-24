import { Download, Search, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { defaultDownloadRange } from "../../../lib/dataCoverage.ts";
import { multiAssetApi } from "../../../services/api/multiAssetClient.ts";
import { useSymbols } from "../../../services/queries.ts";
import { DownloadProgress } from "../backtester/DownloadProgress.tsx";
import {
  DOWNLOAD_SOURCE_META,
  inferInitialDownloadSource,
  type DownloadSourceId,
  type SymbolSearchOption,
} from "./downloadSources.ts";
import { useDownloadJob } from "./useDownloadJob.ts";

interface DownloadBoxProps {
  defaultSymbol: string;
}

/** Searchable multi-source download card (Binance, Yahoo, Alpaca, Dukascopy). */
export function DownloadBox({ defaultSymbol }: DownloadBoxProps) {
  const { data: symbols = [] } = useSymbols();
  const initialRange = useMemo(() => defaultDownloadRange(), []);
  const dl = useDownloadJob();
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [query, setQuery] = useState(defaultSymbol || "BTCUSD");
  const [source, setSource] = useState<DownloadSourceId>(() =>
    inferInitialDownloadSource(defaultSymbol || "BTCUSD"),
  );
  const [remoteHits, setRemoteHits] = useState<SymbolSearchOption[]>([]);
  const [showResults, setShowResults] = useState(false);

  useEffect(
    () => () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    },
    [],
  );

  const [interval, setIntervalVal] = useState("1m");
  const [startDate, setStartDate] = useState(`${initialRange.start}-01`);
  const [endDate, setEndDate] = useState(`${initialRange.end}-28`);
  const [force, setForce] = useState(false);

  const meta = DOWNLOAD_SOURCE_META[source];

  useEffect(() => {
    if (!meta.intervals.includes(interval)) {
      setIntervalVal(meta.intervals[0] ?? "1d");
    }
  }, [meta.intervals, interval]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!showResults || trimmed.length < 2) {
      setRemoteHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await multiAssetApi.searchMultiAsset(trimmed);
        if (cancelled) return;
        setRemoteHits(
          res.results.slice(0, 8).map((r) => ({
            key: `yahoo:${r.symbol}`,
            symbol: r.symbol,
            label: `${r.symbol} — ${r.displayName}`,
            venue: "yahoo" as const,
          })),
        );
      } catch {
        if (!cancelled) setRemoteHits([]);
      }
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, showResults]);

  const localHits = useMemo<SymbolSearchOption[]>(() => {
    const q = query.trim().toLowerCase();
    const pool = symbols.filter((s) => s.venue === "binance_spot" || s.market === "spot");
    const filtered = q
      ? pool.filter(
          (s) =>
            s.name.toLowerCase().includes(q) || (s.displayName ?? "").toLowerCase().includes(q),
        )
      : pool;
    return filtered.slice(0, 8).map((s) => ({
      key: `binance_spot:${s.name}`,
      symbol: s.name,
      label: `${s.name} — ${s.displayName}`,
      venue: "binance_spot" as const,
    }));
  }, [symbols, query]);

  const allHits = useMemo(() => {
    const seen = new Set<string>();
    return [...localHits, ...remoteHits].filter((item) => {
      if (seen.has(item.key)) return false;
      seen.add(item.key);
      return true;
    });
  }, [localHits, remoteHits]);

  const handleStart = () => {
    dl.setError(null);
    const targetSymbol = query.trim().toUpperCase();
    if (!targetSymbol) {
      dl.setError("Search and pick a symbol first.");
      return;
    }
    const startMonth = startDate.slice(0, 7);
    const endMonth = endDate.slice(0, 7);
    if (!startMonth || !endMonth || startMonth > endMonth) {
      dl.setError("Start date must be before or equal to end date.");
      return;
    }
    void dl.start({
      symbol: targetSymbol,
      venue: source,
      interval,
      start_month: startMonth,
      end_month: endMonth,
      force,
    });
  };

  return (
    <Card className="flex flex-col" data-testid="download-box">
      <CardHeader className="p-4 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-1.5 text-sm">
            <Download className="h-4 w-4 text-primary" />
            Download Historical Data
          </CardTitle>
          <Badge variant="secondary">{meta.label}</Badge>
        </div>
        <CardDescription className="text-xs">{meta.hint}</CardDescription>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-3 p-4 pt-1.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="relative space-y-1 sm:col-span-2">
            <Label htmlFor="dm-symbol-search">Symbol</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="dm-symbol-search"
                data-testid="dm-symbol-search"
                value={query}
                disabled={dl.running}
                onFocus={() => setShowResults(true)}
                onBlur={() => {
                  if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                  blurTimerRef.current = setTimeout(() => setShowResults(false), 180);
                }}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShowResults(true);
                }}
                placeholder="BTCUSD, AAPL, RELIANCE.NS, EURUSD…"
                className="pl-7 font-mono"
              />
            </div>
            {showResults && allHits.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-auto rounded-md border border-border bg-card p-1 shadow-panel">
                {allHits.map((hit) => (
                  <button
                    key={hit.key}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setSource(hit.venue);
                      setQuery(hit.symbol);
                      setShowResults(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-foreground hover:bg-surface-hover"
                  >
                    <span className="truncate font-mono">{hit.label}</span>
                    <Badge variant="outline" className="shrink-0">
                      {hit.venue === "yahoo" ? "Yahoo" : "Binance"}
                    </Badge>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="dm-source">Source</Label>
            <Select
              value={source}
              disabled={dl.running}
              onValueChange={(v) => setSource(v as DownloadSourceId)}
            >
              <SelectTrigger id="dm-source" data-testid="dm-source" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="binance_spot">Binance Vision</SelectItem>
                <SelectItem value="yahoo">Yahoo Finance</SelectItem>
                <SelectItem value="alpaca_stocks">Alpaca Stocks</SelectItem>
                <SelectItem value="dukascopy">Dukascopy FX</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="dm-interval">Timeframe</Label>
            <Select value={interval} disabled={dl.running} onValueChange={setIntervalVal}>
              <SelectTrigger id="dm-interval" data-testid="dm-interval" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {meta.intervals.map((tf) => (
                  <SelectItem key={tf} value={tf}>
                    {tf}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="dm-start-date">Start (month)</Label>
            <Input
              id="dm-start-date"
              type="date"
              value={startDate}
              disabled={dl.running}
              onChange={(e) => setStartDate(e.target.value)}
              data-testid="dm-start-date"
              className="font-mono"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="dm-end-date">End (month)</Label>
            <Input
              id="dm-end-date"
              type="date"
              value={endDate}
              disabled={dl.running}
              onChange={(e) => setEndDate(e.target.value)}
              data-testid="dm-end-date"
              className="font-mono"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={force}
            disabled={dl.running}
            onChange={(e) => setForce(e.target.checked)}
          />
          Re-download partitions that already exist
        </label>

        {dl.job && <DownloadProgress job={dl.job} />}

        {dl.error && (
          <div className="rounded-sm border border-sell/40 bg-sell/10 px-2 py-1.5 text-xs text-sell">
            {dl.error}
          </div>
        )}
        <div className="mt-auto flex items-center justify-end gap-2 pt-1">
          {dl.jobId && (
            <Button type="button" size="sm" variant="outline" onClick={() => void dl.cancel()} className="gap-1">
              <XCircle className="h-3.5 w-3.5" />Cancel
            </Button>
          )}
          <Button type="button" size="sm" loading={dl.running} disabled={dl.running} onClick={handleStart} data-testid="dm-download-button" className="gap-1">
            <Download className="h-3.5 w-3.5" />
            Download {query.trim().toUpperCase()}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
