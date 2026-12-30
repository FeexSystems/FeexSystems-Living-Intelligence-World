import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";
import { FeexHorizontalLockup } from "@/components/FeexLogo";

const PRIMARY_LINKS = [
  { label: "World", href: "/world" },
  { label: "Omni", href: "/omni" },
  { label: "Navigator", href: "/navigator" },
  { label: "Projects", href: "/projects" },
  { label: "Evidence", href: "/evidence" },
] as const;

export interface NoirTopbarProps {
  /** Compact uppercase surface identifier next to the brand lockup (e.g. "OMNI"). */
  surface?: string;
  /** Optional inline controls slot (used by /omni for project/branch/executor bar). */
  centerSlot?: ReactNode;
}

/**
 * 44px monochromatic topbar rendered as `role="region"` rather than `<header>`
 * so routes rendered inside App.tsx's `role="main"` wrapper do not create nested
 * banner landmarks.
 */
export function NoirTopbar({ surface, centerSlot }: NoirTopbarProps) {
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, isLoggedIn } = useAuthStore();
  const authenticated = isLoggedIn ? isLoggedIn() : Boolean(user);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div
      role="region"
      aria-label="Workspace navigation bar"
      className="relative z-40 shrink-0 bg-[#050505] border-b border-white/[0.08]"
    >
      <div className="flex h-11 items-center gap-3 px-3 sm:px-4">
        {/* Left: brand + surface label */}
        <div className="flex items-center gap-2.5 shrink-0">
          <Link
            to="/"
            aria-label="FEEXSYSTEMS Home"
            className="flex items-center gap-2 text-white hover:opacity-90 transition-opacity"
          >
            <FeexHorizontalLockup markSize={20} showSubtitle={false} />
          </Link>
          {surface && (
            <>
              <span className="h-3.5 w-px bg-white/15" aria-hidden="true" />
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-white/75">
                {surface}
              </span>
            </>
          )}
        </div>

        {/* Center slot: workspace controls on desktop */}
        {centerSlot ? (
          <div className="hidden lg:flex flex-1 min-w-0 items-center justify-start px-2 overflow-hidden">
            {centerSlot}
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {/* Right: primary navigation links + account entry */}
        <div className="ml-auto flex items-center gap-2 shrink-0">
          <nav aria-label="Primary surfaces" className="hidden md:flex items-center gap-1">
            {PRIMARY_LINKS.map((link) => {
              const active = isActive(link.href);
              return (
                <Link
                  key={link.href}
                  to={link.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "px-2.5 py-1 text-[11px] font-medium tracking-wide rounded-[5px] border transition-colors whitespace-nowrap",
                    active
                      ? "bg-white/[0.08] text-white border-white/20"
                      : "border-transparent text-white/60 hover:text-white hover:bg-white/[0.04]"
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <span className="hidden md:block h-3.5 w-px bg-white/10" aria-hidden="true" />

          <Link
            to={authenticated ? "/dashboard" : "/login"}
            className={cn(
              "hidden sm:inline-flex items-center px-2.5 py-1 text-[11px] font-medium rounded-[5px] border transition-colors whitespace-nowrap",
              authenticated
                ? "border-white/15 text-white/80 hover:bg-white/[0.06] hover:text-white"
                : "border-white bg-white text-black hover:bg-white/90"
            )}
          >
            {authenticated ? "Dashboard" : "Sign in"}
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((open) => !open)}
            aria-expanded={mobileOpen}
            aria-controls="noir-mobile-nav"
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] border border-white/15 text-white/80 hover:bg-white/[0.06] hover:text-white md:hidden"
          >
            {mobileOpen ? <X size={15} aria-hidden="true" /> : <Menu size={15} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Compact secondary row for centerSlot controls on < lg viewports */}
      {centerSlot && (
        <div className="flex lg:hidden items-center gap-2 border-t border-white/[0.06] px-3 py-1.5 overflow-x-auto bg-[#070707]">
          {centerSlot}
        </div>
      )}

      {/* Mobile navigation drawer */}
      {mobileOpen && (
        <nav
          id="noir-mobile-nav"
          aria-label="Mobile primary surfaces"
          className="flex flex-col gap-1 border-t border-white/[0.08] bg-[#0a0a0a] px-3 py-2 md:hidden"
        >
          {PRIMARY_LINKS.map((link) => {
            const active = isActive(link.href);
            return (
              <Link
                key={link.href}
                to={link.href}
                onClick={() => setMobileOpen(false)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center px-3 text-xs font-medium rounded-[5px] border transition-colors",
                  active
                    ? "bg-white/[0.08] text-white border-white/20"
                    : "border-transparent text-white/70 hover:bg-white/[0.05] hover:text-white"
                )}
              >
                {link.label}
              </Link>
            );
          })}
          <Link
            to={authenticated ? "/dashboard" : "/login"}
            onClick={() => setMobileOpen(false)}
            className="mt-1 flex h-9 items-center justify-center rounded-[5px] bg-white text-black text-xs font-semibold hover:bg-white/90"
          >
            {authenticated ? "Dashboard" : "Sign in"}
          </Link>
        </nav>
      )}
    </div>
  );
}
