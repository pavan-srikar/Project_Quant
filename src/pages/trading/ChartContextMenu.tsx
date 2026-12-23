import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  Check,
  ClipboardCopy,
  ListTree,
  RotateCcw,
  Settings,
  Sliders,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { IndicatorType } from "../../lib/indicators.ts";

export interface ChartContextMenuProps {
  x: number;
  y: number;
  /** Price under the cursor (null when the click landed off the price scale). */
  price: number | null;
  pipDigits: number;
  symbol: string;
  tick?: { bid: number; ask: number };
  drawingsCount: number;
  indicatorsCount: number;
  activeIndicatorsList?: IndicatorType[];
  onSelectIndicatorSettings?: (type: IndicatorType) => void;
  onClose: () => void;
  onResetView: () => void;
  autoScale?: boolean;
  onToggleAutoScale?: () => void;
  onCopyPrice: (price: number) => void;
  onAddAlert?: (price: number) => void;
  onQuickOrder?: (side: "BUY" | "SELL", type: "MARKET" | "LIMIT" | "STOP", price: number) => void;
  onOpenObjectTree: () => void;
  onRemoveAllDrawings?: () => void;
  onClearIndicators?: () => void;
  onOpenSettings: () => void;
}

const NORMAL_ITEM = "gap-2.5 px-3 py-1.5";
const DANGER_ITEM = "gap-2.5 px-3 py-1.5 text-destructive focus:bg-destructive/15 focus:text-destructive";

/** Close the context menu first so its modal DismissableLayer cleans up before a dialog mounts. */
const afterMenuClose = (onClose: () => void, fn: () => void) => () => {
  onClose();
  window.setTimeout(fn, 0);
};

function TradeSection({
  price,
  pipDigits,
  symbol,
  tick,
  onClose,
  onQuickOrder,
  onAddAlert,
}: Pick<ChartContextMenuProps, "pipDigits" | "symbol" | "tick" | "onClose" | "onQuickOrder" | "onAddAlert"> & {
  price: number;
}) {
  const p = price.toFixed(pipDigits);
  return (
    <>
      {onAddAlert && (
        <DropdownMenuItem className={NORMAL_ITEM} onSelect={() => onAddAlert(price)}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <Bell className="h-3.5 w-3.5" />
          </span>
          <span className="flex-1 truncate">{`Add alert on ${symbol} at ${p}`}</span>
        </DropdownMenuItem>
      )}
      {onQuickOrder && tick && (
        <>
          <DropdownMenuItem
            className={NORMAL_ITEM}
            onSelect={afterMenuClose(onClose, () => onQuickOrder("BUY", "MARKET", tick.ask))}
          >
            <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
              <ArrowUpFromLine className="h-3.5 w-3.5" />
            </span>
            <span className="flex-1 truncate">{`Buy ${symbol} Market @ ${tick.ask.toFixed(pipDigits)}`}</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            className={NORMAL_ITEM}
            onSelect={afterMenuClose(onClose, () => onQuickOrder("SELL", "MARKET", tick.bid))}
          >
            <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
              <ArrowDownToLine className="h-3.5 w-3.5" />
            </span>
            <span className="flex-1 truncate">{`Sell ${symbol} Market @ ${tick.bid.toFixed(pipDigits)}`}</span>
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

export function ChartContextMenu(props: ChartContextMenuProps) {
  const {
    x,
    y,
    price,
    pipDigits,
    drawingsCount,
    indicatorsCount,
    activeIndicatorsList,
    onSelectIndicatorSettings,
    onClose,
    onResetView,
    autoScale,
    onToggleAutoScale,
    onCopyPrice,
    onOpenObjectTree,
    onRemoveAllDrawings,
    onClearIndicators,
    onOpenSettings,
  } = props;

  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{
            position: "fixed",
            left: x,
            top: y,
            width: 1,
            height: 1,
            pointerEvents: "none",
          }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={0}
        collisionPadding={8}
        className="min-w-[230px] max-h-[min(80vh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto rounded-lg py-1.5"
      >
        <DropdownMenuItem className={NORMAL_ITEM} onSelect={() => onResetView()}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <RotateCcw className="h-3.5 w-3.5" />
          </span>
          <span className="flex-1 truncate">Reset chart view</span>
        </DropdownMenuItem>
        {onToggleAutoScale && (
          <DropdownMenuItem className={NORMAL_ITEM} onSelect={() => onToggleAutoScale()}>
            <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
              {autoScale ? (
                <Check className="h-3.5 w-3.5 text-primary" />
              ) : (
                <span className="h-3.5 w-3.5" />
              )}
            </span>
            <span className="flex-1 truncate">Auto (fits data to screen)</span>
          </DropdownMenuItem>
        )}
        {price != null && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className={NORMAL_ITEM} onSelect={() => onCopyPrice(price)}>
              <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
                <ClipboardCopy className="h-3.5 w-3.5" />
              </span>
              <span className="flex-1 truncate">{`Copy price ${price.toFixed(pipDigits)}`}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <TradeSection {...props} price={price} />
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem className={NORMAL_ITEM} onSelect={() => onOpenObjectTree()}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <ListTree className="h-3.5 w-3.5" />
          </span>
          <span className="flex-1 truncate">Object tree</span>
        </DropdownMenuItem>
        {activeIndicatorsList && activeIndicatorsList.length > 0 && onSelectIndicatorSettings && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="px-3 py-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              Indicators Settings
            </DropdownMenuLabel>
            {activeIndicatorsList.map((type) => (
              <DropdownMenuItem
                key={type}
                className={NORMAL_ITEM}
                onSelect={afterMenuClose(onClose, () => onSelectIndicatorSettings(type))}
              >
                <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
                  <Sliders className="h-3.5 w-3.5 text-primary" />
                </span>
                <span className="flex-1 truncate">{`${type} Settings…`}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
        {(drawingsCount > 0 || indicatorsCount > 0) && <DropdownMenuSeparator />}
        {drawingsCount > 0 && onRemoveAllDrawings && (
          <DropdownMenuItem className={DANGER_ITEM} onSelect={() => onRemoveAllDrawings()}>
            <span className="flex h-3.5 w-3.5 items-center justify-center text-destructive">
              <Trash2 className="h-3.5 w-3.5" />
            </span>
            <span className="flex-1 truncate">
              {`Remove ${drawingsCount} drawing${drawingsCount === 1 ? "" : "s"}`}
            </span>
          </DropdownMenuItem>
        )}
        {indicatorsCount > 0 && onClearIndicators && (
          <DropdownMenuItem className={DANGER_ITEM} onSelect={() => onClearIndicators()}>
            <span className="flex h-3.5 w-3.5 items-center justify-center text-destructive">
              <Trash2 className="h-3.5 w-3.5" />
            </span>
            <span className="flex-1 truncate">
              {`Remove ${indicatorsCount} indicator${indicatorsCount === 1 ? "" : "s"}`}
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className={NORMAL_ITEM}
          onSelect={afterMenuClose(onClose, onOpenSettings)}
        >
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <Settings className="h-3.5 w-3.5" />
          </span>
          <span className="flex-1 truncate">Chart Settings…</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
