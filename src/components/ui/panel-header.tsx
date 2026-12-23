import * as React from "react";
import { cn } from "@/lib/utils";

export interface PanelHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title?: React.ReactNode;
  actions?: React.ReactNode;
}

const PanelHeader = React.forwardRef<HTMLDivElement, PanelHeaderProps>(
  ({ className, title, actions, children, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-panel-header px-3",
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
        {title ?? children}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
  ),
);
PanelHeader.displayName = "PanelHeader";

export { PanelHeader };
