#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const file = resolve(process.cwd(), ".agents/skill-sources.json");
const fail = (message) => {
  console.error(`FAIL ${message}`);
  process.exitCode = 1;
};
let registry;
try {
  registry = JSON.parse(readFileSync(file, "utf8"));
} catch (error) {
  console.error(`Unable to read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (registry.schemaVersion !== 1) fail("schemaVersion must be 1");
if (!/^\d{4}-\d{2}-\d{2}$/.test(registry.snapshotDate ?? "")) fail("snapshotDate must be YYYY-MM-DD");

const policy = registry.policy ?? {};
for (const key of [
  "requirePinnedCommit",
  "requirePathLevelLicenseReviewBeforeVendoring",
  "requireSecurityReviewBeforeEnablingPlugins",
  "requireExplicitCredentialAndPermissionGrant",
  "worldModelRemainsCanonical",
]) {
  if (policy[key] !== true) fail(`policy.${key} must be true`);
}
if (policy.defaultInstall !== "CATALOG_ONLY") fail("defaultInstall must be CATALOG_ONLY");
if (policy.autoExecuteExternalCode !== false) fail("autoExecuteExternalCode must be false");

if (!Array.isArray(registry.sources) || registry.sources.length !== 9) {
  fail("sources must contain exactly the nine reviewed upstream repositories");
  process.exit(1);
}

const ids = new Set();
const repositories = new Set();
for (const source of registry.sources) {
  const prefix = source.id || "(missing id)";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(source.id ?? "")) fail(`${prefix}: invalid id`);
  if (ids.has(source.id)) fail(`${prefix}: duplicate id`);
  ids.add(source.id);

  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repository ?? "")) {
    fail(`${prefix}: repository must be owner/name`);
  }
  if (repositories.has(source.repository)) fail(`${prefix}: duplicate repository`);
  repositories.add(source.repository);

  if (source.url !== `https://github.com/${source.repository}`) fail(`${prefix}: URL does not match repository`);
  if (source.ref !== "main") fail(`${prefix}: expected reviewed ref main`);
  if (!/^[a-f0-9]{40}$/.test(source.commit ?? "")) fail(`${prefix}: commit must be a full 40-character SHA`);
  if (!Number.isInteger(source.skillMdCount) || source.skillMdCount < 0) fail(`${prefix}: invalid skillMdCount`);
  if (!Number.isInteger(source.pluginPackageCount) || source.pluginPackageCount < 0) fail(`${prefix}: invalid pluginPackageCount`);
  if (!source.license?.status || !source.license?.rootLicense || !source.license?.evidence) {
    fail(`${prefix}: license status, rootLicense and evidence are required`);
  }
  if (!source.integrationClass || !source.securityClass || !source.disposition) {
    fail(`${prefix}: integrationClass, securityClass and disposition are required`);
  }
  if (!Array.isArray(source.candidateAreas) || source.candidateAreas.length === 0) {
    fail(`${prefix}: candidateAreas must be a non-empty array`);
  }
  if (source.disposition === "REFERENCE_ONLY_UNTIL_LICENSE_CONFIRMED" &&
      source.license?.status !== "NO_ROOT_LICENSE_FOUND") {
    fail(`${prefix}: reference-only disposition requires missing root-license evidence`);
  }
}

if (process.exitCode) {
  console.error("Agent skills source registry validation failed.");
} else {
  console.log(`Agent skills source registry valid (${registry.sources.length} sources, pinned commits, catalog-only policy).`);
}
