import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { NoirTopbar } from "./NoirTopbar";
import { NoirStatusBar, type NoirStatusBarProps } from "./NoirStatusBar";

export interface NoirAppShellProps {
  /** Compact uppercase surface label shown in the topbar. */
  surface: string;
  /** Optional inline controls placed inside the topbar center slot. */
  topbarCenter?: ReactNode;
  /** Optional status bar left label. */
  statusLeft?: ReactNode;
  /** Optional status bar right metadata. */
  statusRight?: ReactNode;
  /** Semantic tone for the status bar indicator dot. */
  statusTone?: NoirStatusBarProps["tone"];
  /** Lock shell to viewport height (`h-dvh overflow-hidden`) for IDE/workbench pages. */
  fullHeight?: boolean;
  /** Extra classes for the outer wrapper div. */
  className?: string;
  children: ReactNode;
}

/**
 * Shared modern-classic Noir Monochromatic (#000000) application shell.
 * Uses a `<div>` root (never `<main>`) so routes remain safely nested inside
 * App.tsx's single `#main-content` `role="main"` landmark.
 */
export function NoirAppShell({
  surface,
  topbarCenter,
  statusLeft,
  statusRight,
  statusTone = "ok",
  fullHeight = false,
  className,
  children,
}: NoirAppShellProps) {
  return (
    <div
      className={cn(
        "noir-workbench flex w-full flex-col bg-[#000000] text-white antialiased selection:bg-white selection:text-black",
        fullHeight ? "h-dvh overflow-hidden" : "min-h-dvh",
        className
      )}
    >
      <NoirTopbar surface={surface} centerSlot={topbarCenter} />
      <div className={cn("flex-1 flex flex-col min-w-0", fullHeight && "min-h-0 overflow-hidden")}>
        {children}
      </div>
      <NoirStatusBar left={statusLeft} right={statusRight} tone={statusTone} />
    </div>
  );
}
