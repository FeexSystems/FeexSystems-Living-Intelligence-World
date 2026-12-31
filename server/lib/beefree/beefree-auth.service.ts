import { scryptSync } from "node:crypto";
import { emitSecurityEvent } from "../security/security-events";
import { writeAuditLog } from "../services/audit-log.service";

export const BEEFREE_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
export const DEFAULT_BEEFREE_AUTH_URL = "https://auth.getbee.io/loginV2";

export class BeefreeAuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "BeefreeAuthError";
    this.status = status;
    this.code = code;
  }
}

export interface IssueBeefreeTokenParams {
  userId: string;
  tenantKey: string;
  ipAddress?: string;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

export interface BeefreeTokenResponse {
  access_token: string;
  v2: boolean;
  expires_at: string;
}

/**
 * Derive a deterministic, tenant-scoped Beefree UID from the authenticated
 * FeexSystems principal. Client-supplied UIDs are never trusted.
 */
export function deriveBeefreeUid(tenantKey: string, userId: string): string {
  const digest = scryptSync(
    `${tenantKey}:${userId}`,
    "feex-beefree-uid-v1",
    16,
  ).toString("hex");
  return `feex_${digest}`;
}

/** True only when both server-side Beefree credentials are configured. */
export function isBeefreeConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.BEEFREE_CLIENT_ID?.trim() && env.BEEFREE_CLIENT_SECRET?.trim());
}

/**
 * Exchange server-only Beefree credentials for a short-lived loginV2 access
 * token bound to the authenticated user's derived UID. Never logs or returns
 * `BEEFREE_CLIENT_SECRET`.
 */
export async function issueBeefreeToken(
  params: IssueBeefreeTokenParams,
): Promise<BeefreeTokenResponse> {
  const env = params.env ?? process.env;
  const fetchImpl = params.fetchImpl ?? fetch;
  const uid = deriveBeefreeUid(params.tenantKey, params.userId);

  if (!isBeefreeConfigured(env)) {
    await writeAuditLog({
      tenantId: params.tenantKey,
      actorId: params.userId,
      resourceType: "BeefreeToken",
      resourceId: uid,
      action: "beefree.token.denied",
      metadata: {
        orgId: params.tenantKey,
        uid,
        outcome: "unconfigured",
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    throw new BeefreeAuthError(
      503,
      "BEEFREE_NOT_CONFIGURED",
      "Beefree integration is not configured on this server",
    );
  }

  const clientId = env.BEEFREE_CLIENT_ID!.trim();
  const clientSecret = env.BEEFREE_CLIENT_SECRET!.trim();
  const authUrl = env.BEEFREE_AUTH_URL?.trim() || DEFAULT_BEEFREE_AUTH_URL;

  let res: Response;
  try {
    res = await fetchImpl(authUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        uid,
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    await writeAuditLog({
      tenantId: params.tenantKey,
      actorId: params.userId,
      resourceType: "BeefreeToken",
      resourceId: uid,
      action: "beefree.token.failed",
      metadata: {
        orgId: params.tenantKey,
        uid,
        outcome: "network_error",
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    emitSecurityEvent({
      type: "provider.auth_failure",
      sourceIp: params.ipAddress,
      identity: params.userId,
      resource: "/api/beefree/token",
      detail: { provider: "beefree", reason: "network_error" },
    });
    throw new BeefreeAuthError(
      502,
      "BEEFREE_UPSTREAM_ERROR",
      "Beefree authentication service unavailable",
    );
  }

  let payload: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = null;
  }

  const accessToken = payload?.access_token;
  if (!res.ok || typeof accessToken !== "string" || !accessToken.trim()) {
    await writeAuditLog({
      tenantId: params.tenantKey,
      actorId: params.userId,
      resourceType: "BeefreeToken",
      resourceId: uid,
      action: "beefree.token.failed",
      metadata: {
        orgId: params.tenantKey,
        uid,
        outcome: "upstream_error",
        upstreamStatus: res.status,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    emitSecurityEvent({
      type: "provider.auth_failure",
      sourceIp: params.ipAddress,
      identity: params.userId,
      resource: "/api/beefree/token",
      detail: { provider: "beefree", upstreamStatus: res.status },
    });
    throw new BeefreeAuthError(
      502,
      "BEEFREE_UPSTREAM_ERROR",
      "Beefree authentication service unavailable",
    );
  }

  const expiresIn = payload?.expires_in;
  const ttlMs =
    typeof expiresIn === "number" && Number.isFinite(expiresIn) && expiresIn > 0
      ? expiresIn * 1000
      : BEEFREE_TOKEN_TTL_MS;
  const v2 = payload?.v2 !== false;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  await writeAuditLog({
    tenantId: params.tenantKey,
    actorId: params.userId,
    resourceType: "BeefreeToken",
    resourceId: uid,
    action: "beefree.token.issued",
    metadata: {
      orgId: params.tenantKey,
      uid,
      v2,
      outcome: "success",
    },
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
  });

  return {
    access_token: accessToken,
    v2,
    expires_at: expiresAt,
  };
}
