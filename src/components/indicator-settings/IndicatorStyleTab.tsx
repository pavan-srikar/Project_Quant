import React from "react";
import { cn } from "@/lib/utils";
import type { IndicatorType } from "../../lib/indicators.ts";
import type { IndicatorSettings } from "../../hooks/useIndicatorSettings.ts";
import { Button } from "@/components/ui/button";
import { ColorPicker } from "../color-picker/ColorPicker";
import { PineScriptStyleSection } from "./PineScriptStyleSection";

export interface IndicatorStyleTabProps {
  type: IndicatorType;
  draft: IndicatorSettings;
  setDraft: React.Dispatch<React.SetStateAction<IndicatorSettings>>;
}

export function IndicatorStyleTab({ type, draft, setDraft }: IndicatorStyleTabProps) {
  // 1. Volume Indicator: Bullish & Bearish Colors with Opacity
  if (type === "VOL") {
    return (
      <div className="space-y-4">
        <ColorPicker
          label="Bullish / Up Volume Color"
          value={draft.histUpColor || draft.color || "rgba(209, 212, 220, 0.4)"}
          onChange={(val) => setDraft((d) => ({ ...d, histUpColor: val, color: val }))}
        />
        <div className="pt-3 border-t border-border/60">
          <ColorPicker
            label="Bearish / Down Volume Color"
            value={draft.histDownColor || "rgba(93, 96, 107, 0.4)"}
            onChange={(val) => setDraft((d) => ({ ...d, histDownColor: val }))}
          />
        </div>
      </div>
    );
  }

  // 2. EMA Indicator: Colors for up to 5 slots with Opacity
  if (type === "EMA" && draft.emaSlots && draft.emaSlots.length > 0) {
    const slots = draft.emaSlots;
    return (
      <div className="space-y-4">
        <div>
          <label className="text-foreground font-medium block mb-2 text-xs">EMA Colors & Opacity</label>
          <div className="space-y-2 bg-background p-2.5 rounded-lg border border-border">
            {slots.map((slot, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between py-1 border-b border-border/50 last:border-0"
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-3 h-3 rounded-full"
                    style={{ backgroundColor: slot.color, opacity: slot.enabled ? 1 : 0.4 }}
                  />
                  <span className={`text-xs font-medium ${slot.enabled ? "text-foreground" : "text-muted-foreground"}`}>
                    EMA {idx + 1} ({slot.period})
                  </span>
                  {!slot.enabled && (
                    <span className="text-2xs text-muted-foreground italic">(Disabled)</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <ColorPicker
                    compact
                    value={slot.color}
                    label={`EMA ${idx + 1} Color`}
                    onChange={(val) => {
                      const next = [...slots];
                      next[idx] = { ...slot, color: val };
                      setDraft((d) => ({
                        ...d,
                        emaSlots: next,
                        color: idx === 0 ? val : d.color,
                      }));
                    }}
                  />
                  <span className="font-mono text-xs text-muted-foreground w-24 truncate">{slot.color}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Line Thickness */}
        <div className="pt-2 border-t border-border/60">
          <label className="text-foreground font-medium block mb-2 text-xs">Line Thickness</label>
          <div className="flex items-center gap-2">
            {[1, 1.5, 2, 3].map((w) => (
              <Button
                key={w}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDraft((d) => ({ ...d, lineWidth: w }))}
                className={cn(
                  "px-3 font-mono font-medium",
                  (draft.lineWidth ?? 1.5) === w
                    ? "bg-accent-soft text-accent border-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {w}px
              </Button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // 3. Custom Pine Script Indicators (TradingView Style Tab)
  if (type.startsWith("pine_")) {
    return <PineScriptStyleSection type={type} draft={draft} setDraft={setDraft} />;
  }

  // 4. General Built-in Indicators (RSI, MACD, STOCH, BOLL, SMA, etc.)
  return (
    <div className="space-y-4">
      {/* Primary Line Color with Opacity */}
      <ColorPicker
        label={type === "MACD" ? "MACD Line Color" : type === "STOCH" ? "%K Line Color" : "Main Line Color"}
        value={draft.color || "#2962ff"}
        onChange={(val) => setDraft((d) => ({ ...d, color: val }))}
      />

      {/* MACD / STOCH Signal Line Color */}
      {(type === "MACD" || type === "STOCH") && (
        <div className="pt-3 border-t border-border/60">
          <ColorPicker
            label={type === "MACD" ? "Signal Line Color" : "%D Line Color"}
            value={draft.signalColor || "#ff6d00"}
            onChange={(val) => setDraft((d) => ({ ...d, signalColor: val }))}
          />
        </div>
      )}

      {/* Bollinger Bands Upper / Lower Lines */}
      {type === "BOLL" && (
        <>
          <div className="pt-3 border-t border-border/60">
            <ColorPicker
              label="Upper Band Color"
              value={draft.upperColor || "rgba(41, 98, 255, 0.5)"}
              onChange={(val) => setDraft((d) => ({ ...d, upperColor: val }))}
            />
          </div>
          <div className="pt-3 border-t border-border/60">
            <ColorPicker
              label="Lower Band Color"
              value={draft.lowerColor || "rgba(41, 98, 255, 0.5)"}
              onChange={(val) => setDraft((d) => ({ ...d, lowerColor: val }))}
            />
          </div>
        </>
      )}

      {/* Line Thickness */}
      <div className="pt-2 border-t border-border/60">
        <label className="text-foreground font-medium block mb-2 text-xs">Line Thickness</label>
        <div className="flex items-center gap-2">
          {[1, 1.5, 2, 3].map((w) => (
            <Button
              key={w}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDraft((d) => ({ ...d, lineWidth: w }))}
              className={cn(
                "px-3 font-mono font-medium",
                (draft.lineWidth ?? 1.5) === w
                  ? "bg-accent-soft text-accent border-primary"
                  : "bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {w}px
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
