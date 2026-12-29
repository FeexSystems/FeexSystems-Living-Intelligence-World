/**
 * Robotics API client — calls /api/robotics/* endpoints.
 * Mirrors the world-model API client pattern.
 *
 * api-envelope-migration: endpoints emit the canonical
 * `{ success, data, meta }` envelope; `json()` unwraps `data` (or throws
 * with `error.message`) so callers consume payload types directly.
 */

import type { ApiEnvelope } from "@shared/api";

export interface RoboticsListParams {
  robotClass?: string;
  domain?: string;
  lifecycle?: string;
  protocol?: string;
  holokaiIntegrated?: boolean;
  q?: string;
  limit?: number;
}

export interface RoboticsFacets {
  modalities: Array<{ value: string; label: string; count: number }>;
  statuses: Array<{ value: string; label: string; count: number }>;
  lifecycles: Array<{ value: string; label: string; count: number }>;
  organizations: Array<{ value: string; label: string; count: number }>;
}

export interface RoboticsStatus {
  service: string;
  holokaiIntegration: boolean;
  roboticsWorldCount: number;
  status: string;
}

interface RoboticsListPayload {
  items: any[];
  count: number;
  facet: { category: string };
}

function envelopeErrorMessage(body: unknown, status: number): string {
  const env = body as { error?: unknown } | null;
  const err = env?.error;
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return `HTTP ${status}`;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  const body = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!res.ok || !body || body.success !== true) {
    throw new Error(
      `Robotics API ${res.status}: ${envelopeErrorMessage(body, res.status)}`,
    );
  }
  return body.data as T;
}

/** List robotics worlds with optional facet filters. */
export async function listRobotics(
  params: RoboticsListParams = {},
): Promise<RoboticsListPayload> {
  const qs = new URLSearchParams();
  if (params.robotClass) qs.set("robotClass", params.robotClass);
  if (params.domain) qs.set("domain", params.domain);
  if (params.lifecycle) qs.set("lifecycle", params.lifecycle);
  if (params.protocol) qs.set("protocol", params.protocol);
  if (params.holokaiIntegrated !== undefined) qs.set("holokaiIntegrated", String(params.holokaiIntegrated));
  if (params.q) qs.set("q", params.q);
  if (params.limit) qs.set("limit", String(params.limit));

  return json<RoboticsListPayload>(`/api/robotics?${qs.toString()}`);
}

/** Get a single robotics world detail. */
export async function getRoboticsDetail(robotId: string): Promise<any> {
  return json<any>(`/api/robotics/${encodeURIComponent(robotId)}`);
}

/** Get robotics facet option values for filtering UI. */
export async function getRoboticsFacets(): Promise<RoboticsFacets> {
  return json<RoboticsFacets>("/api/robotics/facets");
}

/** Create or update robotics world metadata (admin). */
export async function upsertRobotics(body: Record<string, unknown>): Promise<any> {
  return json<any>("/api/robotics", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Update robotics world faceted metadata (admin). */
export async function updateRoboticsMetadata(
  robotId: string,
  body: Record<string, unknown>,
): Promise<any> {
  return json<any>(
    `/api/robotics/${encodeURIComponent(robotId)}/metadata`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

/** Robotics service health check. */
export async function getRoboticsStatus(): Promise<RoboticsStatus> {
  return json<RoboticsStatus>("/api/robotics/status");
}
