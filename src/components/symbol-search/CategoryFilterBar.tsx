import { Building2, Globe, Sparkles, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SearchCategory } from "./types";

export interface CategoryFilterBarProps {
  category: SearchCategory;
  onSelectCategory: (cat: SearchCategory) => void;
}

export function CategoryFilterBar({ category, onSelectCategory }: CategoryFilterBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-border bg-card text-xs font-semibold">
      <button
        onClick={() => onSelectCategory("all")}
        className={cn(
          "px-3 py-1 rounded-md transition-colors",
          category === "all"
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-secondary",
        )}
      >
        All
      </button>
      <button
        onClick={() => onSelectCategory("crypto")}
        className={cn(
          "px-3 py-1 rounded-md transition-colors flex items-center gap-1",
          category === "crypto"
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-secondary",
        )}
      >
        <Sparkles className="h-3 w-3" />
        Crypto
      </button>
      <button
        onClick={() => onSelectCategory("equities")}
        className={cn(
          "px-3 py-1 rounded-md transition-colors flex items-center gap-1",
          category === "equities"
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-secondary",
        )}
      >
        <Building2 className="h-3 w-3" />
        Stocks / India
      </button>
      <button
        onClick={() => onSelectCategory("forex")}
        className={cn(
          "px-3 py-1 rounded-md transition-colors flex items-center gap-1",
          category === "forex"
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-secondary",
        )}
      >
        <Globe className="h-3 w-3" />
        Forex
      </button>
      <button
        onClick={() => onSelectCategory("watchlist")}
        className={cn(
          "px-3 py-1 rounded-md transition-colors flex items-center gap-1",
          category === "watchlist"
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-secondary",
        )}
      >
        <Star className="h-3 w-3" />
        Watchlist
      </button>
    </div>
  );
}
