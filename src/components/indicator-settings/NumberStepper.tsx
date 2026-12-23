import { Minus, Plus } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";

export interface NumberStepperProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (val: number) => void;
}

export function NumberStepper({
  value,
  min,
  max,
  step = 1,
  onChange,
}: NumberStepperProps) {
  const handleDec = () => {
    const rawNext = value - step;
    const next = step < 1 ? parseFloat(rawNext.toFixed(4)) : rawNext;
    onChange(min !== undefined ? Math.max(min, next) : next);
  };

  const handleInc = () => {
    const rawNext = value + step;
    const next = step < 1 ? parseFloat(rawNext.toFixed(4)) : rawNext;
    onChange(max !== undefined ? Math.min(max, next) : next);
  };

  return (
    <div className="flex items-center rounded-md bg-input border border-border overflow-hidden focus-within:border-primary shadow-sm">
      <IconButton
        type="button"
        onClick={handleDec}
        disabled={min !== undefined && value <= min}
        size="sm"
        variant="ghost"
        className="rounded-none px-2 py-1.5 h-auto w-auto [&_svg]:size-3"
        title="Decrease value"
      >
        <Minus className="w-3 h-3" />
      </IconButton>
      <Input
        type="number"
        value={isNaN(value) ? "" : value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const parsed = parseFloat(e.target.value);
          if (!isNaN(parsed)) {
            let clamped = parsed;
            if (min !== undefined) clamped = Math.max(min, clamped);
            if (max !== undefined) clamped = Math.min(max, clamped);
            onChange(clamped);
          }
        }}
        className="w-16 h-auto px-1 py-1 rounded-none border-0 bg-transparent text-foreground font-mono text-xs text-center focus-visible:ring-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      />
      <IconButton
        type="button"
        onClick={handleInc}
        disabled={max !== undefined && value >= max}
        size="sm"
        variant="ghost"
        className="rounded-none px-2 py-1.5 h-auto w-auto [&_svg]:size-3"
        title="Increase value"
      >
        <Plus className="w-3 h-3" />
      </IconButton>
    </div>
  );
}
