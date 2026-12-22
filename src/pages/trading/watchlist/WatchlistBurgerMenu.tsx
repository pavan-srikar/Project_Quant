import { useState } from "react";
import { Edit2, Menu, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "../../../services/toast.ts";
import { useTradingStore } from "../../../services/store.tsx";
import { RibbonFlagIcon } from "./RibbonFlagIcon";
import { WatchlistNameEditor } from "./WatchlistNameEditor";
import type { ActiveTab } from "./types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface WatchlistBurgerMenuProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
}

export function WatchlistBurgerMenu({ activeTab, setActiveTab }: WatchlistBurgerMenuProps) {
  const watchlists = useTradingStore((s) => s.watchlists);
  const activeWatchlistId = useTradingStore((s) => s.activeWatchlistId);
  const flaggedSymbols = useTradingStore((s) => s.flaggedSymbols);
  const setActiveWatchlist = useTradingStore((s) => s.setActiveWatchlist);
  const createWatchlist = useTradingStore((s) => s.createWatchlist);
  const renameWatchlist = useTradingStore((s) => s.renameWatchlist);
  const deleteWatchlist = useTradingStore((s) => s.deleteWatchlist);

  const [showMenu, setShowMenu] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  const handleOpenChange = (nextOpen: boolean) => {
    setShowMenu(nextOpen);
    if (!nextOpen) {
      setIsCreating(false);
      setNewListName("");
      setEditingId(null);
    }
  };

  const handleCreateWatchlist = () => {
    const trimmed = newListName.trim();
    if (!trimmed) return;
    const newId = createWatchlist(trimmed);
    setNewListName("");
    setIsCreating(false);
    setActiveWatchlist(newId);
    setActiveTab("watchlist");
    toast.success("Watchlist Created", `Created "${trimmed}"`);
  };

  const handleSaveRename = (id: string) => {
    const trimmed = renameText.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    renameWatchlist(id, trimmed);
    setEditingId(null);
    toast.success("Watchlist Renamed", `Renamed to "${trimmed}"`);
  };

  return (
    <DropdownMenu open={showMenu} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-testid="watchlist-burger-btn"
          title="Configure Watchlists (Create, Rename, Delete)"
          onClick={(e) => {
            if (e.detail === 0) handleOpenChange(!showMenu);
          }}
          className={cn(
            "h-8 w-8 shrink-0 rounded-xl border shadow-sm transition-all",
            showMenu
              ? "border-primary bg-primary text-primary-foreground shadow-md ring-2 ring-primary/25"
              : "border-border bg-secondary text-muted-foreground hover:border-ring hover:bg-secondary/80 hover:text-foreground",
          )}
        >
          <Menu className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>

      {/* Burger Dropdown / Popover */}
      <DropdownMenuContent
        align="start"
        sideOffset={8}
        className="flex w-72 flex-col gap-2.5 rounded-2xl p-3 shadow-xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border pb-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-foreground">
              Watchlists
            </span>
            <span className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] leading-none text-secondary-foreground">
              {watchlists.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleOpenChange(false)}
            className="rounded-lg p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Watchlist Items list */}
        <div className="no-scrollbar flex max-h-56 flex-col gap-1.5 overflow-y-auto">
          {watchlists.map((wl) => {
            const isSelected = activeTab === "watchlist" && wl.id === activeWatchlistId;
            const isEditing = editingId === wl.id;

            if (isEditing) {
              return (
                <WatchlistNameEditor
                  key={wl.id}
                  value={renameText}
                  saveTestId="save-rename-watchlist-btn"
                  saveTitle="Confirm rename"
                  onChange={setRenameText}
                  onSave={() => handleSaveRename(wl.id)}
                  onCancel={() => setEditingId(null)}
                />
              );
            }

            return (
              <div
                key={wl.id}
                data-testid={`menu-watchlist-item-${wl.id}`}
                onClick={() => {
                  setActiveWatchlist(wl.id);
                  setActiveTab("watchlist");
                  handleOpenChange(false);
                }}
                className={cn(
                  "group flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition-all",
                  isSelected
                    ? "border-primary/60 bg-primary/20 text-foreground shadow-sm"
                    : "border-border bg-secondary/50 text-foreground hover:border-ring hover:bg-secondary",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <div
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      isSelected ? "bg-primary" : "bg-muted-foreground",
                    )}
                  />
                  <span className="truncate font-semibold">{wl.name}</span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <div className="flex items-center gap-0.5 opacity-45 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      data-testid={`rename-watchlist-${wl.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingId(wl.id);
                        setRenameText(wl.name);
                      }}
                      className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                      title="Rename watchlist"
                    >
                      <Edit2 className="h-3 w-3" />
                    </button>

                    {watchlists.length > 1 && (
                      <button
                        type="button"
                        data-testid={`delete-watchlist-${wl.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteWatchlist(wl.id);
                          toast.success("Watchlist", `Deleted watchlist "${wl.name}"`);
                        }}
                        className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-destructive"
                        title="Delete watchlist"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <span
                    className={cn(
                      "rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none",
                      isSelected
                        ? "bg-primary/30 text-primary-foreground"
                        : "bg-secondary text-secondary-foreground",
                    )}
                  >
                    {wl.symbols.length}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Create New Watchlist Button / Input */}
        {isCreating ? (
          <WatchlistNameEditor
            value={newListName}
            placeholder="Watchlist name..."
            saveTestId="save-new-watchlist-btn"
            saveTitle="Save Watchlist"
            onChange={setNewListName}
            onSave={handleCreateWatchlist}
            onCancel={() => setIsCreating(false)}
          />
        ) : (
          <button
            type="button"
            data-testid="create-watchlist-trigger"
            onClick={() => setIsCreating(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-primary/60 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary transition-all hover:border-primary hover:bg-primary/20"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create New Watchlist</span>
          </button>
        )}

        {/* Quick info / Flagged filter footer */}
        <div className="border-t border-border pt-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab("flagged");
              handleOpenChange(false);
            }}
            className={cn(
              "flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] transition-colors",
              activeTab === "flagged"
                ? "border border-primary/50 bg-primary/20 text-foreground"
                : "text-muted-foreground hover:bg-secondary/75 hover:text-foreground",
            )}
          >
            <span className="flex items-center gap-1.5 font-medium">
              <RibbonFlagIcon className="h-3.5 w-3.5 text-destructive" filled />
              <span>Flagged items</span>
            </span>
            <span className="rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-foreground">
              {flaggedSymbols.length}
            </span>
          </button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
