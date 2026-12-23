/* eslint-disable react-refresh/only-export-components */
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const iconButtonVariants = cva(
  "inline-flex items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        ghost: "text-muted-foreground hover:bg-accent-soft hover:text-foreground",
        outline:
          "border border-border bg-panel text-muted-foreground hover:bg-accent-soft hover:text-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:bg-surface-hover",
        destructive: "text-muted-foreground hover:bg-destructive/15 hover:text-destructive",
      },
      size: {
        sm: "h-6 w-6",
        md: "h-7 w-7",
        lg: "h-8 w-8",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "md",
    },
  },
);

export interface IconButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof iconButtonVariants> {
  active?: boolean;
}

const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, variant, size, active = false, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      data-active={active ? "true" : undefined}
      className={cn(
        iconButtonVariants({ variant, size }),
        active && "bg-accent-soft text-accent",
        className,
      )}
      {...props}
    />
  ),
);
IconButton.displayName = "IconButton";

export { IconButton, iconButtonVariants };
