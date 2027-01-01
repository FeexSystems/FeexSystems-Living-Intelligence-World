import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { ACTIVE_SCENE_ASSETS } from '../registry/landingAssets';
import { FeexHorizontalLockup } from '../../components/FeexLogo';
import { Effect } from '../effects/EffectGate';

const SURFACES = ['world', 'projects', 'robotics', 'navigator', 'omni', 'evidence'] as const;

export function NavigationOverlay({ activeIndex = 0 }: { activeIndex?: number }) {
  const navigate = useNavigate();
  const [motionPaused, setMotionPaused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleMotion = () => {
    const nextPaused = !motionPaused;
    setMotionPaused(nextPaused);
    document.documentElement.dataset.motionPaused = String(nextPaused);
    window.dispatchEvent(new CustomEvent('feex:motion-toggle', { detail: { paused: nextPaused } }));
  };
  return (
    <div className="fixed inset-0 pointer-events-none z-50 flex flex-col justify-between">
      <div className="pointer-events-auto bg-linear-to-b from-black/80 via-black/45 to-transparent px-6 pt-6 pb-8 sm:px-8 sm:pt-8">
        <div className="flex justify-between items-center gap-3">
          <Link to="/" aria-label="FEEXSYSTEMS Home" className="flex min-h-6 items-center transition-transform hover:scale-105">
            <FeexHorizontalLockup markSize={28} showSubtitle={false} />
          </Link>
          <nav aria-label="Application surfaces" className="hidden items-center gap-5 lg:flex">
            {SURFACES.map((route) => (
              <Effect
                key={route}
                name="scramble-link-button"
                href={`/${route}`}
                text={route.toUpperCase()}
                textColor="#a3a3a3"
                hoverColor="#fafafa"
                showArrow={false}
                showLine={false}
                scrambleDuration={600}
                className="inline-flex min-h-6 items-center font-mono"
                textClassName="font-mono text-[10px] uppercase tracking-widest"
                aria-label={`Open ${route}`}
                onClick={(event: import('react').MouseEvent<HTMLAnchorElement>) => {
                  event.preventDefault();
                  navigate(`/${route}`);
                }}
                fallback={
                  <Link
                    to={`/${route}`}
                    aria-label={`Open ${route}`}
                    className="inline-flex min-h-6 items-center font-mono text-[10px] uppercase tracking-widest text-white/75 hover:text-white focus-visible:outline-solid focus-visible:outline-white"
                  >
                    {route.toUpperCase()}
                  </Link>
                }
              />
            ))}
            <Effect
              name="scramble-link-button"
              href="#pricing"
              text="PRICING"
              textColor="#a3a3a3"
              hoverColor="#fafafa"
              showArrow={false}
              showLine={false}
              scrambleDuration={600}
              className="inline-flex min-h-6 items-center font-mono"
              textClassName="font-mono text-[10px] uppercase tracking-widest"
              aria-label="Pricing tiers"
              onClick={(event: import('react').MouseEvent<HTMLAnchorElement>) => {
                event.preventDefault();
                document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              fallback={
                <a
                  href="#pricing"
                  aria-label="Pricing tiers"
                  onClick={(event) => {
                    event.preventDefault();
                    document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="inline-flex min-h-6 items-center font-mono text-[10px] uppercase tracking-widest text-white/75 hover:text-white focus-visible:outline-solid focus-visible:outline-white"
                >
                  PRICING
                </a>
              }
            />
            <Effect
              name="scramble-link-button"
              href="#architect-origin"
              text="ARCHITECT"
              textColor="#d4d4d4"
              hoverColor="#fafafa"
              showArrow={false}
              showLine={false}
              scrambleDuration={600}
              className="inline-flex min-h-6 items-center font-mono"
              textClassName="font-mono text-[10px] uppercase tracking-widest"
              aria-label="Architect origin"
              fallback={
                <a
                  href="#architect-origin"
                  aria-label="Architect origin"
                  className="inline-flex min-h-6 items-center font-mono text-[10px] uppercase tracking-widest text-white/85 hover:text-white focus-visible:outline-solid focus-visible:outline-white"
                >
                  ARCHITECT
                </a>
              }
            />
          </nav>
          <span className="hidden font-mono text-[10px] tracking-widest text-white/80 sm:block">{String(activeIndex + 1).padStart(2, '0')} / {String(ACTIVE_SCENE_ASSETS.length).padStart(2, '0')} {ACTIVE_SCENE_ASSETS[activeIndex]?.label.toUpperCase()}</span>
          <div className="flex items-center gap-2">
            <Link
              to="/login"
              className="pointer-events-auto hidden min-h-6 whitespace-nowrap items-center px-2.5 py-2 font-mono text-[10px] uppercase tracking-widest text-white/75 transition hover:text-white focus-visible:outline-solid focus-visible:outline-white xl:inline-flex"
            >
              Sign in
            </Link>
            <Link
              to="/register"
              className="pointer-events-auto hidden min-h-6 whitespace-nowrap items-center border border-white/40 bg-white/10 px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-white transition hover:border-white hover:bg-white hover:text-black focus-visible:outline-solid focus-visible:outline-white xl:inline-flex"
            >
              Get started
            </Link>
            <button type="button" aria-pressed={motionPaused} onClick={toggleMotion} className="pointer-events-auto min-h-6 whitespace-nowrap rounded-full border border-white/20 bg-black/40 px-3 py-2 font-mono text-[9px] uppercase tracking-widest text-white/85 hover:text-white backdrop-blur-sm">
              {motionPaused ? 'Resume motion' : 'Pause motion'}
            </button>
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-nav"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white/85 hover:text-white lg:hidden"
            >
              {menuOpen ? <X className="h-4 w-4" aria-hidden="true" /> : <Menu className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav
            id="landing-mobile-nav"
            aria-label="Mobile application surfaces"
            className="mt-4 flex flex-col gap-1 border border-white/15 bg-black/90 p-3 backdrop-blur-xl lg:hidden"
          >
            {SURFACES.map((route) => (
              <Link
                key={route}
                to={`/${route}`}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-9 items-center px-3 font-mono text-[11px] uppercase tracking-widest text-white/85 hover:bg-white/10 hover:text-white"
              >
                {route.toUpperCase()}
              </Link>
            ))}
            <a
              href="#pricing"
              onClick={(event) => {
                event.preventDefault();
                setMenuOpen(false);
                document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="flex min-h-9 items-center px-3 font-mono text-[11px] uppercase tracking-widest text-white/85 hover:bg-white/10 hover:text-white"
            >
              PRICING
            </a>
            <a
              href="#architect-origin"
              onClick={() => setMenuOpen(false)}
              className="flex min-h-9 items-center px-3 font-mono text-[11px] uppercase tracking-widest text-white/85 hover:bg-white/10 hover:text-white"
            >
              ARCHITECT
            </a>
            <div className="mt-2 flex flex-col gap-1 border-t border-white/15 pt-2">
              <Link
                to="/login"
                onClick={() => setMenuOpen(false)}
                className="flex min-h-9 items-center px-3 font-mono text-[11px] uppercase tracking-widest text-white/85 hover:bg-white/10 hover:text-white"
              >
                SIGN IN
              </Link>
              <Link
                to="/register"
                onClick={() => setMenuOpen(false)}
                className="flex min-h-9 items-center justify-center border border-white/40 bg-white px-3 font-mono text-[11px] font-semibold uppercase tracking-widest text-black hover:bg-white/90"
              >
                GET STARTED
              </Link>
            </div>
          </nav>
        )}
      </div>
    </div>
  );
}
