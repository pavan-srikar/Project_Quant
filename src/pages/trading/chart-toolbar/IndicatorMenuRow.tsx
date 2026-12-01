import { useState } from "react";
import { Check, Heart, Trash2 } from "lucide-react";
import type { IndicatorType } from "../../../lib/indicators.ts";
import { cn } from "../../../lib/utils.ts";

const FAVORITES_KEY = "project_quant_indicator_favorites";

export function useIndicatorFavorites() {
  const [favorites, setFavorites] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = localStorage.getItem(FAVORITES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const toggleFavorite = (id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  return { favorites, toggleFavorite };
}

export interface IndicatorMenuItem {
  id: IndicatorType;
  label: string;
  pane: "overlay" | "below";
  color: string;
  isCustom: boolean;
}

export function IndicatorMenuRow({
  item,
  isActive,
  isFavorite,
  onToggle,
  onToggleFavorite,
  onEditPine,
  onDeleteCustom,
}: {
  item: IndicatorMenuItem;
  isActive: boolean;
  isFavorite: boolean;
  onToggle: () => void;
  onToggleFavorite: (e: React.MouseEvent) => void;
  onEditPine: (e: React.MouseEvent) => void;
  onDeleteCustom: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      onClick={onToggle}
      className={cn(
        "group w-full flex items-center gap-1.5 px-2 py-1 rounded-md text-xs cursor-pointer text-left transition-colors border",
        isActive
          ? "bg-[#2962ff]/15 border-[#2962ff]/40 text-white font-medium"
          : "border-transparent hover:bg-[#2a2e39] text-neutral-300 hover:text-white",
      )}
    >
      <span className="w-3.5 h-3.5 shrink-0 flex items-center justify-center">
        {isActive ? (
          <Check className="h-3.5 w-3.5 text-[#2962ff] stroke-[2.5]" />
        ) : (
          <span className="w-2 h-2 rounded-full opacity-70" style={{ backgroundColor: item.color }} />
        )}
      </span>

      <span className="flex-1 truncate" title={item.label}>
        {item.label}
      </span>

      {item.isCustom && (
        <span className="px-1 py-0.2 rounded text-[9px] font-bold bg-amber-500/20 text-amber-400 shrink-0 leading-tight">
          PINE
        </span>
      )}
      <span className="text-[10px] text-neutral-400 capitalize shrink-0">{item.pane}</span>

      <button
        type="button"
        onClick={onToggleFavorite}
        className={cn(
          "p-0.5 rounded transition-all shrink-0",
          isFavorite
            ? "text-rose-400 hover:text-rose-300"
            : "text-neutral-500 opacity-0 group-hover:opacity-100 hover:text-rose-400",
        )}
        title={isFavorite ? "Remove from favorites" : "Add to favorites"}
      >
        <Heart className={cn("h-3 w-3", isFavorite && "fill-rose-400")} />
      </button>

      <button
        type="button"
        onClick={onEditPine}
        className="opacity-0 group-hover:opacity-100 px-1 py-0.5 rounded hover:bg-[#2962ff]/20 text-neutral-400 hover:text-[#2962ff] font-mono text-[10px] transition-all shrink-0 font-bold"
        title="Edit Pine Script ({/})"
      >
        {"{/}"}
      </button>

      {item.isCustom && (
        <button
          type="button"
          onClick={onDeleteCustom}
          className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-red-500/20 text-neutral-400 hover:text-red-400 transition-all shrink-0"
          title="Delete custom script"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
