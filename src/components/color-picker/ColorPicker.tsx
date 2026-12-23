import React, { useState } from "react";
import { Check, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { COLOR_PALETTE } from "../indicator-settings/types";
import { parseColor, applyHexToColor } from "../../lib/colorUtils.ts";
import { RgbPickerPanel } from "./RgbPickerPanel";
import { useColorPickerContext } from "./ColorPickerContext";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { IconButton } from "@/components/ui/icon-button";

export interface ColorPickerProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  compact?: boolean;
  className?: string;
  align?: "left" | "right";
  side?: "top" | "bottom";
}

export function ColorPicker({
  value,
  onChange,
  label,
  compact = false,
  className,
  align = "left",
  side = "bottom",
}: ColorPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const sideContext = useColorPickerContext();

  const parsed = parseColor(value);

  const handleSelectHex = (hex: string) => {
    onChange(applyHexToColor(value || "#2962ff", hex));
  };

  const handleOpenPicker = () => {
    if (!sideContext) return;
    if (sideContext.activeTarget?.label === label && sideContext.activeTarget?.value === value) {
      sideContext.closePicker();
    } else {
      sideContext.openPicker({ label, value, onChange });
    }
  };

  const checkerboardStyle: React.CSSProperties = {
    backgroundImage: `repeating-conic-gradient(#363a45 0% 25%, #1e222d 0% 50%)`,
    backgroundSize: "8px 8px",
    backgroundPosition: "0 0",
  };

  const isCurrentActiveInContext =
    sideContext?.activeTarget?.label === label && sideContext?.activeTarget?.value === value;

  // Compact Mode (for table rows, toolbars, settings dialogs)
  if (compact) {
    const trigger = (
      <IconButton
        type="button"
        variant="ghost"
        size="sm"
        onClick={sideContext ? handleOpenPicker : undefined}
        className={cn(
          "rounded-sm border overflow-hidden relative hover:scale-105 transition-transform p-0",
          isCurrentActiveInContext || isOpen
            ? "border-primary ring-2 ring-primary/40"
            : "border-border",
        )}
        style={checkerboardStyle}
        title={label || "Select color"}
      >
        <div className="w-full h-full" style={{ backgroundColor: value || "#2962ff" }} />
      </IconButton>
    );

    const content = (
      <>
        {label && <div className="font-bold text-foreground text-xs mb-1">{label}</div>}
        {/* Quick palette at top */}
        <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-border/50">
          {COLOR_PALETTE.map((c) => {
            const isSelected = parsed.hex.toLowerCase() === c.toLowerCase();
            return (
              <IconButton
                key={c}
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleSelectHex(c)}
                className="h-5 w-5 p-0 rounded-full border border-border/40 flex items-center justify-center transition-transform hover:scale-110 shrink-0"
                style={{ backgroundColor: c }}
                title={c}
              >
                {isSelected && <Check className="w-3 h-3 text-foreground drop-shadow" />}
              </IconButton>
            );
          })}
        </div>
        <RgbPickerPanel
          value={value || "#2962ff"}
          onChange={onChange}
          label={label}
          onClose={() => setIsOpen(false)}
          className="!p-0 !border-0 !shadow-none !w-full !bg-transparent"
        />
      </>
    );

    return (
      <div className={cn("relative inline-block", className)}>
        {sideContext ? (
          trigger
        ) : (
          <Popover open={isOpen} onOpenChange={setIsOpen}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            <PopoverContent
              align={align === "left" ? "start" : "end"}
              side={side}
              sideOffset={8}
              className="w-64 select-none space-y-3"
            >
              {content}
            </PopoverContent>
          </Popover>
        )}
      </div>
    );
  }

  // Full Inline Mode (for indicator settings tabs)
  const plusButton = (
    <IconButton
      type="button"
      variant="ghost"
      size="sm"
      onClick={sideContext ? handleOpenPicker : undefined}
      className={cn(
        "rounded-full border border-dashed flex items-center justify-center transition-all hover:scale-110 shrink-0",
        isCurrentActiveInContext || isOpen
          ? "border-primary text-accent bg-accent-soft ring-2 ring-primary/30"
          : "border-muted-foreground hover:border-foreground bg-input hover:bg-muted text-foreground hover:text-foreground",
      )}
      title="Pick custom color / Opacity"
    >
      <Plus className="w-3.5 h-3.5" />
    </IconButton>
  );

  const colorBox = (
    <div
      className={cn(
        "w-8 h-8 rounded-lg overflow-hidden border relative cursor-pointer shrink-0 transition-all",
        isCurrentActiveInContext || isOpen
          ? "border-primary ring-2 ring-primary/40"
          : "border-border hover:border-muted-foreground",
      )}
      style={checkerboardStyle}
      onClick={sideContext ? handleOpenPicker : undefined}
      title="Click to open RGB & opacity picker"
    >
      <div className="w-full h-full" style={{ backgroundColor: value || "#2962ff" }} />
    </div>
  );

  const hexInput = (
    <Input
      type="text"
      value={value || ""}
      onChange={(e) => onChange(e.target.value)}
      className="w-36 font-mono"
      placeholder="#2962ff or rgba(...)"
    />
  );

  const inlineBody = (
    <>
      {label && <label className="text-foreground font-medium block text-xs">{label}</label>}

      {/* Row 1: Quick palette circles + '+' button */}
      <div className="flex flex-wrap items-center gap-2">
        {COLOR_PALETTE.map((c) => {
          const isSelected = parsed.hex.toLowerCase() === c.toLowerCase();
          return (
            <IconButton
              key={c}
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => handleSelectHex(c)}
              className="w-6 h-6 p-0 rounded-full border border-border/40 flex items-center justify-center transition-transform hover:scale-110 shrink-0"
              style={{ backgroundColor: c }}
              title={c}
            >
              {isSelected && <Check className="w-3.5 h-3.5 text-foreground drop-shadow" />}
            </IconButton>
          );
        })}

        {/* Plus button to open RGB & Opacity picker */}
        {sideContext ? plusButton : <PopoverTrigger asChild>{plusButton}</PopoverTrigger>}
      </div>

      {/* Row 2: Square color box + text input */}
      <div className="relative inline-flex items-center gap-2.5">
        {sideContext ? colorBox : <PopoverTrigger asChild>{colorBox}</PopoverTrigger>}
        {hexInput}
      </div>
    </>
  );

  return (
    <div className={cn("space-y-2 relative", className)}>
      {sideContext ? (
        inlineBody
      ) : (
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          {inlineBody}
          <PopoverContent
            align={align === "left" ? "start" : "end"}
            side={side}
            sideOffset={8}
            className="w-auto border-0 bg-transparent p-0 shadow-none"
          >
            <RgbPickerPanel
              value={value || "#2962ff"}
              onChange={onChange}
              label={label}
              onClose={() => setIsOpen(false)}
            />
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
