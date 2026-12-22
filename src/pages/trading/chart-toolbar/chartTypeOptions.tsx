import { CandlestickChart, Flame } from "lucide-react";
import type { ComponentType } from "react";
import type { ChartType } from "../../../hooks/useChartPreferences.ts";

export function FootprintIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 2v3m0 14v3" />
      <rect x="4" y="5" width="7" height="4" rx="0.5" fill="currentColor" fillOpacity="0.2" />
      <rect x="13" y="5" width="5" height="4" rx="0.5" fill="currentColor" fillOpacity="0.3" />
      <rect x="3" y="10" width="8" height="4" rx="0.5" fill="currentColor" fillOpacity="0.4" />
      <rect x="13" y="10" width="8" height="4" rx="0.5" fill="currentColor" fillOpacity="0.5" />
      <rect x="5" y="15" width="6" height="4" rx="0.5" fill="currentColor" fillOpacity="0.2" />
      <rect x="13" y="15" width="6" height="4" rx="0.5" fill="currentColor" fillOpacity="0.3" />
      <line x1="12" y1="5" x2="12" y2="19" />
    </svg>
  );
}

export interface ChartTypeOption {
  type: ChartType;
  label: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}

export const CHART_TYPE_OPTIONS: ChartTypeOption[] = [
  {
    type: "candles",
    label: "Candles",
    description: "Standard Japanese Candlesticks",
    icon: CandlestickChart,
  },
  {
    type: "footprint",
    label: "Footprint",
    description: "Bid × Ask volume clusters at price levels",
    icon: FootprintIcon,
  },
  {
    type: "heatmap",
    label: "Liquidation Heatmap",
    description: "Estimated leveraged liquidation pools",
    icon: Flame,
  },
];
