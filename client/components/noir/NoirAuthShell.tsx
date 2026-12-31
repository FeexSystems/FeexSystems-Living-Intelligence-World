import type { ReactNode } from "react";
import { AuthNav } from "@/components/navigation";
import { NoirStatusBar } from "./NoirStatusBar";

export interface NoirAuthShellProps {
  /** Compact uppercase surface label shown in the status bar (e.g. "SIGN IN"). */
  surface: string;
  /** Optional override for the left status bar message. */
  statusLeft?: ReactNode;
  /** Optional override for the right status bar metadata. */
  statusRight?: ReactNode;
  children: ReactNode;
}

/**
 * Pure Noir Monochromatic (#000000) shell for guest-only authentication routes
 * (/login, /register, /forgot-password, /reset-password, /verify-email).
 * Uses a `<div>` root and `role="region"` AuthNav to avoid nested landmarks
 * inside App.tsx's single `#main-content` `role="main"` wrapper.
 */
export function NoirAuthShell({
  surface,
  statusLeft,
  statusRight,
  children,
}: NoirAuthShellProps) {
  return (
    <div className="noir-workbench min-h-dvh w-full flex flex-col bg-[#000000] text-white antialiased selection:bg-white selection:text-black">
      <AuthNav />
      <div className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-md rounded-[6px] border border-white/[0.12] bg-[#0a0a0a]">
          {children}
        </div>
      </div>
      <NoirStatusBar
        left={statusLeft ?? `Authentication · ${surface}`}
        right={statusRight ?? "TLS · Zero-Trust Session"}
        tone="ok"
      />
    </div>
  );
}
