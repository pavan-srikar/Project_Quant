import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/**
 * Touch-friendly symbol selector with larger tap targets.
 */
export function MobileSymbolSelector({
  symbols,
  selected,
  onSelect,
}: {
  symbols: Array<{ symbol: string; bid?: number; ask?: number; change?: number }>;
  selected: string;
  onSelect: (symbol: string) => void;
}) {
  return (
    <div className="md:hidden overflow-x-auto no-scrollbar">
      <div className="flex gap-1.5 px-2 py-2">
        {symbols.map((s) => (
          <Button
            key={s.symbol}
            variant={selected === s.symbol ? "default" : "outline"}
            onClick={() => onSelect(s.symbol)}
            className={cn(
              "shrink-0 h-auto flex-col px-3 py-2 text-xs active:scale-95",
              selected === s.symbol && "ring-1 ring-primary",
            )}
          >
            <div className="font-semibold">{s.symbol}</div>
            <div className="font-mono mt-0.5 text-2xs opacity-75">
              {s.bid != null ? s.bid.toFixed(s.bid > 10 ? 2 : 5) : "—"}
            </div>
          </Button>
        ))}
      </div>
    </div>
  );
}
