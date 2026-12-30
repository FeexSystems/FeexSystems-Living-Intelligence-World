import type { ReactNode } from "react";

export interface NoirStatusBarProps {
  /** Left-side status message or node (defaults to "Ready · FEEX WORLD · Living Intelligence Platform"). */
  left?: ReactNode;
  /** Right-side metadata pills or text. */
  right?: ReactNode;
  /** Semantic tone for the leading 6px status indicator dot. */
  tone?: "ok" | "warn" | "error" | "idle";
}

const DOT_CLASS: Record<NonNullable<NoirStatusBarProps["tone"]>, string> = {
  ok: "bg-emerald-400",
  warn: "bg-amber-400",
  error: "bg-red-400",
  idle: "bg-white/40",
};

export function NoirStatusBar({ left, right, tone = "ok" }: NoirStatusBarProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="h-6 shrink-0 flex items-center justify-between gap-4 px-3 bg-[#050505] border-t border-white/[0.08] font-mono text-[10px] text-white/55 select-none overflow-hidden"
    >
      <div className="flex items-center gap-2 min-w-0 truncate">
        <span className={`size-1.5 rounded-full shrink-0 ${DOT_CLASS[tone]}`} aria-hidden="true" />
        <span className="truncate">
          {left ?? "Ready · FEEX WORLD · Living Intelligence Platform"}
        </span>
      </div>
      {right ? (
        <div className="flex items-center gap-3 shrink-0 text-white/50">{right}</div>
      ) : (
        <span className="hidden sm:inline shrink-0 text-white/45">MONOCHROME NOIR</span>
      )}
    </div>
  );
}
