import type { LucideIcon } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";

export interface ToolButtonProps {
  icon: LucideIcon;
  tooltip: string;
  active: boolean;
  onClick: () => void;
}

export function ToolButton({
  icon: Icon,
  tooltip,
  active,
  onClick,
}: ToolButtonProps) {
  return (
    <IconButton
      variant="ghost"
      size="md"
      active={active}
      title={tooltip}
      aria-label={tooltip}
      onClick={onClick}
    >
      <Icon />
    </IconButton>
  );
}
