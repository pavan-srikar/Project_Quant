import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { UploadColumnMapping } from "../../../services/api/dataClient.ts";

const INTERVALS = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;
const TIMEZONE_OPTIONS = [
  { value: "UTC", label: "UTC" },
  { value: "FIXED_UTC_MINUS_5", label: "Fixed UTC-5 (HistData, no DST)" },
  { value: "America/New_York", label: "America/New_York (US DST)" },
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST)" },
  { value: "Europe/London", label: "Europe/London (UK DST)" },
] as const;

export interface UploadFormState {
  symbol: string;
  interval: string;
  assetClass: string;
  calendarProfile: string;
  sourceTz: string;
  priceAdjustment: "raw" | "split_adjusted" | "dividend_adjusted";
  conflictPolicy: "merge" | "overwrite" | "fail";
  mapping: UploadColumnMapping;
}

interface UploadMappingFormProps {
  columns: string[];
  state: UploadFormState;
  disabled: boolean;
  onChange: (next: UploadFormState) => void;
}

const NONE = "__none__";

/** Column mapping, timezone, calendar, and split-adjustment controls for uploaded OHLCV files. */
export function UploadMappingForm({
  columns,
  state,
  disabled,
  onChange,
}: UploadMappingFormProps) {
  const setField = <K extends keyof UploadFormState>(k: K, v: UploadFormState[K]) =>
    onChange({ ...state, [k]: v });

  const hasSplitCols = Boolean(state.mapping.date || state.mapping.time);

  const setMap = (k: keyof UploadColumnMapping, v: string) => {
    const val = v === NONE ? null : v;
    const nextMap = { ...state.mapping, [k]: val };
    if (k === "ts" && val !== null) {
      nextMap.date = null;
      nextMap.time = null;
    } else if ((k === "date" || k === "time") && val !== null) {
      nextMap.ts = null;
    }
    onChange({ ...state, mapping: nextMap });
  };

  const colFields: Array<{ key: keyof UploadColumnMapping; label: string }> = [
    ...(hasSplitCols
      ? ([
          { key: "date", label: "Date" },
          { key: "time", label: "Time" },
        ] as const)
      : ([{ key: "ts", label: "Timestamp" }] as const)),
    { key: "open", label: "Open" },
    { key: "high", label: "High" },
    { key: "low", label: "Low" },
    { key: "close", label: "Close" },
    { key: "volume", label: "Volume" },
  ];

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="ul-symbol">Symbol</Label>
          <Input
            id="ul-symbol"
            data-testid="ul-symbol"
            value={state.symbol}
            disabled={disabled}
            onChange={(e) => setField("symbol", e.target.value.toUpperCase())}
            placeholder="AAPL or EURUSD"
            className="font-mono"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ul-interval">Timeframe</Label>
          <Select
            value={state.interval}
            disabled={disabled}
            onValueChange={(v) => setField("interval", v)}
          >
            <SelectTrigger id="ul-interval" className="w-full">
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
        </div>
        <div className="space-y-1">
          <Label htmlFor="ul-asset">Asset class</Label>
          <Select
            value={state.assetClass}
            disabled={disabled}
            onValueChange={(v) => setField("assetClass", v)}
          >
            <SelectTrigger id="ul-asset" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="equities">Equities / Stock</SelectItem>
              <SelectItem value="forex">Forex</SelectItem>
              <SelectItem value="crypto">Crypto</SelectItem>
              <SelectItem value="index">Index</SelectItem>
              <SelectItem value="custom">Custom</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="ul-tz">Source timezone</Label>
          <Select
            value={state.sourceTz}
            disabled={disabled}
            onValueChange={(v) => setField("sourceTz", v)}
          >
            <SelectTrigger id="ul-tz" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIMEZONE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ul-cal">Calendar</Label>
          <Select
            value={state.calendarProfile || "__auto__"}
            disabled={disabled}
            onValueChange={(v) => setField("calendarProfile", v === "__auto__" ? "" : v)}
          >
            <SelectTrigger id="ul-cal" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__auto__">Auto detect</SelectItem>
              <SelectItem value="crypto">24/7 UTC (Crypto)</SelectItem>
              <SelectItem value="nyse">NYSE (Mon–Fri ET)</SelectItem>
              <SelectItem value="nse">NSE (Mon–Fri IST)</SelectItem>
              <SelectItem value="forex">Forex (Sun–Fri 17:00 ET)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ul-adj">Price adjustment</Label>
          <Select
            value={state.priceAdjustment}
            disabled={disabled}
            onValueChange={(v) =>
              setField("priceAdjustment", v as UploadFormState["priceAdjustment"])
            }
          >
            <SelectTrigger id="ul-adj" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="raw">Raw (unadjusted)</SelectItem>
              <SelectItem value="split_adjusted">Split adjusted</SelectItem>
              <SelectItem value="dividend_adjusted">Split + Dividend adj.</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className={`grid grid-cols-3 gap-2 ${hasSplitCols ? "sm:grid-cols-7" : "sm:grid-cols-6"}`}>
        {colFields.map(({ key, label }) => (
          <div key={key} className="space-y-1">
            <Label htmlFor={`ul-map-${key}`}>{label}</Label>
            <Select
              value={state.mapping[key] ?? NONE}
              disabled={disabled}
              onValueChange={(v) => setMap(key, v)}
            >
              <SelectTrigger id={`ul-map-${key}`} className="w-full px-1.5 text-2xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>—</SelectItem>
                {columns.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 text-xs">
        <Label htmlFor="ul-conflict" className="shrink-0">
          On overlap:
        </Label>
        <Select
          value={state.conflictPolicy}
          disabled={disabled}
          onValueChange={(v) => setField("conflictPolicy", v as UploadFormState["conflictPolicy"])}
        >
          <SelectTrigger id="ul-conflict" className="h-7 w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="merge">Merge (keep existing)</SelectItem>
            <SelectItem value="overwrite">Overwrite uploaded months</SelectItem>
            <SelectItem value="fail">Fail if months exist</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
