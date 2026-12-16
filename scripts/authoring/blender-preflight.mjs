/**
 * blender-preflight.mjs — version-pinned Blender binary check for the
 * feex-sorl-env-assets authoring pipeline (spec task 1.6).
 *
 * The pipeline is reproducible ONLY against the pinned Blender 5.3.1
 * binary; there is deliberately no floating system-Blender fallback.
 * (4.5.3 LTS was the original pin but crashes loading these donors —
 * verified 2026-12-15: EXCEPTION_ACCESS_VIOLATION on file read.)
 */

import { execFileSync } from "node:child_process";

export const BLENDER_BIN =
  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe";
export const REQUIRED_MAJOR_MINOR = "5.3";

/**
 * Parse `blender -b --version` stdout. Returns the "X.Y" version or null.
 * @param {string} out
 * @returns {string | null}
 */
export function parseBlenderVersion(out) {
  const m = String(out).match(/Blender\s+(\d+\.\d+(?:\.\d+)?)/);
  return m ? m[1] : null;
}

/**
 * @returns {{ ok: true, version: string } | { ok: false, error: string }}
 */
export function preflightBlender(bin = BLENDER_BIN) {
  let out;
  try {
    out = execFileSync(bin, ["-b", "--version"], {
      encoding: "utf8",
      timeout: 30000,
      windowsHide: true,
    });
  } catch (err) {
    return {
      ok: false,
      error: `Blender binary not runnable at ${bin}: ${err.message}. Install portable Blender ${REQUIRED_MAJOR_MINOR} LTS or restore the pinned path.`,
    };
  }
  const version = parseBlenderVersion(out);
  if (!version) {
    return { ok: false, error: `Could not parse Blender version from: ${out.slice(0, 200)}` };
  }
  if (!version.startsWith(REQUIRED_MAJOR_MINOR)) {
    return {
      ok: false,
      error: `Blender ${version} found at ${bin}; pipeline requires ${REQUIRED_MAJOR_MINOR}.x LTS (version-pinned reproducibility, spec Req 8.2).`,
    };
  }
  return { ok: true, version: out.split("\n")[0].trim() };
}

if (process.argv[1] && process.argv[1].endsWith("blender-preflight.mjs")) {
  const r = preflightBlender();
  if (r.ok) {
    console.log(`blender preflight OK: ${r.version}`);
  } else {
    console.error(`blender preflight FAILED: ${r.error}`);
    process.exit(1);
  }
}
