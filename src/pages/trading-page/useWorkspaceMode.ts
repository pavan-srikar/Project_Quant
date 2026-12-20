import { useCallback, useState } from "react";

export type WorkspaceMode = "chart" | "backtest";

const STORAGE_KEY = "workspaceMode";

function readInitialMode(): WorkspaceMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === "backtest" ? "backtest" : "chart";
  } catch {
    return "chart";
  }
}

/** Trading workspace mode: live chart vs full-screen Backtester (persisted). */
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
