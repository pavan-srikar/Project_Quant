import * as React from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: React.ReactNode;
  message: React.ReactNode;
}

const EmptyState = React.forwardRef<HTMLDivElement, EmptyStateProps>(
  ({ className, icon, message, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex h-full w-full flex-col items-center justify-center gap-1.5 p-4 text-center text-xs text-muted-foreground",
        className,
      )}
      {...props}
    >
      {icon ? <span className="text-muted-foreground/70 [&_svg]:size-5">{icon}</span> : null}
      <span>{message}</span>
    </div>
  ),
);
EmptyState.displayName = "EmptyState";

export { EmptyState };
