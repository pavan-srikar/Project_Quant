import { useRef, useState, type KeyboardEvent } from "react";
import { BookOpen, FlaskConical, Play } from "lucide-react";
import {
  generateSampleCandles,
  migratePineSourceDetailed,
  runPineTSDetailed,
} from "../../../lib/pinescript";
import { cn } from "../../../lib/utils.ts";
import { Button } from "@/components/ui/button";

export interface EditorConsoleEntry {
  kind: "info" | "ok" | "warn" | "error";
  text: string;
  ts: string;
}

export async function executePineEditorTest(code: string): Promise<{
  error: string | null;
  entries: Array<{ kind: EditorConsoleEntry["kind"]; text: string }>;
}> {
  const entries: Array<{ kind: EditorConsoleEntry["kind"]; text: string }> = [];
  const migration = migratePineSourceDetailed(code);
  for (const w of migration.warnings) entries.push({ kind: "warn", text: `Migrator: ${w}` });
  const res = await runPineTSDetailed(generateSampleCandles(150), code);
  if (res.error && !res.result) {
    entries.push({ kind: "error", text: res.error });
    return { error: res.error, entries };
  }
  if (res.result) {
    const r = res.result;
    const summary = [
      `${r.plots.length} plot(s)`,
      r.boxes?.length ? `${r.boxes.length} box(es)` : null,
      r.lines?.length ? `${r.lines.length} line(s)` : null,
      r.labels?.length ? `${r.labels.length} label(s)` : null,
      r.tables?.length ? `${r.tables.length} table(s)` : null,
    ]
      .filter(Boolean)
      .join(", ");
    entries.push({ kind: "ok", text: `Worker verified in ${res.ms}ms (${summary || "0 outputs"})` });
  } else {
    entries.push({ kind: "warn", text: "Script produced no visual outputs on 150 sample bars." });
  }
  return { error: null, entries };
}

export function PineEditorFooter({
  inputCount,
  isTesting,
  hasCode,
  hasOutputs,
  isEditing,
  onTestRun,
  onClose,
  onSave,
}: {
  inputCount: number;
  isTesting: boolean;
  hasCode: boolean;
  hasOutputs: boolean;
  isEditing: boolean;
  onTestRun: () => void;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <div className="flex items-center justify-between px-5 py-3 border-t border-border bg-panel-header">
      <span className="text-xs text-muted-foreground">{inputCount} user input(s) configured</span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onTestRun}
          disabled={!hasCode || isTesting}
          className="gap-1.5 text-foreground"
        >
          <FlaskConical className="h-3.5 w-3.5 text-primary" />
          {isTesting ? "Running..." : "Test Run"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          className="text-foreground hover:bg-accent-soft hover:text-foreground"
        >
          Cancel
        </Button>
        <Button
          variant="default"
          size="sm"
          onClick={onSave}
          disabled={!hasOutputs}
          className="gap-1.5 font-semibold shadow-glow"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          {isEditing ? "Save & Apply Changes" : "Save & Add Indicator"}
        </Button>
      </div>
    </div>
  );
}

export function PineCodeEditor({
  code,
  onChange,
  onTestRun,
  onSaveApply,
}: {
  code: string;
  onChange: (next: string) => void;
  onTestRun: () => void;
  onSaveApply: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });

  const lineCount = Math.max(1, code.split("\n").length);
  const versionMatch = code.match(/\/\/\s*@version\s*=\s*(\d+)/);
  const versionNum = versionMatch ? Number(versionMatch[1]) : 1;
  const versionLabel = versionMatch
    ? `Pine Script v${versionNum}${versionNum < 5 ? " (auto-upgraded to v5)" : ""}`
    : "Pine Script v1 (no @version; upgraded to v5)";

  const updateCursor = () => {
    const el = textareaRef.current;
    if (!el) return;
    const before = el.value.slice(0, el.selectionStart).split("\n");
    setCursorPos({
      line: before.length,
      col: (before[before.length - 1]?.length ?? 0) + 1,
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = textareaRef.current;
    if (!el) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      onTestRun();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      onSaveApply();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const s = el.selectionStart;
      el.setRangeText("  ", s, el.selectionEnd, "end");
      onChange(el.value);
      updateCursor();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      const before = el.value.slice(0, el.selectionStart);
      const currentLine = before.slice(before.lastIndexOf("\n") + 1);
      const indent = /^\s*/.exec(currentLine)?.[0] ?? "";
      if (indent) {
        e.preventDefault();
        el.setRangeText(`\n${indent}`, el.selectionStart, el.selectionEnd, "end");
        onChange(el.value);
        updateCursor();
      }
    }
  };

  return (
    <div className="rounded-lg border border-border bg-background overflow-hidden">
      <div className="flex h-64">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-10 shrink-0 py-2.5 pr-2 text-right font-mono text-xs leading-relaxed text-muted-foreground bg-muted border-r border-border select-none overflow-hidden"
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          ref={textareaRef}
          value={code}
          onChange={(e) => {
            onChange(e.target.value);
            updateCursor();
          }}
          onScroll={(e) => {
            if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
          onClick={updateCursor}
          onKeyUp={updateCursor}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          wrap="off"
          className="flex-1 h-full font-mono text-xs px-3 py-2.5 bg-transparent text-foreground focus:outline-none resize-none leading-relaxed overflow-auto"
          placeholder="//@version=5&#10;indicator('My Indicator', overlay=true)&#10;plot(close, 'Price')"
        />
      </div>
      <div className="flex items-center justify-between px-3 py-1 bg-muted border-t border-border text-2xs text-muted-foreground font-mono">
        <span>
          Line {cursorPos.line}, Col {cursorPos.col}
        </span>
        <span className="flex items-center gap-2">
          <span>Ctrl+S test · Ctrl+Enter apply</span>
          <span className="text-primary">{versionLabel}</span>
        </span>
      </div>
    </div>
  );
}

export function PineEditorConsole({ entries }: { entries: EditorConsoleEntry[] }) {
  return (
    <div className="rounded-lg border border-border bg-muted px-3 py-2 max-h-24 overflow-y-auto font-mono text-xs space-y-1">
      {entries.length === 0 ? (
        <div className="text-muted-foreground flex items-center gap-1.5">
          <BookOpen className="h-3 w-3 shrink-0" />
          <span>Console ready — click Test Run (Ctrl+S) to validate in the Pine worker.</span>
        </div>
      ) : (
        entries.map((entry, i) => (
          <div
            key={i}
            className={cn(
              "flex items-start gap-2",
              entry.kind === "error"
                ? "text-destructive"
                : entry.kind === "warn"
                  ? "text-warning"
                  : entry.kind === "ok"
                    ? "text-success"
                    : "text-foreground",
            )}
          >
            <span className="text-muted-foreground shrink-0">{entry.ts}</span>
            <span className="break-words">{entry.text}</span>
          </div>
        ))
      )}
    </div>
  );
}
