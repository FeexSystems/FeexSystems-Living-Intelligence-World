#!/usr/bin/env node
import { collectSkillPackage, stageSkillPackage, validateImportRequest } from "./lib/agent-skill-importer.mjs";

function parseArgs(argv) {
  const result = { apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--apply") {
      result.apply = true;
      continue;
    }
    if (!token.startsWith("--") || index + 1 >= argv.length) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const key = token.slice(2);
    if (!["repository", "commit", "skill-path", "license-path", "license-id", "slug"].includes(key)) {
      throw new Error(`Unknown option: ${token}`);
    }
    result[key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = argv[++index];
  }
  return result;
}

try {
  const args = parseArgs(process.argv.slice(2));
  const request = validateImportRequest({
    repository: args.repository,
    commit: args.commit,
    skillPath: args.skillPath,
    licensePath: args.licensePath,
    licenseId: args.licenseId,
    slug: args.slug,
  });
  const result = await collectSkillPackage(request);
  console.log(JSON.stringify({
    mode: args.apply ? "STAGE_INERT_PACKAGE" : "DRY_RUN",
    repository: request.repository,
    commit: request.commit,
    skillPath: request.skillPath,
    licensePath: request.licensePath,
    licenseId: request.licenseId,
    files: result.files.map(file => ({ path: file.path, size: file.size, sha256: file.sha256 })),
    totalBytes: result.totalBytes,
    executionPolicy: result.provenance.executionPolicy,
  }, null, 2));

  if (args.apply) {
    const destination = await stageSkillPackage(result);
    console.log(`Staged inert skill package at ${destination}`);
  } else {
    console.log("Dry run only. Re-run with --apply to write inert files under .agents/skills/_staging.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Skill import failed");
  process.exitCode = 1;
}
