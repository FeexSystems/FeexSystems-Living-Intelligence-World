import { Link } from "react-router-dom";
import { ArrowLeft, Compass, Globe, Layers } from "lucide-react";

const SURFACES = [
  { href: "/projects", label: "Projects", icon: Layers },
  { href: "/navigator", label: "Navigator", icon: Compass },
  { href: "/world", label: "World", icon: Globe },
];

/**
 * Shared top navigation for the guest-only auth surfaces (login, register,
 * password reset, email verification).
 *
 * Gives every auth screen an "enter" path (brand + public surfaces) and a
 * "return" path back to the public landing experience, so guests are never
 * stranded on an auth form.
 */
export function AuthNav() {
  return (
    <div
      role="region"
      aria-label="Authentication navigation"
      className="sticky top-0 z-40 shrink-0 border-b border-white/[0.08] bg-[#050505]"
    >
      <div className="mx-auto flex h-11 max-w-6xl items-center justify-between px-4 font-mono sm:px-6">
        <Link to="/" className="group inline-flex items-center gap-2.5" aria-label="FEEXSYSTEMS home">
          <img src="/media/brand/Feexsystems_horizontal_banner_logo_transparent.webp" alt="FeexSystems" className="h-6 w-auto object-contain transition-opacity group-hover:opacity-90" />
        </Link>

        <nav aria-label="Public surfaces" className="flex items-center gap-1">
          {SURFACES.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              to={href}
              className="hidden items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-[11px] uppercase tracking-wider text-white/60 transition-colors hover:bg-white/[0.05] hover:text-white sm:inline-flex"
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
            </Link>
          ))}
          <Link
            to="/"
            className="ml-1 inline-flex items-center gap-1.5 rounded-[5px] border border-white/[0.16] bg-[#111111] px-2.5 py-1 text-[11px] uppercase tracking-wider text-white/80 transition-colors hover:border-white/30 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Home</span>
          </Link>
        </nav>
      </div>
    </div>
  );
}

export default AuthNav;
