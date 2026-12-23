import { useState } from "react";
import { Check, Heart, Trash2 } from "lucide-react";
import type { IndicatorType } from "../../../lib/indicators.ts";
import { cn } from "../../../lib/utils.ts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";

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
          ? "bg-accent-soft border-primary/40 text-foreground font-medium"
          : "border-transparent hover:bg-surface-hover text-foreground hover:text-foreground",
      )}
    >
      <span className="w-3.5 h-3.5 shrink-0 flex items-center justify-center">
        {isActive ? (
          <Check className="h-3.5 w-3.5 text-accent stroke-[2.5]" />
        ) : (
          <span className="w-2 h-2 rounded-full opacity-70" style={{ backgroundColor: item.color }} />
        )}
      </span>

      <span className="flex-1 truncate" title={item.label}>
        {item.label}
      </span>

      {item.isCustom && (
        <Badge variant="warning" className="px-1 py-0 text-2xs font-bold shrink-0 leading-tight">
          PINE
        </Badge>
      )}
      <span className="text-2xs text-muted-foreground capitalize shrink-0">{item.pane}</span>

      <IconButton
        type="button"
        variant="ghost"
        size="sm"
        onClick={onToggleFavorite}
        className={cn(
          "h-5 w-5 p-0.5 shrink-0",
          isFavorite
            ? "text-destructive hover:text-destructive"
            : "text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive",
        )}
        title={isFavorite ? "Remove from favorites" : "Add to favorites"}
      >
        <Heart className={cn("h-3 w-3", isFavorite && "fill-destructive")} />
      </IconButton>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onEditPine}
        className="h-auto px-1 py-0.5 shrink-0 font-mono text-2xs font-bold text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent-soft hover:text-accent"
        title="Edit Pine Script ({/})"
      >
        {"{/}"}
      </Button>

      {item.isCustom && (
        <IconButton
          type="button"
          variant="destructive"
          size="sm"
          onClick={onDeleteCustom}
          className="h-5 w-5 p-0.5 shrink-0 opacity-0 group-hover:opacity-100"
          title="Delete custom script"
        >
          <Trash2 className="h-3 w-3" />
        </IconButton>
      )}
    </div>
  );
}
