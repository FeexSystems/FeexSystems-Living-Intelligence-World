#!/usr/bin/env node
/**
 * mine-feex-sorl-assets.mjs
 *
 * Dependency-free inventory + provenance miner for the FEEX-SORL humanoid
 * avatar and laboratory. Reads the registries in client/lib/lab/*.ts and the
 * GLB JSON chunks under public/models, then emits one machine-readable
 * inventory:
 *
 *   - every character and zone-prop GLB: bytes, sha256, generator,
 *     extensions, mesh/material counts, joints, clips, morph targets
 *   - declared-vs-actual digest reconciliation against LAB_ASSET_SHA256
 *   - the character clip gate re-evaluated under BOTH semantics:
 *       strict    — prim.extras.targetNames only, PascalCase (today's script)
 *       corrected — mesh.extras + prim.extras, case-insensitive names
 *
 * Usage:
 *   node scripts/mine-feex-sorl-assets.mjs [out.json]
 *   node scripts/mine-feex-sorl-assets.mjs --check [out.json]
 *
 * `--check` writes nothing: it recomputes the inventory and fails (exit 1) if
 * the committed inventory is missing or stale, which makes the miner usable as
 * a gate (`npm run verify:feex-sorl`) instead of a generator.
 *
 * Exit 0 = inventory written (or up to date, in --check mode). Exit 1 = a
 * declared digest/file mismatch, an incomplete registry parse, or (in --check
 * mode) a stale/missing inventory.
 *
 * Registry parsing is text-based, so it can under-match if a registry is
 * reformatted. Every parser therefore also counts declaration anchors in the
 * source and compares them with the records it actually produced; a shortfall
 * is a hard failure (exit 1), never a silently smaller inventory.
 * Facts only: this tool does not approve art, activate assets, or assert that
 * an "active" flag is correct.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";

const ROOT = resolve(process.cwd());
const MANIFEST_TS = join(ROOT, "client/lib/lab/lab-manifest.ts");
const ARGS = process.argv.slice(2);
const CHECK = ARGS.includes("--check");
const OUT = resolve(
  ARGS.find((a) => !a.startsWith("--")) ?? join(ROOT, "docs/assets/feex-sorl/mined-inventory.json"),
);

/** Contract requirements — mirrors scripts/verify-feex-humanoid-clips.mjs. */
const REQUIRED_CLIPS = [
  "Idle", "Aware", "Listen", "Think", "Acknowledge", "Explain",
  "Inspect", "Point", "Walk", "Speak", "Unavailable",
];
const REQUIRED_MORPHS = [
  "EyeBlinkLeft", "EyeBlinkRight", "JawOpen",
  "MouthSmileLeft", "MouthSmileRight",
  "BrowInnerUp", "BrowDownLeft", "BrowDownRight",
  "EyeLookUpLeft", "EyeLookDownLeft",
  "EyeLookUpRight", "EyeLookDownRight",
];

// ---------------------------------------------------------------------------
// GLB reading
// ---------------------------------------------------------------------------

function parseGlbJson(path) {
  const buf = readFileSync(path);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
    throw new Error(`not a GLB (bad magic): ${path}`);
  }
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) {
    throw new Error(`first chunk is not JSON: ${path}`);
  }
  return JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
}

/** Morph target names, wherever the exporter chose to write them. */
function morphNames(gltf) {
  const names = new Set();
  let targetCount = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const n of mesh.extras?.targetNames ?? []) names.add(n);
    for (const prim of mesh.primitives ?? []) {
      for (const n of prim.extras?.targetNames ?? []) names.add(n);
      targetCount += (prim.targets ?? []).length;
    }
  }
  return { names, targetCount };
}

function inspectGlb(absPath) {
  const bytes = statSync(absPath).size;
  const sha256 = createHash("sha256").update(readFileSync(absPath)).digest("hex");
  let gltf;
  try {
    gltf = parseGlbJson(absPath);
  } catch (err) {
    return { bytes, sha256, error: err.message };
  }
  const { names, targetCount } = morphNames(gltf);
  const animations = (gltf.animations ?? []).map((a) => a.name).filter(Boolean);
  const clipNames = new Set(animations);
  const morphList = [...names];
  const morphSet = names;

  const strictMissingMorphs = REQUIRED_MORPHS.filter((m) => !morphSet.has(m));
  const foldedMorphs = new Set(morphList.map((m) => m.toLowerCase()));
  const correctedMissingMorphs = REQUIRED_MORPHS.filter(
    (m) => !foldedMorphs.has(m.toLowerCase()),
  );
  const missingClips = REQUIRED_CLIPS.filter((c) => !clipNames.has(c));

  return {
    bytes,
    sha256,
    generator: gltf.asset?.generator ?? null,
    extensions: gltf.extensionsUsed ?? [],
    meshes: (gltf.meshes ?? []).length,
    materials: (gltf.materials ?? []).length,
    textures: (gltf.textures ?? []).length,
    skins: (gltf.skins ?? []).length,
    joints: gltf.skins?.[0]?.joints?.length ?? 0,
    animations,
    clipCount: animations.length,
    morphTargetCount: targetCount,
    morphNames: morphList,
    morphNameConvention:
      morphList.length === 0
        ? "none"
        : morphList.every((n) => /^[a-z]/.test(n))
          ? "camelCase"
          : "PascalCase",
    gate: {
      clips: { required: REQUIRED_CLIPS.length, present: REQUIRED_CLIPS.length - missingClips.length, missing: missingClips },
      morphsStrict: { missing: strictMissingMorphs, pass: strictMissingMorphs.length === 0 },
      morphsCorrected: { missing: correctedMissingMorphs, pass: correctedMissingMorphs.length === 0 },
    },
  };
}

// ---------------------------------------------------------------------------
// Registry parsing (TS literals read as text — no transpiler dependency)
// ---------------------------------------------------------------------------

function block(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  if (start < 0) return "";
  const end = source.indexOf(endMarker, start + startMarker.length);
  return source.slice(start, end < 0 ? undefined : end);
}

/**
 * A parser is only trustworthy if it saw every declaration. Compare the count
 * of declaration anchors in the source section against the count of records
 * the parser emitted; any shortfall (or a missing section) is recorded.
 */
function auditParse(problems, name, section, anchorRe, parsedCount) {
  if (!section) {
    problems.push({ registry: name, problem: "section not found in lab-manifest.ts" });
    return;
  }
  const anchors = [...section.matchAll(anchorRe)].length;
  if (anchors !== parsedCount) {
    problems.push({
      registry: name,
      problem: "parsed record count does not match declarations",
      declarations: anchors,
      parsed: parsedCount,
      shortfall: anchors - parsedCount,
    });
  }
}

function parseDigests(source) {
  const map = {};
  const section = block(source, "export const LAB_ASSET_SHA256", "\n};");
  for (const m of section.matchAll(/"([^"]+)":\s*"([0-9a-f]{64})"/g)) {
    map[m[1]] = m[2];
  }
  return map;
}

function parseCharacterAssets(source) {
  const section = block(source, "export const LAB_CHARACTER_ASSETS", "\nexport const LAB_ASSETS");
  const out = [];
  const re =
    /id:\s*"([^"]+)"[\s\S]{0,400}?src:\s*"([^"]+)"[\s\S]{0,200}?kind:\s*"([^"]+)"[\s\S]{0,80}?active:\s*(true|false)/g;
  for (const m of section.matchAll(re)) {
    out.push({ id: m[1], src: m[2], kind: m[3], active: m[4] === "true" });
  }
  return out;
}

function parseAssetFiles(source) {
  const section = block(source, "export const LAB_ASSET_FILES", "\n};");
  const out = [];
  const re =
    /"([a-z0-9-]+)":\s*\{\s*src:\s*"(\/models\/[^"]+\.glb)",\s*targetSize:\s*([\d.]+)[^}]*\}/g;
  for (const m of section.matchAll(re)) {
    out.push({ id: m[1], src: m[2], targetSize: Number(m[3]) });
  }
  return out;
}

function parseZoneAssets(source) {
  const section = block(source, "export const LAB_ZONE_ASSETS", "\n};");
  const out = {};
  // Values are either an asset id string or `null` (retired binding).
  for (const m of section.matchAll(/"([a-z-]+)":\s*(?:"([a-z0-9-]+)"|(null))/g)) {
    out[m[1]] = m[2] ?? null;
  }
  return out;
}

function parseEvidenceEntries(source) {
  const section = block(source, "export const LAB_ASSETS", "\nexport const LAB_ZONE_ASSETS");
  const out = [];
  const re = /\n {2}([a-z_]+): \{[\s\S]*?\n {4}id: "([^"]+)",[\s\S]*?\n {4}src: ([^\n]+),/g;
  for (const m of section.matchAll(re)) {
    const raw = m[3].trim();
    const literal = /^"(.*)"$/.exec(raw);
    out.push({
      key: m[1],
      id: m[2],
      // `src` is either a string literal, null, or a computed expression.
      src: literal ? literal[1] : raw === "null" ? null : `computed: ${raw}`,
    });
  }
  return out;
}

/** Zone-prop placements from LAB_ZONE_PROPS: which prop sits where, how often. */
function parsePlacements(source) {
  const section = block(source, "export const LAB_ZONE_PROPS", "\n};");
  const out = [];
  // Iterate zone-by-zone so each placement keeps its zone id.
  const zoneHeads = [...section.matchAll(/\n {2}"([a-z-]+)": \[/g)];
  for (let i = 0; i < zoneHeads.length; i++) {
    const zoneId = zoneHeads[i][1];
    const from = zoneHeads[i].index + zoneHeads[i][0].length;
    const to = i + 1 < zoneHeads.length ? zoneHeads[i + 1].index : section.length;
    const body = section.slice(from, to);
    const entries = [...body.matchAll(/asset:\s*"([a-z0-9-]+)"/g)];
    entries.forEach((m, index) => {
      out.push({ asset: m[1], zone: zoneId, index });
    });
  }
  return out;
}

function walkGlbs(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) walkGlbs(p, out);
    else if (extname(entry).toLowerCase() === ".glb") out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------

const manifestSource = readFileSync(MANIFEST_TS, "utf8");
const digests = parseDigests(manifestSource);
const characterAssets = parseCharacterAssets(manifestSource);
const assetFiles = parseAssetFiles(manifestSource);
const zoneAssets = parseZoneAssets(manifestSource);
const evidenceEntries = parseEvidenceEntries(manifestSource);
const placements = parsePlacements(manifestSource);

const parseProblems = [];
auditParse(
  parseProblems,
  "LAB_ASSET_SHA256",
  block(manifestSource, "export const LAB_ASSET_SHA256", "\n};"),
  /^\s*"[^"]+":/gm,
  Object.keys(digests).length,
);
auditParse(
  parseProblems,
  "LAB_CHARACTER_ASSETS",
  block(manifestSource, "export const LAB_CHARACTER_ASSETS", "\nexport const LAB_ASSETS"),
  /\bactive:\s*(?:true|false)/g,
  characterAssets.length,
);
auditParse(
  parseProblems,
  "LAB_ASSET_FILES",
  block(manifestSource, "export const LAB_ASSET_FILES", "\n};"),
  /^\s*"[a-z0-9-]+":\s*\{/gm,
  assetFiles.length,
);
auditParse(
  parseProblems,
  "LAB_ZONE_ASSETS",
  block(manifestSource, "export const LAB_ZONE_ASSETS", "\n};"),
  /^\s*"[a-z-]+":\s*(?:"[a-z0-9-]+"|null),/gm,
  Object.keys(zoneAssets).length,
);
auditParse(
  parseProblems,
  "LAB_ASSETS",
  block(manifestSource, "export const LAB_ASSETS", "\nexport const LAB_ZONE_ASSETS"),
  /^\s*[a-z_]+:\s*\{/gm,
  evidenceEntries.length,
);
auditParse(
  parseProblems,
  "LAB_ZONE_PROPS",
  block(manifestSource, "export const LAB_ZONE_PROPS", "\n};"),
  /asset:\s*"[a-z0-9-]+"/g,
  placements.length,
);

/**
 * Dormant candidates whose canonical bytes live outside public/ until the
 * activation review promotes them (spec feex-sorl-avatar-v2: promotion =
 * copy bytes unchanged into public/ + flip `active`). When the declared
 * /models/ src is absent, the digest is verified against this repo path
 * instead — the entry is recorded `promotedToPublic: false`, NOT a
 * mismatch, as long as the canonical file exists and its sha256 matches.
 */
const DORMANT_CANONICAL_PATHS = {
  // feex-character-avatarsdk-v2 was promoted to public/ 2026-12-14 —
  // intentionally empty; the mechanism remains for future dormant
  // candidates whose canonical bytes live under assets/ pre-promotion.
};

const mismatch = [];
function inspectDeclared(id, src) {
  const abs = join(ROOT, "public", src.replace(/^\//, ""));
  // Digests are keyed by GLB filename, not registry id (the AvatarSDK
  // character's id is `feex-character-avatarsdk`, its file
  // `feex-character-avatarsdk-animated.glb`).
  const digestKey = basename(src).replace(/\.glb$/i, "");
  const declaredFor = digests[digestKey] ?? digests[id] ?? null;
  if (!existsSync(abs)) {
    const canonicalRel = DORMANT_CANONICAL_PATHS[id];
    const canonicalAbs = canonicalRel ? join(ROOT, canonicalRel) : null;
    if (canonicalAbs && existsSync(canonicalAbs)) {
      const facts = inspectGlb(canonicalAbs);
      const ok = declaredFor !== null && declaredFor === facts.sha256;
      if (!ok) {
        mismatch.push({
          id,
          src,
          problem: "canonical asset digest mismatch (dormant, not yet promoted)",
          declared: declaredFor,
          actual: facts.sha256,
        });
      }
      return {
        id,
        src,
        digestKey,
        exists: false,
        promotedToPublic: false,
        canonicalPath: canonicalRel,
        declaredSha256: declaredFor,
        digestMatch: ok,
        ...facts,
      };
    }
    mismatch.push({ id, src, problem: "declared path does not exist" });
    return { id, src, digestKey, exists: false, declaredSha256: declaredFor };
  }
  const facts = inspectGlb(abs);
  const declared = declaredFor;
  const ok = declared !== null && declared === facts.sha256;
  if (!ok) {
    mismatch.push({
      id,
      src,
      problem: declared === null ? "file present, no declared digest" : "digest mismatch",
      declared,
      actual: facts.sha256,
    });
  }
  return { id, src, digestKey, exists: true, declaredSha256: declared, digestMatch: ok, ...facts };
}

const characters = characterAssets.map((a) => ({
  ...a,
  ...inspectDeclared(a.id, a.src),
}));

const zoneProps = assetFiles.map((a) => {
  const signatureZones = Object.entries(zoneAssets)
    .filter(([, assetId]) => assetId === a.id)
    .map(([zoneId]) => zoneId);
  const usedIn = placements.filter((p) => p.asset === a.id).map((p) => p.zone);
  return {
    ...a,
    signatureZones,
    placements: usedIn,
    placementCount: usedIn.length,
    ...inspectDeclared(a.id, a.src),
  };
});

const registeredSrcs = new Set(
  [...characterAssets.map((a) => a.src), ...assetFiles.map((a) => a.src)].map((s) =>
    s.replace(/^\//, ""),
  ),
);
const unregisteredGlbs = walkGlbs(join(ROOT, "public/models"))
  .map((abs) => relative(join(ROOT, "public"), abs).replaceAll("\\", "/"))
  .filter((rel) => !registeredSrcs.has(rel))
  .map((rel) => ({
    path: rel,
    bytes: statSync(join(ROOT, "public", rel)).size,
  }));

// A declared digest whose GLB is no longer registered anywhere is either a
// deliberate anchor for a deleted asset or a stale leftover; list both.
const orphanDigests = Object.keys(digests).filter(
  (key) =>
    !characterAssets.some((a) => basename(a.src).replace(/\.glb$/i, "") === key) &&
    !assetFiles.some((a) => basename(a.src).replace(/\.glb$/i, "") === key),
);

/** Declared evidence entries that resolve to a registered GLB on disk. */
const evidenceResolvable = evidenceEntries.filter(
  (e) => typeof e.src === "string" && registeredSrcs.has(e.src.replace(/^\//, "")),
);

const characterBytes = characters.reduce((n, c) => n + (c.bytes ?? 0), 0);
const activeCharacters = characters.filter((c) => c.active);
const propBytes = zoneProps.reduce((n, p) => n + (p.bytes ?? 0), 0);

const inventory = {
  schema: "feex-sorl.mined-inventory/1",
  generatedAt: new Date().toISOString(),
  source: "scripts/mine-feex-sorl-assets.mjs",
  summary: {
    glbCount: characters.length + zoneProps.length,
    characterBytes,
    characterMegabytes: +(characterBytes / 1048576).toFixed(2),
    zonePropBytes: propBytes,
    zonePropMegabytes: +(propBytes / 1048576).toFixed(2),
    activeCharacter: activeCharacters.map((c) => c.id),
    digestMatches: [...characters, ...zoneProps].filter((e) => e.digestMatch).length,
    digestDeclaredKeys: Object.keys(digests).length,
    unresolvedDeclarations: mismatch.length,
    orphanDigests,
    unregisteredGlbCount: unregisteredGlbs.length,
    unregisteredGlbMegabytes: +(
      unregisteredGlbs.reduce((n, g) => n + g.bytes, 0) / 1048576
    ).toFixed(2),
    evidenceEntries: evidenceEntries.length,
    evidenceResolvableToBytes: evidenceResolvable.length,
    placementCount: placements.length,
    registryParseProblems: parseProblems.length,
  },
  registryParse: {
    source: "client/lib/lab/lab-manifest.ts",
    parsed: {
      digests: Object.keys(digests).length,
      characterAssets: characterAssets.length,
      assetFiles: assetFiles.length,
      zoneAssets: Object.keys(zoneAssets).length,
      evidenceEntries: evidenceEntries.length,
      placements: placements.length,
    },
    problems: parseProblems,
  },
  characters,
  zoneProps,
  placements,
  unregisteredGlbs,
  zoneBindings: zoneAssets,
  evidenceEntries: {
    declared: evidenceEntries,
    resolvableToBytes: evidenceResolvable,
  },
  provenance: {
    digests,
    mismatches: mismatch,
  },
};

if (CHECK) {
  const rel = relative(ROOT, OUT);
  const problems = mismatch.length + parseProblems.length;
  if (!existsSync(OUT)) {
    console.error(`CHECK FAIL: inventory missing at ${rel}`);
    process.exit(1);
  }
  const strip = (inv) => JSON.stringify({ ...inv, generatedAt: undefined }, null, 2);
  const committed = JSON.parse(readFileSync(OUT, "utf8"));
  const staleKeys = Object.keys(inventory).filter(
    (k) => k !== "generatedAt" && JSON.stringify(committed[k]) !== JSON.stringify(inventory[k]),
  );
  for (const m of mismatch) console.error(`MISMATCH: ${m.id}: ${m.problem} (${m.src})`);
  for (const p of parseProblems) console.error(`PARSE FAIL: ${p.registry}: ${p.problem}`);
  for (const k of staleKeys) console.error(`STALE: ${rel} section \`${k}\` differs from the files on disk`);
  if (staleKeys.length) {
    console.error(`CHECK FAIL: ${rel} is stale — re-run without --check to regenerate it`);
  }
  if (problems || staleKeys.length) process.exit(1);
  console.log(`INVENTORY UP TO DATE: ${rel}`);
  if (strip(committed) !== strip(inventory)) {
    console.error("CHECK FAIL: inventory differs in an unexpected way");
    process.exit(1);
  }
  process.exit(0);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(inventory, null, 2)}\n`, "utf8");

// ---------------------------------------------------------------------------
// Console report
// ---------------------------------------------------------------------------

const mb = (b) => `${(b / 1048576).toFixed(2)} MB`;
console.log(`MINED → ${relative(ROOT, OUT)}\n`);

console.log("CHARACTERS");
for (const c of characters) {
  if (!c.exists) {
    console.log(`  ${c.id.padEnd(42)} MISSING ${c.src}`);
    continue;
  }
  const g = c.gate;
  console.log(
    `  ${c.id.padEnd(42)} ${c.active ? "ACTIVE " : "dormant"} ` +
    `${String(c.clipCount).padStart(2)} clips | ${String(c.morphTargetCount).padStart(2)} morphs (${c.morphNameConvention}) | ` +
    `${String(c.joints).padStart(2)} joints | ${mb(c.bytes)} | digest ${c.digestMatch ? "OK" : "FAIL"}`,
  );
  console.log(
    `      gate: clips ${g.clips.present}/${g.clips.required} | ` +
    `morphs strict ${g.morphsStrict.pass ? "PASS" : `FAIL(${g.morphsStrict.missing.length})`} | ` +
    `morphs corrected ${g.morphsCorrected.pass ? "PASS" : `FAIL(${g.morphsCorrected.missing.length})`}`,
  );
}

console.log("\nZONE PROPS");
for (const p of zoneProps) {
  const zones = p.signatureZones.length ? p.signatureZones.join(",") : "none";
  console.log(
    `  ${p.id.padEnd(26)} ${mb(p.bytes)} | ${String(p.meshes).padStart(2)} mesh | ` +
    `${p.digestMatch ? "digest OK" : "digest FAIL"} | signature:${zones} | ` +
    `placed×${p.placementCount} (${p.placements.join(",") || "none"})`,
  );
}

console.log("\nSUMMARY");
console.log(`  GLBs mined            ${inventory.summary.glbCount}`);
console.log(`  character payload     ${mb(characterBytes)} (${characters.length} files)`);
console.log(`  zone prop payload     ${mb(propBytes)} (${zoneProps.length} files)`);
console.log(`  digest keys declared  ${Object.keys(digests).length}`);
console.log(`  unresolved declarations ${mismatch.length}`);
for (const m of mismatch) console.log(`    - ${m.id}: ${m.problem}`);
if (orphanDigests.length) console.log(`  orphan digests        ${orphanDigests.join(", ")}`);
console.log(`  unregistered GLBs     ${unregisteredGlbs.length} (${mb(inventory.summary.unregisteredGlbMegabytes * 1048576)})`);
for (const g of unregisteredGlbs) console.log(`    - ${g.path} ${mb(g.bytes)}`);
console.log(`  evidence entries      ${evidenceEntries.length} declared, ${evidenceResolvable.length} resolvable to a registered GLB`);
if (parseProblems.length) {
  console.log(`  registry parse        ${parseProblems.length} PROBLEM(S) — inventory is incomplete`);
  for (const p of parseProblems) {
    console.log(
      `    - ${p.registry}: ${p.problem}` +
      (p.shortfall === undefined
        ? ""
        : ` (declarations=${p.declarations}, parsed=${p.parsed}, shortfall=${p.shortfall})`),
    );
  }
} else {
  console.log("  registry parse        all sections parsed completely");
}
for (const e of evidenceEntries) {
  console.log(`    - ${e.id}: ${e.src === null ? "src null (procedural fallback)" : e.src}`);
}

for (const p of parseProblems) {
  console.error(`PARSE FAIL: ${p.registry}: ${p.problem}`);
}
process.exit(mismatch.length || parseProblems.length ? 1 : 0);
