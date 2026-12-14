/**
 * Minimal unified-diff generator for workspace patch artifacts (spec G3.5).
 * Line-based LCS with a bounded table; oversized files get an honest
 * truncated marker instead of a fabricated diff.
 */

const MAX_DIFF_LINES = 1200;
const CONTEXT = 3;

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split("\n");
  // A trailing newline produces a final "" — drop it for diff purposes.
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

type Op = "keep" | "del" | "ins";

/**
 * Produce a unified diff between two file contents.
 * Returns null when the inputs are identical or too large to diff safely.
 */
export function unifiedDiff(path: string, oldContent: string, newContent: string): string | null {
  if (oldContent === newContent) return null;
  const a = splitLines(oldContent);
  const b = splitLines(newContent);
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    return [
      `--- a/${path}`,
      `+++ b/${path}`,
      `@@ diff too large for inline review (${a.length} -> ${b.length} lines) @@`,
      `# File exceeds the ${MAX_DIFF_LINES}-line diff ceiling; inspect the patch edits instead.`,
    ].join("\n");
  }

  // LCS dynamic program.
  const n = a.length;
  const m = b.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] =
        a[i] === b[j]
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const ops: { op: Op; aIdx?: number; bIdx?: number; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ op: "keep", aIdx: i, bIdx: j, text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ op: "del", aIdx: i, text: a[i]! });
      i++;
    } else {
      ops.push({ op: "ins", bIdx: j, text: b[j]! });
      j++;
    }
  }
  while (i < n) ops.push({ op: "del", aIdx: i++, text: a[i - 1]! });
  while (j < m) ops.push({ op: "ins", bIdx: j++, text: b[j - 1]! });

  // Group ops into hunks with CONTEXT lines of surrounding keep ops.
  const changeIdx = ops.map((o, idx) => (o.op !== "keep" ? idx : -1)).filter((x) => x >= 0);
  if (changeIdx.length === 0) return null;

  const hunks: { start: number; end: number }[] = [];
  for (const idx of changeIdx) {
    const start = Math.max(0, idx - CONTEXT);
    const end = Math.min(ops.length - 1, idx + CONTEXT);
    const last = hunks[hunks.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const out: string[] = [`--- a/${path}`, `+++ b/${path}`];
  for (const h of hunks) {
    const slice = ops.slice(h.start, h.end + 1);
    const aStart = slice.find((o) => o.aIdx !== undefined)?.aIdx ?? 0;
    const aCount = slice.filter((o) => o.op !== "ins").length;
    const bStart = slice.find((o) => o.bIdx !== undefined)?.bIdx ?? 0;
    const bCount = slice.filter((o) => o.op !== "del").length;
    // Unified diff line numbers are 1-based; empty ranges use start-1 convention.
    const aFrom = aCount === 0 ? aStart : aStart + 1;
    const bFrom = bCount === 0 ? bStart : bStart + 1;
    out.push(`@@ -${aFrom},${aCount} +${bFrom},${bCount} @@`);
    for (const o of slice) {
      out.push(`${o.op === "keep" ? " " : o.op === "del" ? "-" : "+"}${o.text}`);
    }
  }
  return out.join("\n");
}
