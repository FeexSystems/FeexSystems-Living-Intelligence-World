import { useEffect, useMemo, useState } from "react";
import { HUMANOID_MODEL } from "../../config/humanoid.config";

/**
 * HumanoidAnimationDebug — spec §6.4 diagnostic viewer.
 *
 * Dev-only DOM panel (rendered only when `enabled`) that enumerates every
 * clip inside the active character GLB, plays one clip at a time through
 * the existing `clip` override, and reports per-clip structural warnings:
 * duration, channel count, and whether core bones (head/hands/hips) have
 * tracks. Skeleton pose inspection is delegated to the live 3D stage —
 * this panel owns clip selection and metadata only.
 *
 * Enabled via `?sorlDebug=1` or `import.meta.env.DEV` + `?sorlDebug`.
 */

export interface ClipInfo {
  name: string;
  duration: number;
  channels: number;
  /** Core bones with NO track in this clip. */
  missingCoreBones: string[];
}

const CORE_BONES = ["hips", "head", "hand_L", "hand_R", "upperarm_L", "upperarm_R"];

/** Parse the GLB JSON chunk for animation metadata (no decode needed). */
async function fetchClipInfo(src: string): Promise<ClipInfo[]> {
  const res = await fetch(src);
  const buf = await res.arrayBuffer();
  const dv = new DataView(buf);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(buf.slice(20, 20 + jsonLen)));
  const nodeName = (i: number) => json.nodes?.[i]?.name ?? `node_${i}`;
  return (json.animations ?? []).map((anim: any) => {
    const tracked = new Set(
      anim.channels.map((c: any) => nodeName(c.target.node))
    );
    const maxT = Math.max(
      0,
      ...anim.samplers.map((s: any) => json.accessors[s.input]?.max?.[0] ?? 0)
    );
    return {
      name: anim.name ?? "unnamed",
      duration: +maxT.toFixed(3),
      channels: anim.channels.length,
      missingCoreBones: CORE_BONES.filter((b) => !tracked.has(b)),
    };
  });
}

export function isSorlDebugEnabled(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has("sorlDebug");
}

export function HumanoidAnimationDebug({
  activeClip,
  onSelectClip,
  onResetPose,
}: {
  activeClip: string | null;
  onSelectClip: (clip: string | null) => void;
  onResetPose: () => void;
}) {
  const [clips, setClips] = useState<ClipInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchClipInfo(HUMANOID_MODEL.src)
      .then((list) => {
        if (!cancelled) setClips(list);
      })
      .catch(() => {
        if (!cancelled) setError("GLB_HEADER_PARSE_FAILED");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const sorted = useMemo(
    () => (clips ? [...clips].sort((a, b) => a.name.localeCompare(b.name)) : []),
    [clips]
  );

  return (
    <div
      data-testid="sorl-anim-debug"
      className="absolute left-5 top-24 z-20 w-72 max-h-[70vh] overflow-y-auto border border-white/15 bg-black/80 p-3 font-mono text-[10px] tracking-wider text-white/80 backdrop-blur-md"
    >
      <p className="mb-2 text-[9px] tracking-[0.3em] text-white/50">
        ANIMATION DEBUG // {sorted.length || "…"} CLIPS
      </p>
      {error && <p className="text-white/60">{error}</p>}
      {!clips && !error && <p className="text-white/50">PARSING GLB…</p>}
      <div className="mb-2 flex gap-1">
        <button
          type="button"
          onClick={onResetPose}
          className="border border-white/25 px-2 py-1 text-[9px] hover:bg-white/10"
        >
          NEUTRAL POSE
        </button>
        <button
          type="button"
          onClick={() => onSelectClip(null)}
          className="border border-white/25 px-2 py-1 text-[9px] hover:bg-white/10"
        >
          RELEASE CLIP
        </button>
      </div>
      <ul className="space-y-1">
        {sorted.map((c) => (
          <li key={c.name}>
            <button
              type="button"
              onClick={() => onSelectClip(c.name)}
              aria-pressed={activeClip === c.name}
              className={
                activeClip === c.name
                  ? "w-full border border-white/60 bg-white/15 px-2 py-1 text-left text-white"
                  : "w-full border border-white/10 px-2 py-1 text-left text-white/70 hover:border-white/40"
              }
            >
              <span className="flex justify-between">
                <span>{c.name}</span>
                <span className="text-white/45">{c.duration}s</span>
              </span>
              {c.missingCoreBones.length > 0 && (
                <span className="mt-0.5 block text-[8px] text-amber-300/90">
                  MISSING TRACKS: {c.missingCoreBones.join(",")}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
