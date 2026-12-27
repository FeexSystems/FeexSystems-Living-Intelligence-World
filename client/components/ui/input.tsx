import * as React from "react";

import { cn } from "@/lib/utils";
import { announceAssertive } from "@/lib/announcements";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  error?: string;
  helperText?: string;
  /** Lowercase HTML spelling of `readOnly`, accepted and normalised. */
  readonly?: boolean;
}

const iconAriaLabel = (icon: React.ReactNode): string =>
  React.isValidElement(icon)
    ? String((icon.props as Record<string, unknown>)["aria-label"] ?? "")
    : "";

const IconSlot = ({ icon }: { icon: React.ReactNode }) => {
  const label = iconAriaLabel(icon);
  return label ? (
    <span role="img" aria-label={label}>{icon}</span>
  ) : (
    <span aria-hidden="true">{icon}</span>
  );
};

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, leftIcon, rightIcon, error, helperText, readonly, id, ...props }, ref) => {
    // `<input readonly>` is valid HTML, but React only honours the camelCase
    // `readOnly` prop and drops the lowercase attribute. Normalise it so either
    // spelling actually locks the field.
    const readOnly = props.readOnly ?? readonly;
    const autoId = React.useId();
    const inputId = id ?? autoId;
    const errorId = `${inputId}-error`;
    const helperId = `${inputId}-helper`;
    const describedBy = [error ? errorId : null, helperText && !error ? helperId : null]
      .filter(Boolean)
      .join(" ") || undefined;

    // Announce validation errors assertively when they appear/change.
    React.useEffect(() => {
      if (error) announceAssertive(error);
    }, [error]);

    return (
      <div className="w-full">
        <div className="relative flex items-center">
          {leftIcon && (
            <div className="absolute left-3 flex items-center justify-center text-muted-foreground">
              <IconSlot icon={leftIcon} />
            </div>
          )}
          <input
            id={inputId}
            type={type}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(
              "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
              leftIcon && "pl-10",
              rightIcon && "pr-10",
              error && "border-red-500 focus-visible:ring-red-500",
              className,
            )}
            ref={ref}
            {...props}
            readOnly={readOnly}
          />
          {rightIcon && (
            <div className="absolute right-3 flex items-center justify-center text-muted-foreground">
              <IconSlot icon={rightIcon} />
            </div>
          )}
        </div>
        {error && (
          <p id={errorId} role="alert" className="mt-1 text-sm text-red-500">{error}</p>
        )}
        {helperText && !error && (
          <p id={helperId} className="mt-1 text-sm text-muted-foreground">{helperText}</p>
        )}
      </div>
    );
  },
);
Input.displayName = "Input";

export { Input };
