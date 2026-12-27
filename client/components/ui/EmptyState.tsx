import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "@/components/ui/button";

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Lucide icon rendered above the heading (decorative — aria-hidden). */
  icon?: LucideIcon;
  /** Primary heading text. */
  title: string;
  /** Optional supporting description. */
  description?: string;
  /** Optional call-to-action rendered as a Button. */
  action?: {
    label: string;
    onClick?: () => void;
    /** Render as a link when provided (takes precedence over onClick). */
    href?: string;
    variant?: ButtonProps["variant"];
    size?: ButtonProps["size"];
  };
}

/**
 * Canonical empty state (ui-ux-design-refinement P6.2.1).
 * Icon + heading + optional description + optional action button.
 * Replaces ad-hoc "No X found" placeholders across dashboard pages.
 */
const EmptyState = React.forwardRef<HTMLDivElement, EmptyStateProps>(
  ({ className, icon: Icon, title, description, action, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-xl border border-white/10 bg-black/40 p-12 text-center font-mono",
        className,
      )}
      {...props}
    >
      {Icon && <Icon className="h-10 w-10 text-zinc-300" aria-hidden="true" />}
      <p className="text-sm font-medium text-white">{title}</p>
      {description && <p className="max-w-md text-xs text-zinc-400">{description}</p>}
      {action &&
        (action.href ? (
          <Button asChild variant={action.variant} size={action.size}>
            <a href={action.href}>{action.label}</a>
          </Button>
        ) : (
          <Button
            variant={action.variant}
            size={action.size}
            onClick={action.onClick}
            className="font-mono text-[10px] bg-white text-black hover:bg-zinc-200"
          >
            {action.label}
          </Button>
        ))}
    </div>
  ),
);
EmptyState.displayName = "EmptyState";

export { EmptyState };
