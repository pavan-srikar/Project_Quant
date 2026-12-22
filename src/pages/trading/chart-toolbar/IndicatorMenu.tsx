import { useState, useMemo, useEffect, useRef } from "react";
import { BarChart3, Search, X, Code2, Heart } from "lucide-react";
import { INDICATOR_REGISTRY, type IndicatorType } from "../../../lib/indicators.ts";
import {
  getCustomPineIndicators,
  deleteCustomPineIndicator,
  CUSTOM_PINE_UPDATED_EVENT,
  OPEN_PINESCRIPT_EDITOR_EVENT,
  type CustomPineIndicator,
} from "../../../lib/pinescript";
import { PineScriptEditorModal } from "./PineScriptEditorModal.tsx";
import {
  IndicatorMenuRow,
  useIndicatorFavorites,
  type IndicatorMenuItem,
} from "./IndicatorMenuRow.tsx";
import { cn } from "../../../lib/utils.ts";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface IndicatorMenuProps {
  activeIndicators: IndicatorType[];
  onToggleIndicator: (type: IndicatorType) => void;
  showIndicatorMenu: boolean;
  onToggleIndicatorMenu: () => void;
}

type CategoryFilter = "all" | "favorites" | "on_chart" | "overlay" | "below" | "custom";

export function IndicatorMenu({
  activeIndicators,
  onToggleIndicator,
  showIndicatorMenu,
  onToggleIndicatorMenu,
}: IndicatorMenuProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingIndicator, setEditingIndicator] = useState<IndicatorType | null>(null);
  const [customScripts, setCustomScripts] = useState<CustomPineIndicator[]>(() =>
    getCustomPineIndicators(),
  );
  const { favorites, toggleFavorite } = useIndicatorFavorites();
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!showIndicatorMenu) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [showIndicatorMenu]);

  useEffect(() => {
    const handleUpdate = () => setCustomScripts(getCustomPineIndicators());
    const handleOpenEditor = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setEditingIndicator(detail?.type || null);
      setShowImportModal(true);
    };
    window.addEventListener(CUSTOM_PINE_UPDATED_EVENT, handleUpdate);
    window.addEventListener(OPEN_PINESCRIPT_EDITOR_EVENT, handleOpenEditor);
    return () => {
      window.removeEventListener(CUSTOM_PINE_UPDATED_EVENT, handleUpdate);
      window.removeEventListener(OPEN_PINESCRIPT_EDITOR_EVENT, handleOpenEditor);
    };
  }, []);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const builtIns: IndicatorMenuItem[] = INDICATOR_REGISTRY.map((ind) => ({
      id: ind.type,
      label: ind.label,
      pane: ind.pane,
      color: ind.color,
      isCustom: false,
    }));
    const customs: IndicatorMenuItem[] = customScripts.map((cs) => ({
      id: cs.id as IndicatorType,
      label: cs.name,
      pane: cs.overlay ? "overlay" : "below",
      color: cs.color,
      isCustom: true,
    }));
    const all = [...builtIns, ...customs];

    return all.filter((item) => {
      if (category === "favorites" && !favorites.includes(item.id)) return false;
      if (category === "on_chart" && !activeIndicators.includes(item.id)) return false;
      if (category === "overlay" && item.pane !== "overlay") return false;
      if (category === "below" && item.pane !== "below") return false;
      if (category === "custom" && !item.isCustom) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.pane.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, category, customScripts, favorites, activeIndicators]);

  const handleDeleteCustom = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    deleteCustomPineIndicator(id);
    if (activeIndicators.includes(id as IndicatorType)) {
      onToggleIndicator(id as IndicatorType);
    }
  };

  const tabs: Array<{ id: CategoryFilter; label: React.ReactNode }> = [
    { id: "all", label: "All" },
    {
      id: "favorites",
      label: (
        <span className="inline-flex items-center gap-1">
          <Heart className="h-3 w-3 text-rose-400 fill-rose-400" />
          <span>({favorites.length})</span>
        </span>
      ),
    },
    { id: "on_chart", label: `Active (${activeIndicators.length})` },
    { id: "overlay", label: "Overlay" },
    { id: "below", label: "Oscillators" },
    { id: "custom", label: `Pine (${customScripts.length})` },
  ];

  return (
    <DropdownMenu
      open={showIndicatorMenu}
      onOpenChange={(nextOpen) => {
        if (nextOpen !== showIndicatorMenu) onToggleIndicatorMenu();
      }}
    >
      <div className="relative hidden md:block">
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={(e) => {
              if (e.detail === 0) onToggleIndicatorMenu();
            }}
            className={cn(
              "h-7 gap-1.5 px-2.5 py-1 text-xs font-medium transition-colors [&_svg]:size-3.5",
              activeIndicators.length > 0
                ? "bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Indicators
            {activeIndicators.length > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-[9px] font-bold text-primary-foreground">
                {activeIndicators.length}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
      </div>

      <DropdownMenuContent align="start" className="flex w-[390px] flex-col p-2 text-xs">
        <div className="mb-1.5 flex items-center justify-between border-b border-border pb-1.5">
          <span className="text-[12px] font-semibold text-foreground">Indicators</span>
          <button
            type="button"
            onClick={() => {
              onToggleIndicatorMenu();
              setEditingIndicator(null);
              setShowImportModal(true);
            }}
            className="flex items-center gap-1 rounded-md bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/25"
          >
            <Code2 className="h-3.5 w-3.5" />
            Pine Editor
          </button>
        </div>

        <div className="relative mb-1.5">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search indicators & Pine scripts..."
            className="w-full rounded-lg border border-border bg-background py-1 pl-8 pr-7 text-xs text-foreground transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            autoFocus
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="no-scrollbar mb-1.5 flex items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => (
            <button
              type="button"
              key={tab.id}
              onClick={() => setCategory(tab.id)}
              className={cn(
                "shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                category === tab.id
                  ? "bg-primary font-semibold text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="no-scrollbar max-h-72 space-y-0.5 overflow-y-auto pr-0.5">
          {filteredItems.length === 0 ? (
            <div className="py-5 text-center text-[11px] text-muted-foreground">
              {category === "favorites"
                ? "No favorite indicators yet. Click ♥ on any item to pin it here."
                : category === "on_chart"
                  ? "No active indicators on the chart."
                  : `No indicators found matching "${searchQuery}"`}
            </div>
          ) : (
            filteredItems.map((ind) => (
              <IndicatorMenuRow
                key={ind.id}
                item={ind}
                isActive={activeIndicators.includes(ind.id)}
                isFavorite={favorites.includes(ind.id)}
                onToggle={() => onToggleIndicator(ind.id)}
                onToggleFavorite={(e) => {
                  e.stopPropagation();
                  toggleFavorite(ind.id);
                }}
                onEditPine={(e) => {
                  e.stopPropagation();
                  setEditingIndicator(ind.id);
                  setShowImportModal(true);
                }}
                onDeleteCustom={(e) => handleDeleteCustom(e, ind.id)}
              />
            ))
          )}
        </div>
      </DropdownMenuContent>

      <PineScriptEditorModal
        isOpen={showImportModal}
        onClose={() => {
          setShowImportModal(false);
          setEditingIndicator(null);
        }}
        indicatorType={editingIndicator}
        onIndicatorSaved={(savedType) => {
          if (!activeIndicators.includes(savedType)) {
            if (
              editingIndicator &&
              editingIndicator !== savedType &&
              activeIndicators.includes(editingIndicator)
            ) {
              onToggleIndicator(editingIndicator);
            }
            onToggleIndicator(savedType);
          }
        }}
      />
    </DropdownMenu>
  );
}
