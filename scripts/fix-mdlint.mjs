// One-off: normalize markdownlint MD022/MD032/MD040 in a spec doc.
// Usage: node scripts/fix-mdlint.mjs <file>
import fs from "node:fs";

const f = process.argv[2];
const lines = fs.readFileSync(f, "utf8").split("\n");
const out = [];
const isHeading = (l) => /^#{1,6} /.test(l);
const isList = (l) => /^\s*([-*]|\d+\.) /.test(l);

let inFence = false;
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  if (/^```/.test(l)) {
    if (!inFence && /^```\s*$/.test(l)) {
      out.push("```text"); // opening fence without language
    } else {
      out.push(l); // closing fence or already-tagged opening
    }
    inFence = !inFence;
    continue;
  }
  if (inFence) {
    out.push(l);
    continue;
  }
  out.push(l);
  const next = lines[i + 1];
  if (next === undefined || next.trim() === "") continue;
  // Heading directly followed by content → blank line below.
  if (isHeading(l)) {
    out.push("");
    continue;
  }
  // Top-level list item directly followed by non-list content → blank line.
  // (Indented sub-items keep their parent tight — no blank injected.)
  if (
    /^([-*]|\d+\.) /.test(l) &&
    !isList(next) &&
    !isHeading(next) &&
    !next.trimStart().startsWith("```") &&
    !next.trimStart().startsWith(">")
  ) {
    out.push("");
  }
}
fs.writeFileSync(f, out.join("\n"));
console.log("normalized", f);
