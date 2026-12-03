import { createHash } from "node:crypto";
import path from "node:path";
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";

const API = "https://api.github.com";
const DEFAULT_LIMITS = { files: 250, bytes: 10 * 1024 * 1024 };

export function validateImportRequest(input) {
  if (!input || typeof input !== "object") throw new Error("Import request must be an object");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.repository || "")) {
    throw new Error("repository must be owner/name");
  }
  if (!/^[a-f0-9]{40}$/i.test(input.commit || "")) {
    throw new Error("commit must be a full 40-character Git SHA");
  }
  const skillPath = normalizePackagePath(input.skillPath);
  if (path.posix.basename(skillPath) !== "SKILL.md") throw new Error("skillPath must end in SKILL.md");
  const packageRoot = path.posix.dirname(skillPath);
  if (packageRoot === ".") throw new Error("skillPath must be inside a named package directory");
  const licensePath = normalizePackagePath(input.licensePath);
  if (licensePath === skillPath || !(licensePath === packageRoot || licensePath.startsWith(packageRoot + "/"))) {
    throw new Error("licensePath must be inside the selected skill package");
  }
  if (!/^[A-Za-z0-9.+-]{2,80}$/.test(input.licenseId || "")) {
    throw new Error("licenseId is required and must be a concise SPDX identifier or review label");
  }
  if (!/^[a-z0-9][a-z0-9-]{1,79}$/.test(input.slug || "")) {
    throw new Error("slug must be lowercase kebab-case");
  }
  return { ...input, skillPath, packageRoot, licensePath };
}

export function normalizePackagePath(value) {
  if (typeof value !== "string" || !value || value.includes("\\") || value.startsWith("/") || value.includes("\0")) {
    throw new Error("Package paths must be non-empty relative POSIX paths");
  }
  const parts = value.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) {
    throw new Error("Package path contains an unsafe segment");
  }
  if (parts.some(part => part.toLowerCase() === ".git")) throw new Error("Git metadata is not importable");
  return parts.join("/");
}

export function verifyGitBlob(bytes, expectedSha) {
  const actual = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  if (actual !== expectedSha) throw new Error(`Git blob integrity mismatch: expected ${expectedSha}, received ${actual}`);
  return createHash("sha256").update(bytes).digest("hex");
}

function safeDestination(root, relativePath) {
  const destination = path.resolve(root, ...relativePath.split("/"));
  const base = path.resolve(root) + path.sep;
  if (!destination.startsWith(base)) throw new Error("Resolved destination escaped the staging root");
  return destination;
}

async function githubJson(url, token, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "FeexSystems-Agent-Skill-Importer",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) throw new Error(`GitHub API request failed (${response.status}) for ${url}`);
  return response.json();
}

export async function collectSkillPackage(input, options = {}) {
  const request = validateImportRequest(input);
  const fetchImpl = options.fetchImpl || fetch;
  const token = options.token || process.env.GITHUB_TOKEN;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const treeUrl = `${API}/repos/${request.repository}/git/trees/${request.commit}?recursive=1`;
  const tree = await githubJson(treeUrl, token, fetchImpl);
  if (tree.truncated) throw new Error("GitHub returned a truncated tree; refusing an incomplete package import");

  const prefix = request.packageRoot + "/";
  const entries = tree.tree.filter(entry => entry.path.startsWith(prefix));
  const selected = entries.filter(entry => entry.type === "blob");
  if (selected.length === 0) throw new Error("Selected skill package contains no files");
  if (selected.length > limits.files) throw new Error(`Package exceeds file limit (${limits.files})`);
  const declaredBytes = selected.reduce((sum, entry) => {
    if (!Number.isSafeInteger(entry.size) || entry.size < 0) throw new Error(`Package entry has no valid declared size: ${entry.path}`);
    return sum + entry.size;
  }, 0);
  if (declaredBytes > limits.bytes) throw new Error(`Package exceeds byte limit (${limits.bytes}) before blob retrieval`);

  const byPath = new Map(selected.map(entry => [entry.path, entry]));
  if (!byPath.has(request.skillPath)) throw new Error("SKILL.md was not found at the pinned commit");
  if (!byPath.has(request.licensePath)) throw new Error("The declared package license file was not found at the pinned commit");

  for (const entry of entries) {
    normalizePackagePath(entry.path);
    if (entry.type === "tree") continue;
    if (entry.type === "commit" || entry.mode === "120000" || entry.mode === "160000") {
      throw new Error(`Package contains a symlink or submodule and requires manual review: ${entry.path}`);
    }
    if (entry.type !== "blob") throw new Error(`Package contains an unsupported tree entry: ${entry.path}`);
    if (!/^[a-f0-9]{40}$/i.test(entry.sha || "")) throw new Error(`Package entry has an invalid Git blob SHA: ${entry.path}`);
    if (entry.path === prefix + "feex-skill-provenance.json") throw new Error("Package uses the reserved Feex provenance filename");
    if (/(^|\/)(\.env($|\.)|id_rsa|id_ed25519|credentials\.json)$/i.test(entry.path) || /\.(pem|p12|pfx|key)$/i.test(entry.path)) {
      throw new Error(`Package contains a credential-like file and requires manual review: ${entry.path}`);
    }
  }

  const files = [];
  let totalBytes = 0;
  for (const entry of selected.sort((a, b) => a.path.localeCompare(b.path))) {
    const blob = await githubJson(`${API}/repos/${request.repository}/git/blobs/${entry.sha}`, token, fetchImpl);
    if (blob.encoding !== "base64" || typeof blob.content !== "string") {
      throw new Error(`Unsupported Git blob encoding for ${entry.path}`);
    }
    const bytes = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
    if (bytes.length !== entry.size) throw new Error(`Blob size mismatch for ${entry.path}`);
    const sha256 = verifyGitBlob(bytes, entry.sha);
    totalBytes += bytes.length;
    if (totalBytes > limits.bytes) throw new Error(`Package exceeds byte limit (${limits.bytes})`);
    files.push({ path: entry.path.slice(prefix.length), bytes, gitBlobSha: entry.sha, sha256, size: bytes.length });
  }

  const skill = files.find(file => file.path === "SKILL.md");
  const licenseRelative = request.licensePath.slice(prefix.length);
  const license = files.find(file => file.path === licenseRelative);
  if (!skill || !license) throw new Error("Required skill or license file was not included");
  const skillText = skill.bytes.toString("utf8");
  if (!/^---\s*\n[\s\S]*?\n---(?:\s|$)/.test(skillText)) {
    throw new Error("SKILL.md must begin with a YAML frontmatter block");
  }

  return {
    request,
    files,
    totalBytes,
    provenance: {
      schemaVersion: 1,
      packageType: "PORTABLE_SKILL",
      slug: request.slug,
      source: { repository: request.repository, commit: request.commit, skillPath: request.skillPath },
      license: { declaredByReviewer: request.licenseId, filePath: request.licensePath },
      integrity: { algorithm: "sha256", files: files.map(({ path: filePath, sha256, gitBlobSha, size }) => ({ path: filePath, sha256, gitBlobSha, size })) },
      executionPolicy: { importedAsInertContent: true, scriptsAutoExecuted: false, pluginActivation: false, connectorPermissionsGranted: false },
      importedAt: new Date().toISOString(),
    },
  };
}

export async function stageSkillPackage(packageData, options = {}) {
  const root = path.resolve(options.stagingRoot || ".agents/skills/_staging");
  const destination = safeDestination(root, packageData.request.slug);
  if (options.existsCheck && await options.existsCheck(destination)) {
    throw new Error(`Staging destination already exists: ${destination}`);
  }
  await mkdir(root, { recursive: true });
  try {
    await lstat(destination);
    throw new Error(`Staging destination already exists: ${destination}`);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code !== "ENOENT") throw error;
    if (error instanceof Error && error.message.startsWith("Staging destination already exists:")) throw error;
  }
  const temporary = await mkdtemp(path.join(root, `.${packageData.request.slug}.tmp-`));
  try {
    for (const file of packageData.files) {
      const target = safeDestination(temporary, file.path);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.bytes, { flag: "wx" });
    }
    await writeFile(path.join(temporary, "feex-skill-provenance.json"), JSON.stringify(packageData.provenance, null, 2) + "\n", { flag: "wx" });
    await rename(temporary, destination);
    return destination;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}
