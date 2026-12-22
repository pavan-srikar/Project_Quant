import { useState, useEffect, useRef, useCallback } from "react";
import { X } from "lucide-react";

import { INDICATOR_REGISTRY, type IndicatorType } from "../../lib/indicators.ts";
import {
  type IndicatorSettings,
  DEFAULT_INDICATOR_SETTINGS,
} from "../../hooks/useIndicatorSettings.ts";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { IndicatorSettingsModalProps } from "./types";
import { IndicatorInputsTab } from "./IndicatorInputsTab";
import { IndicatorStyleTab } from "./IndicatorStyleTab";
import { IndicatorVisibilityTab } from "./IndicatorVisibilityTab";
import { ColorPickerOverlay } from "./ColorPickerOverlay";
import {
  getCustomPineIndicators,
  openPineScriptEditor,
  parsePineScript,
  updateCustomPineIndicatorInputs,
} from "../../lib/pinescript";
import {
  ColorPickerProvider,
  useColorPickerContext,
} from "../color-picker/ColorPickerContext";

function IndicatorSettingsModalInner({
  isOpen,
  onClose,
  type,
  settings,
  onSave,
  onReset,
  onPreview,
}: IndicatorSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<"inputs" | "style" | "visibility">("inputs");
  const modalRef = useRef<HTMLDivElement>(null);
  const colorContext = useColorPickerContext();
  const activeTarget = colorContext?.activeTarget;
  const closePickerRef = useRef<() => void>(() => {});
  closePickerRef.current = colorContext?.closePicker ?? (() => {});

  const initialSettingsRef = useRef<IndicatorSettings>(settings);
  const prevOpenRef = useRef(false);
  const prevTypeRef = useRef<IndicatorType | null>(null);

  // Local draft state
  const [draft, setDraft] = useState<IndicatorSettings>(
    settings ?? { color: "#2962ff", visible: true },
  );
  const draftRef = useRef<IndicatorSettings>(draft);
  draftRef.current = draft;

  // Initialize draft ONLY on modal open or type switch
  useEffect(() => {
    if (isOpen && (!prevOpenRef.current || prevTypeRef.current !== type)) {
      prevOpenRef.current = true;
      prevTypeRef.current = type;
      initialSettingsRef.current = settings;

      const custom = type?.startsWith("pine_")
        ? getCustomPineIndicators().find((c) => c.id === type)
        : null;

      const mergedInputs = {
        ...(custom?.inputs || {}),
        ...(settings?.pineInputs || {}),
      };

      const nextDraft: IndicatorSettings = {
        ...(settings ?? { color: "#2962ff", visible: true }),
        pineInputs: mergedInputs,
      };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      setActiveTab("inputs");
      closePickerRef.current();
    } else if (!isOpen && prevOpenRef.current) {
      prevOpenRef.current = false;
      prevTypeRef.current = null;
    }
  }, [isOpen, type, settings]);

  // Real-time immediate auto-apply on ANY draft update (side effects outside setState updater)
  const handleDraftUpdate = useCallback(
    (action: React.SetStateAction<IndicatorSettings>) => {
      const next = typeof action === "function" ? action(draftRef.current) : action;
      draftRef.current = next;
      setDraft(next);
      if (type) {
        if (type.startsWith("pine_") && next.pineInputs) {
          updateCustomPineIndicatorInputs(type, next.pineInputs);
        }
        onPreview?.(type, next);
      }
    },
    [type, onPreview],
  );

  if (!isOpen || !type) return null;

  const registry = INDICATOR_REGISTRY.find((r) => r.type === type);
  const customIndicator = type.startsWith("pine_")
    ? getCustomPineIndicators().find((c) => c.id === type)
    : null;
  const title = registry
    ? `${registry.label} (${type})`
    : customIndicator
      ? customIndicator.name
      : type;

  const handleApply = () => {
    if (type.startsWith("pine_") && draft.pineInputs) {
      updateCustomPineIndicatorInputs(type, draft.pineInputs);
    }
    onSave(type, draft);
    closePickerRef.current();
    onClose();
  };

  const handleCancel = () => {
    if (type && initialSettingsRef.current) {
      if (type.startsWith("pine_") && initialSettingsRef.current.pineInputs) {
        updateCustomPineIndicatorInputs(type, initialSettingsRef.current.pineInputs);
      }
      onPreview?.(type, initialSettingsRef.current);
    }
    closePickerRef.current();
    onClose();
  };

  const handleReset = () => {
    if (type.startsWith("pine_")) {
      const custom = getCustomPineIndicators().find((c) => c.id === type);
      if (custom) {
        const parsed = parsePineScript(custom.code);
        const pineInputs: Record<string, any> = {};
        for (const inp of parsed.inputs) pineInputs[inp.id] = inp.defval;
        const resetPine: IndicatorSettings = {
          ...draft,
          color: custom.color || "#2962ff",
          pineInputs,
          showPolylines: true,
          showBoxes: true,
          showLines: true,
          plotVisibility: {},
          plotColors: {},
          plotLineWidths: {},
          plotStyles: {},
          precision: "Default",
          labelsOnPriceScale: false,
          valuesInStatusLine: false,
          inputsInStatusLine: false,
        };
        handleDraftUpdate(resetPine);
        return;
      }
    }
    const defaultVal = DEFAULT_INDICATOR_SETTINGS[type];
    if (defaultVal) {
      handleDraftUpdate({ ...defaultVal });
      onReset(type);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          if (activeTarget) closePickerRef.current();
          else handleApply();
        }
      }}
    >
      <DialogContent
        ref={modalRef}
        hideClose
        className="w-full max-w-md max-h-[90vh] flex flex-col overflow-visible p-0 gap-0 rounded-2xl sm:rounded-2xl shadow-2xl"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl sm:rounded-2xl">
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-secondary/40">
            <DialogTitle
              className="text-sm font-bold text-foreground truncate max-w-[280px]"
              title={title}
            >
              {title}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Indicator settings for {title}
            </DialogDescription>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  handleApply();
                  openPineScriptEditor(type);
                }}
                className="px-2 py-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/15 transition-colors font-mono text-xs font-bold"
                title="Edit Pine Script ({/})"
              >
                {"{/}"}
              </button>

              <button
                onClick={handleApply}
                className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Tab Navigation (TradingView Layout with our Project Quant Blue Accent) */}
          <div className="flex items-center gap-6 px-5 border-b border-border bg-secondary/40">
            {(["inputs", "style", "visibility"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={cn(
                  "py-2.5 text-xs tracking-wide transition-all border-b-2 -mb-[1px] capitalize",
                  activeTab === tab
                    ? "border-primary text-primary font-bold"
                    : "border-transparent text-muted-foreground hover:text-foreground font-medium",
                )}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Content Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
            {activeTab === "inputs" && (
              <IndicatorInputsTab type={type} draft={draft} setDraft={handleDraftUpdate} />
            )}

            {activeTab === "style" && (
              <IndicatorStyleTab type={type} draft={draft} setDraft={handleDraftUpdate} />
            )}

            {activeTab === "visibility" && (
              <IndicatorVisibilityTab draft={draft} setDraft={handleDraftUpdate} />
            )}
          </div>

          {/* Footer (TradingView Layout with our Project Quant UI Color Scheme) */}
          <div className="flex items-center justify-between px-5 py-3 border-t border-border bg-secondary/40">
            <button
              type="button"
              onClick={handleReset}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors border border-border"
            >
              Defaults ▾
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCancel}
                className="px-4 py-1.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary border border-border transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApply}
                className="px-5 py-1.5 rounded-lg text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 shadow-md shadow-primary/20 transition-all"
              >
                Ok
              </button>
            </div>
          </div>
        </div>

        {/* Color Picker Popout Overlay */}
        <ColorPickerOverlay modalRef={modalRef} />
      </DialogContent>
    </Dialog>
  );
}

export function IndicatorSettingsModal(props: IndicatorSettingsModalProps) {
  return (
    <ColorPickerProvider>
      <IndicatorSettingsModalInner {...props} />
    </ColorPickerProvider>
  );
}
