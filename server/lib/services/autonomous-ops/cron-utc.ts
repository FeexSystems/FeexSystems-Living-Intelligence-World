/**
 * Minimal, zero-dependency 5-field UTC cron parser for PRIME scheduler
 * (spec .claude/specs/feex-command-autonomous-ops/, Sprint 2 / S2.3).
 *
 * Supports `*`, `* /n`, single integers, comma lists, and inclusive ranges `a-b`
 * across minute (0–59), hour (0–23), day-of-month (1–31), month (1–12), and
 * day-of-week (0–6, Sunday = 0; 7 is normalized to 0).
 */

export interface ParsedCron {
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly daysOfMonth: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly daysOfWeek: ReadonlySet<number>;
}

function parseField(
  token: string,
  min: number,
  max: number,
  allowSevenAsZero = false,
): Set<number> {
  const out = new Set<number>();
  const parts = token.split(",");
  if (parts.length === 0) {
    throw new Error(`Invalid cron field "${token}"`);
  }

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) throw new Error(`Empty cron segment in "${token}"`);

    const [rangePart, stepPart] = trimmed.split("/");
    if (!rangePart || trimmed.split("/").length > 2) {
      throw new Error(`Invalid cron segment "${trimmed}"`);
    }

    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid cron step "${stepPart}" in "${trimmed}"`);
    }

    let start = min;
    let end = max;

    if (rangePart === "*") {
      start = min;
      end = max;
    } else if (rangePart.includes("-")) {
      const bounds = rangePart.split("-");
      if (bounds.length !== 2) {
        throw new Error(`Invalid cron range "${rangePart}"`);
      }
      start = Number(bounds[0]);
      end = Number(bounds[1]);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) {
        throw new Error(`Invalid cron range bounds "${rangePart}"`);
      }
    } else {
      const value = Number(rangePart);
      if (!Number.isInteger(value)) {
        throw new Error(`Invalid cron value "${rangePart}"`);
      }
      start = value;
      end = stepPart !== undefined ? max : value;
    }

    for (let v = start; v <= end; v += step) {
      const normalized = allowSevenAsZero && v === 7 ? 0 : v;
      if (normalized < min || normalized > max) {
        throw new Error(`Cron value ${v} out of range [${min}, ${max}]`);
      }
      out.add(normalized);
    }
  }

  if (out.size === 0) {
    throw new Error(`Cron field "${token}" matched no values`);
  }
  return out;
}

export function parseCronExpression(expr: string): ParsedCron {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`Expected 5-field cron expression, got ${fields.length} field(s)`);
  }
  return {
    minutes: parseField(fields[0]!, 0, 59),
    hours: parseField(fields[1]!, 0, 23),
    daysOfMonth: parseField(fields[2]!, 1, 31),
    months: parseField(fields[3]!, 1, 12),
    daysOfWeek: parseField(fields[4]!, 0, 6, true),
  };
}

/**
 * Compute the next UTC minute matching `expr` strictly after `after`.
 * Searches up to 366 days ahead; throws if the expression never matches.
 */
export function computeNextCronRunUtc(
  expr: string,
  after: Date = new Date(),
): Date {
  const parsed = parseCronExpression(expr);
  const candidate = new Date(after.getTime());
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);

  const maxIterations = 366 * 24 * 60;
  for (let i = 0; i < maxIterations; i++) {
    const month = candidate.getUTCMonth() + 1;
    if (!parsed.months.has(month)) {
      candidate.setUTCMonth(candidate.getUTCMonth() + 1, 1);
      candidate.setUTCHours(0, 0, 0, 0);
      continue;
    }

    const dom = candidate.getUTCDate();
    const dow = candidate.getUTCDay();
    if (!parsed.daysOfMonth.has(dom) || !parsed.daysOfWeek.has(dow)) {
      candidate.setUTCDate(candidate.getUTCDate() + 1);
      candidate.setUTCHours(0, 0, 0, 0);
      continue;
    }

    const hour = candidate.getUTCHours();
    if (!parsed.hours.has(hour)) {
      candidate.setUTCHours(candidate.getUTCHours() + 1, 0, 0, 0);
      continue;
    }

    const minute = candidate.getUTCMinutes();
    if (parsed.minutes.has(minute)) {
      return candidate;
    }
    candidate.setUTCMinutes(minute + 1);
  }

  throw new Error(`Cron expression "${expr}" did not match within 366 days`);
}
