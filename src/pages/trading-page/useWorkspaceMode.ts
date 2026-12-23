import { useCallback, useState } from "react";

export type WorkspaceMode = "chart" | "data" | "backtest";

const STORAGE_KEY = "workspaceMode";

function readInitialMode(): WorkspaceMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "backtest" || raw === "data") return raw;
    return "chart";
  } catch {
    return "chart";
  }
}

/** Trading workspace mode: live chart, Download Data manager, or Backtester (persisted). */
export function useWorkspaceMode() {
  const [mode, setModeState] = useState<WorkspaceMode>(readInitialMode);

  const setMode = useCallback((next: WorkspaceMode) => {
    setModeState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage unavailable — keep in-memory mode
    }
  }, []);

  return { mode, setMode };
}
