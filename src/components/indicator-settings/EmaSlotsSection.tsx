import React from "react";
import type { IndicatorSettings, EmaSlotConfig } from "../../hooks/useIndicatorSettings.ts";
import { ColorPicker } from "../color-picker/ColorPicker";
import { Input } from "@/components/ui/input";

export interface EmaSlotsSectionProps {
  draft: IndicatorSettings;
  setDraft: React.Dispatch<React.SetStateAction<IndicatorSettings>>;
}

const DEFAULT_SLOTS: EmaSlotConfig[] = [
  { enabled: true, period: 20, color: "#e377c2" },
  { enabled: false, period: 50, color: "#2962ff" },
  { enabled: false, period: 100, color: "#ff9800" },
  { enabled: false, period: 200, color: "#00bcd4" },
  { enabled: false, period: 9, color: "#9c27b0" },
];

export function EmaSlotsSection({ draft, setDraft }: EmaSlotsSectionProps) {
  const slots = draft.emaSlots && draft.emaSlots.length === 5 ? draft.emaSlots : DEFAULT_SLOTS;

  const updateSlot = (idx: number, patch: Partial<EmaSlotConfig>) => {
    const next = [...slots];
    next[idx] = { ...slots[idx]!, ...patch };
    setDraft((d) => ({
      ...d,
      emaSlots: next,
      period: idx === 0 && patch.period !== undefined ? patch.period : d.period,
      color: idx === 0 && patch.color !== undefined ? patch.color : d.color,
    }));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground px-1">
        <span>Exponential Moving Averages</span>
        <span className="text-2xs text-muted-foreground">Up to 5 EMAs</span>
      </div>
      <div className="space-y-2 bg-background p-2.5 rounded-lg border border-border">
        {slots.map((slot, idx) => (
          <div
            key={idx}
            className="flex items-center gap-2 justify-between py-1 border-b border-border/50 last:border-0"
          >
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={slot.enabled}
                onChange={(e) => updateSlot(idx, { enabled: e.target.checked })}
                className="rounded-sm bg-input border-border text-primary focus:ring-0 focus:ring-offset-0 w-3.5 h-3.5 cursor-pointer"
              />
              <span
                className={`text-xs font-medium ${slot.enabled ? "text-foreground" : "text-muted-foreground"}`}
              >
                EMA {idx + 1}
              </span>
            </label>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Length</span>
                <Input
                  type="number"
                  min={1}
                  max={500}
                  value={slot.period}
                  disabled={!slot.enabled}
                  onChange={(e) =>
                    updateSlot(idx, { period: Math.max(1, parseInt(e.target.value, 10) || 1) })
                  }
                  className="w-16 font-mono disabled:opacity-40"
                />
              </div>
              <div className="flex items-center">
                <ColorPicker
                  compact
                  value={slot.color}
                  label={`EMA ${idx + 1} Color`}
                  onChange={(val) => updateSlot(idx, { color: val })}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
