import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";

export interface WatchlistNameEditorProps {
  value: string;
  placeholder?: string;
  saveTestId: string;
  saveTitle: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** Shared inline text editor for creating or renaming a watchlist. */
export function WatchlistNameEditor({
  value,
  placeholder,
  saveTestId,
  saveTitle,
  onChange,
  onSave,
  onCancel,
}: WatchlistNameEditorProps) {
  return (
    <div className="flex items-center gap-1.5 rounded-md border border-primary bg-card p-1">
      <Input
        autoFocus
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSave();
          if (e.key === "Escape") onCancel();
        }}
        className="h-6 flex-1 border-transparent bg-transparent px-1.5 focus-visible:ring-0"
      />
      <Button
        type="button"
        variant="default"
        size="icon"
        data-testid={saveTestId}
        onClick={onSave}
        className="h-6 w-6 shrink-0"
        title={saveTitle}
      >
        <Check className="h-3.5 w-3.5" />
      </Button>
      <IconButton
        type="button"
        variant="ghost"
        size="sm"
        onClick={onCancel}
        className="shrink-0"
        title="Cancel"
      >
        <X className="h-3.5 w-3.5" />
      </IconButton>
    </div>
  );
}
