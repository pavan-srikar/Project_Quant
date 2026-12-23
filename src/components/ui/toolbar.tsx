import * as React from "react";
import { cn } from "@/lib/utils";

const Toolbar = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      role="toolbar"
      className={cn(
        "flex min-h-11 shrink-0 items-center gap-1 border-b border-border bg-panel px-2 py-1.5",
        className,
      )}
      {...props}
    />
  ),
);
Toolbar.displayName = "Toolbar";

const ToolbarGroup = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("flex items-center gap-1", className)} {...props} />
  ),
);
ToolbarGroup.displayName = "ToolbarGroup";

const ToolbarSeparator = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("mx-1 h-4 w-px shrink-0 bg-border", className)} {...props} />
  ),
);
ToolbarSeparator.displayName = "ToolbarSeparator";

export { Toolbar, ToolbarGroup, ToolbarSeparator };
