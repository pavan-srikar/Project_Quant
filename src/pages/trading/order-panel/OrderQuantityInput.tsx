import React from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";

export interface OrderQuantityInputProps {
  quantity: string;
  setQuantity: React.Dispatch<React.SetStateAction<string>>;
}

const QUICK_QTY = [0.01, 0.05, 0.1, 0.5, 1.0];

export function OrderQuantityInput({ quantity, setQuantity }: OrderQuantityInputProps) {
  return (
    <div>
      <label className="text-2xs text-muted-foreground uppercase tracking-wider font-semibold">
        Volume (lots)
      </label>
      <div className="flex items-center gap-1.5 mt-1">
        <IconButton
          variant="outline"
          size="md"
          onClick={() =>
            setQuantity((v) => {
              const cur = parseFloat(v);
              const base = Number.isFinite(cur) ? cur : 0.02;
              return Math.max(0.01, base - 0.01).toFixed(2);
            })
          }
        >
          <Minus className="h-3.5 w-3.5" />
        </IconButton>
        <Input
          type="number"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          className="flex-1 text-center font-mono font-medium"
          step="0.01"
          min="0.01"
        />
        <IconButton
          variant="outline"
          size="md"
          onClick={() =>
            setQuantity((v) => {
              const cur = parseFloat(v);
              const base = Number.isFinite(cur) ? cur : 0;
              return (base + 0.01).toFixed(2);
            })
          }
        >
          <Plus className="h-3.5 w-3.5" />
        </IconButton>
      </div>
      <div className="flex gap-1.5 mt-1.5">
        {QUICK_QTY.map((q) => (
          <Button
            key={q}
            variant={parseFloat(quantity) === q ? "default" : "outline"}
            size="sm"
            className={cn(
              "flex-1 px-0 font-mono",
              parseFloat(quantity) === q
                ? "font-semibold"
                : "text-muted-foreground",
            )}
            onClick={() => setQuantity(String(q))}
          >
            {q}
          </Button>
        ))}
      </div>
    </div>
  );
}
