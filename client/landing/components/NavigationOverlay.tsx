import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ShieldCheck, Command, Globe2, Search } from 'lucide-react';
import { ACTIVE_SCENE_ASSETS } from '../registry/landingAssets';
import { FeexHorizontalLockup } from '../../components/FeexLogo';
import { Effect } from '../effects/EffectGate';

const SURFACES = ['world', 'navigator', 'omni', 'evidence'] as const;

export function NavigationOverlay({ activeIndex = 0 }: { activeIndex?: number }) {
  const navigate = useNavigate();
  const [motionPaused, setMotionPaused] = useState(false);
  const toggleMotion = () => {
    const nextPaused = !motionPaused;
    setMotionPaused(nextPaused);
    document.documentElement.dataset.motionPaused = String(nextPaused);
    window.dispatchEvent(new CustomEvent('feex:motion-toggle', { detail: { paused: nextPaused } }));
  };
  return (
    <div className="fixed inset-0 pointer-events-none z-50 flex flex-col justify-between">
      <div className="flex justify-between items-center pointer-events-auto bg-linear-to-b from-black/80 via-black/45 to-transparent px-6 pt-6 pb-8 sm:px-8 sm:pt-8">
        <Link to="/" aria-label="FEEXSYSTEMS Home" className="flex items-center transition-transform hover:scale-105">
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
              className="font-mono"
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
                  className="font-mono text-[10px] uppercase tracking-widest text-white/75 hover:text-white focus-visible:outline-solid focus-visible:outline-white"
                >
                  {route.toUpperCase()}
                </Link>
              }
            />
          ))}
          <a
            href="#architect-origin"
            aria-label="Architect origin"
            className="font-mono text-[10px] uppercase tracking-widest text-white/85 hover:text-white focus-visible:outline-solid focus-visible:outline-white"
          >
            ARCHITECT
          </a>
        </nav>
        <span className="hidden font-mono text-[10px] tracking-widest text-white/80 sm:block">{String(activeIndex + 1).padStart(2, '0')} / {String(ACTIVE_SCENE_ASSETS.length).padStart(2, '0')} {ACTIVE_SCENE_ASSETS[activeIndex]?.label.toUpperCase()}</span>
        <button type="button" onClick={toggleMotion} aria-pressed={motionPaused} className="pointer-events-auto rounded-full border border-white/20 bg-black/40 px-3 py-2 font-mono text-[9px] uppercase tracking-widest text-white/85 hover:text-white backdrop-blur-sm">
          {motionPaused ? 'Resume motion' : 'Pause motion'}
        </button>
      </div>

      <div className="sr-only">
        <div className="flex flex-col gap-2">
          <div className="font-mono text-[9px] uppercase tracking-[.25em] text-white/50">EXPLORE SURFACES</div>
          <div className="flex gap-2 mt-2">
            <Link to="/world" aria-label="Explore World Model" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/50 text-white/50 hover:text-white hover:border-white/30 backdrop-blur-md transition-all"><Globe2 className="w-4 h-4" aria-hidden="true" /></Link>
            <Link to="/navigator" aria-label="Open Navigator" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/50 text-white/50 hover:text-white hover:border-white/30 backdrop-blur-md transition-all"><Search className="w-4 h-4" aria-hidden="true" /></Link>
            <Link to="/omni" aria-label="Open Omni Command" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/50 text-white/50 hover:text-white hover:border-white/30 backdrop-blur-md transition-all"><Command className="w-4 h-4" aria-hidden="true" /></Link>
            <Link to="/evidence" aria-label="View Evidence Ledger" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/50 text-white/50 hover:text-white hover:border-white/30 backdrop-blur-md transition-all"><ShieldCheck className="w-4 h-4" aria-hidden="true" /></Link>
          </div>
        </div>
      </div>
    </div>
  );
}
