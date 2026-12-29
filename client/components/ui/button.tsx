import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-300 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 backdrop-blur-xl border overflow-hidden relative group before:absolute before:inset-0 before:-z-10 before:-translate-x-full hover:before:translate-x-full before:transition-transform before:duration-1000 before:bg-linear-to-r before:from-transparent before:via-white/20 before:to-transparent",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground hover:bg-primary/90 dark:bg-white/20 dark:text-white dark:border-white/40 dark:shadow-[0_0_20px_rgba(255,255,255,0.25)] dark:hover:bg-white/30 dark:hover:border-white/60 dark:hover:shadow-[0_0_30px_rgba(255,255,255,0.5)] dark:hover:-translate-y-0.5",
        destructive:
          "border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/20 dark:bg-red-500/30 dark:text-white dark:border-red-500/50 dark:hover:bg-red-500/50 dark:hover:border-red-400/80 dark:shadow-[0_0_20px_rgba(239,68,68,0.4)] dark:hover:shadow-[0_0_30px_rgba(239,68,68,0.7)] dark:hover:-translate-y-0.5",
        outline:
          "border-border bg-transparent text-foreground hover:bg-accent hover:text-accent-foreground dark:border-white/40 dark:bg-white/5 dark:text-white dark:hover:bg-white/20 dark:hover:border-white/60 dark:shadow-[0_0_15px_rgba(255,255,255,0.1)] dark:hover:shadow-[0_0_25px_rgba(255,255,255,0.4)] dark:hover:-translate-y-0.5",
        secondary:
          "border-border bg-secondary text-secondary-foreground hover:bg-secondary/80 dark:bg-indigo-500/20 dark:text-indigo-100 dark:border-indigo-400/40 dark:hover:bg-indigo-500/40 dark:hover:border-indigo-400/70 dark:shadow-[0_0_20px_rgba(99,102,241,0.3)] dark:hover:shadow-[0_0_30px_rgba(99,102,241,0.6)] dark:hover:-translate-y-0.5",
        ghost:
          "border-transparent bg-transparent text-foreground hover:bg-accent hover:text-accent-foreground dark:border-transparent dark:bg-transparent dark:text-white/90 dark:hover:bg-white/20 dark:hover:text-white dark:hover:shadow-[0_0_15px_rgba(255,255,255,0.3)]",
        link:
          "border-transparent bg-transparent text-primary underline-offset-4 hover:underline shadow-none dark:text-white dark:hover:text-blue-300 dark:hover:shadow-[0_0_15px_rgba(255,255,255,0.3)]",
        // HUD dossier CTA — canonical replacement for the `.btn-dossier`
        // CSS class (ui-ux-design-refinement P3.1). Rajdhani + cyan phosphor.
        dossier:
          "font-['Rajdhani','Google_Sans',sans-serif] text-xs font-semibold uppercase tracking-[0.14em] text-[#00f5d4] bg-[rgba(0,20,28,0.75)] border-[rgba(0,245,212,0.45)] rounded-[2px] hover:text-[#031014] hover:bg-[#00f5d4] hover:border-[#00f5d4] hover:shadow-[0_0_24px_rgba(0,245,212,0.35)]",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-md px-3",
        lg: "h-11 rounded-md px-8",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
  VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, isLoading, leftIcon, rightIcon, children, disabled, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";

    if (asChild) {
      return (
        <Comp
          className={cn(buttonVariants({ variant, size, className }))}
          ref={ref}
          disabled={isLoading || disabled}
          {...props}
        >
          {children}
        </Comp>
      );
    }

    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={isLoading || disabled}
        aria-busy={isLoading || undefined}
        {...props}
      >
        {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
        {!isLoading && leftIcon && <span className="mr-2">{leftIcon}</span>}
        {children}
        {!isLoading && rightIcon && <span className="ml-2">{rightIcon}</span>}
      </Comp>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
