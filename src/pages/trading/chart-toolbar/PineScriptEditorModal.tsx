import { useState, useEffect, useRef, type ChangeEvent, type DragEvent } from "react";
import { Code2, FileUp, X, AlertCircle, CheckCircle2 } from "lucide-react";
import {
  parsePineScript,
  saveCustomPineIndicator,
  updateCustomPineIndicator,
  getCustomPineIndicators,
  getIndicatorPineScript,
} from "../../../lib/pinescript";
import type { IndicatorType } from "../../../lib/indicators/types";
import { useIndicatorSettings } from "../../../hooks/useIndicatorSettings";
import {
  PineCodeEditor,
  PineEditorConsole,
  PineEditorFooter,
  executePineEditorTest,
  type EditorConsoleEntry,
} from "./PineEditorSubparts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export interface PineScriptEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  indicatorType?: IndicatorType | null;
  onIndicatorSaved?: (type: IndicatorType, isOverlay: boolean) => void;
}

export function PineScriptEditorModal({
  isOpen,
  onClose,
  indicatorType,
  onIndicatorSaved,
}: PineScriptEditorModalProps) {
  const { settings } = useIndicatorSettings();
  const [code, setCode] = useState<string>("");
  const [name, setName] = useState<string>("");
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [consoleLogs, setConsoleLogs] = useState<EditorConsoleEntry[]>([]);

  const pushLog = (kind: EditorConsoleEntry["kind"], text: string) => {
    const ts = new Date().toISOString().slice(11, 19);
    setConsoleLogs((prev) => [...prev.slice(-19), { kind, text, ts }]);
  };

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (!isOpen) return;
    setConsoleLogs([]);
    if (indicatorType) {
      if (indicatorType.startsWith("pine_")) {
        const custom = getCustomPineIndicators().find((c) => c.id === indicatorType);
        if (custom) {
          setCode(custom.code);
          setName(custom.name);
          setError(null);
          return;
        }
      }
      setCode(getIndicatorPineScript(indicatorType, settingsRef.current[indicatorType]));
      setName(indicatorType);
      setError(null);
    } else {
      setCode("");
      setName("");
      setError(null);
    }
  }, [isOpen, indicatorType]);

  if (!isOpen) return null;

  const handleFileUpload = (file: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      if (content) {
        setCode(content);
        const parsed = parsePineScript(content);
        if (parsed.title) setName(parsed.title);
        setError(parsed.errors.length > 0 ? (parsed.errors[0] ?? null) : null);
        pushLog("info", `Loaded ${file.name}`);
      }
    };
    reader.readAsText(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileUpload(file);
  };

  const handleDrag = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") setDragActive(true);
    else if (e.type === "dragleave") setDragActive(false);
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileUpload(file);
  };

  const parsedPreview = parsePineScript(code);

  const handleTestRun = async () => {
    if (!code.trim() || isTesting) return;
    setIsTesting(true);
    setError(null);
    try {
      const res = await executePineEditorTest(code);
      if (res.error) setError(res.error);
      for (const entry of res.entries) pushLog(entry.kind, entry.text);
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = () => {
    if (
      parsedPreview.errors.length > 0 &&
      parsedPreview.plots.length === 0 &&
      parsedPreview.hlines.length === 0 &&
      !parsedPreview.hasBoxesOrLines &&
      !parsedPreview.hasForecastPolyline
    ) {
      setError(parsedPreview.errors[0] ?? "Script contains errors");
      return;
    }

    const indicatorName = name.trim() || parsedPreview.title || "Custom Indicator";

    if (indicatorType && indicatorType.startsWith("pine_")) {
      const updated = updateCustomPineIndicator(indicatorType, code, indicatorName);
      if (updated) onIndicatorSaved?.(updated.id as IndicatorType, updated.overlay);
    } else {
      const item = saveCustomPineIndicator(code, indicatorName);
      onIndicatorSaved?.(item.id as IndicatorType, item.overlay);
    }

    onClose();
  };

  const isEditing = Boolean(indicatorType);
  const hasOutputs =
    parsedPreview.plots.length > 0 ||
    parsedPreview.hlines.length > 0 ||
    parsedPreview.hasBoxesOrLines ||
    parsedPreview.hasForecastPolyline;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        hideClose
        onDragEnter={handleDrag}
        className="max-w-3xl max-h-[92vh] p-0 gap-0 overflow-hidden sm:rounded-2xl flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-secondary/40">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-primary/20 text-primary">
              <Code2 className="h-5 w-5" />
            </div>
            <div>
              <DialogTitle className="text-sm font-semibold text-foreground">
                {isEditing ? `Edit Pine Script: ${name || indicatorType}` : "Import / Create Pine Script"}
              </DialogTitle>
              <DialogDescription className="text-[11px] text-muted-foreground">
                TradingView Pine Script v1–v5 (auto-upgraded) • Web Worker validated
              </DialogDescription>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 flex-1 overflow-y-auto space-y-3.5 text-xs">
          {!isEditing && (
            <div
              onDragEnter={handleDrag}
              onDragLeave={handleDrag}
              onDragOver={handleDrag}
              onDrop={handleDrop}
              className={`border-2 border-dashed rounded-xl p-2.5 text-center transition-colors cursor-pointer ${
                dragActive ? "border-primary bg-primary/10" : "border-border hover:border-muted-foreground/40 bg-background/50"
              }`}
              onClick={() => document.getElementById("pine-file-input")?.click()}
            >
              <input id="pine-file-input" type="file" accept=".pine,.txt,.pinescript" className="hidden" onChange={handleFileChange} />
              <div className="flex items-center justify-center gap-2 text-foreground/80">
                <FileUp className="h-4 w-4 text-primary" />
                <span className="font-medium">Upload .pine or .txt script</span>
                <span className="text-muted-foreground">or drag &amp; drop</span>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-foreground/80 mb-1">Indicator Name</label>
            <input
              type="text"
              placeholder={parsedPreview.title || "Custom Indicator Name"}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:border-primary text-xs font-medium"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[11px] font-semibold text-foreground/80">Pine Script Source Code</label>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-muted-foreground">Target Pane:</span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${parsedPreview.overlay ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}>
                  {parsedPreview.overlay ? "Main Chart (Overlay)" : "Sub-Chart (Oscillator)"}
                </span>
              </div>
            </div>
            <PineCodeEditor
              code={code}
              onChange={(next) => {
                setCode(next);
                setError(null);
              }}
              onTestRun={handleTestRun}
              onSaveApply={handleSave}
            />
          </div>

          {error ? (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-destructive/15 border border-destructive/30 text-destructive text-[11px]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : (
            hasOutputs && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-success/15 border border-success/30 text-success text-[11px]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  {parsedPreview.plots.length > 0
                    ? `Valid script: ${parsedPreview.plots.length} plot(s) detected (${parsedPreview.plots.map((p) => p.title).join(", ")})`
                    : `Valid script: Drawing indicator detected (${parsedPreview.inputs.length} input(s))`}
                </span>
              </div>
            )
          )}

          <PineEditorConsole entries={consoleLogs} />
        </div>

        <PineEditorFooter
          inputCount={parsedPreview.inputs.length}
          isTesting={isTesting}
          hasCode={Boolean(code.trim())}
          hasOutputs={hasOutputs}
          isEditing={isEditing}
          onTestRun={handleTestRun}
          onClose={onClose}
          onSave={handleSave}
        />
      </DialogContent>
    </Dialog>
  );
}
