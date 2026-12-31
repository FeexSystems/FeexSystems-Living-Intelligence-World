/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const writeAuditLogMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const emitSecurityEventMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/services/audit-log.service", () => ({
  writeAuditLog: writeAuditLogMock,
}));

vi.mock("../../lib/security/security-events", () => ({
  emitSecurityEvent: emitSecurityEventMock,
}));

vi.mock("../../lib/middleware/auth.middleware", () => ({
  authMiddleware: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization !== "Bearer valid-test-token") {
      res.status(401).json({
        success: false,
        error: { code: "UNAUTHORIZED", message: "Access token is required" },
      });
      return;
    }
    req.user = {
      id: "user-1",
      email: "user@example.com",
      firstName: "Test",
      lastName: "User",
      role: "USER" as never,
      emailVerified: true,
      profileImageUrl: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null,
    };
    next();
  },
}));

vi.mock("../../lib/middleware/tenant-key.middleware", () => ({
  resolveTenantKey: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.tenantKey = (req.headers["x-tenant-test"] as string | undefined) || "org-a";
    next();
  },
}));

import { createBeefreeRouter } from "../beefree";
import { deriveBeefreeUid } from "../../lib/beefree";

function buildApp(opts: Parameters<typeof createBeefreeRouter>[0] = {}) {
  const app = express();
  app.use(express.json());
  app.use("/api/beefree", createBeefreeRouter(opts));
  return app;
}

describe("POST /api/beefree/token (Sprint 0 security & credential containment)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.BEEFREE_CLIENT_ID;
    delete process.env.BEEFREE_CLIENT_SECRET;
    delete process.env.BEEFREE_AUTH_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("derives deterministic, tenant-isolated UIDs", () => {
    const a1 = deriveBeefreeUid("org-a", "user-1");
    const a2 = deriveBeefreeUid("org-a", "user-1");
    const b1 = deriveBeefreeUid("org-b", "user-1");

    expect(a1).toMatch(/^feex_[0-9a-f]{32}$/);
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b1);
  });

  it("rejects unauthenticated requests with 401", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/beefree/token").send({});

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(writeAuditLogMock).not.toHaveBeenCalled();
  });

  it("returns 503 BEEFREE_NOT_CONFIGURED and logs audit denial when creds are missing", async () => {
    const app = buildApp();
    const res = await request(app)
      .post("/api/beefree/token")
      .set("Authorization", "Bearer valid-test-token")
      .send({});

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("BEEFREE_NOT_CONFIGURED");
    expect(writeAuditLogMock).toHaveBeenCalledTimes(1);
    expect(writeAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "org-a",
        actorId: "user-1",
        resourceType: "BeefreeToken",
        action: "beefree.token.denied",
        metadata: expect.objectContaining({
          orgId: "org-a",
          outcome: "unconfigured",
        }),
      }),
    );
  });

  it("ignores client-supplied uid, sends server-derived uid, never exposes client_secret, and audits success", async () => {
    process.env.BEEFREE_CLIENT_ID = "test-client-id";
    process.env.BEEFREE_CLIENT_SECRET = "super-secret-value-never-leak";

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "bf-token-123", v2: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const app = buildApp({ fetchImpl: fetchMock as unknown as typeof fetch });
    const res = await request(app)
      .post("/api/beefree/token")
      .set("Authorization", "Bearer valid-test-token")
      .send({ uid: "spoofed-uid" });

    const expectedUid = deriveBeefreeUid("org-a", "user-1");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      access_token: "bf-token-123",
      v2: true,
    });
    expect(typeof res.body.data.expires_at).toBe("string");
    expect(res.body.meta).toBeDefined();
    expect(JSON.stringify(res.body)).not.toContain("super-secret-value-never-leak");
    expect(JSON.stringify(res.body)).not.toContain("spoofed-uid");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe("https://auth.getbee.io/loginV2");
    expect(init.redirect).toBe("manual");
    const sentBody = JSON.parse(String(init.body));
    expect(sentBody).toEqual({
      client_id: "test-client-id",
      client_secret: "super-secret-value-never-leak",
      uid: expectedUid,
    });

    expect(writeAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "org-a",
        actorId: "user-1",
        resourceType: "BeefreeToken",
        resourceId: expectedUid,
        action: "beefree.token.issued",
        metadata: {
          orgId: "org-a",
          uid: expectedUid,
          v2: true,
          outcome: "success",
        },
      }),
    );
    expect(JSON.stringify(writeAuditLogMock.mock.calls[0])).not.toContain(
      "super-secret-value-never-leak",
    );
    expect(JSON.stringify(writeAuditLogMock.mock.calls[0])).not.toContain("bf-token-123");
  });

  it("returns 502, audits failure, and emits provider.auth_failure on upstream 500", async () => {
    process.env.BEEFREE_CLIENT_ID = "test-client-id";
    process.env.BEEFREE_CLIENT_SECRET = "super-secret-value";

    const fetchMock = vi.fn().mockResolvedValue(new Response("upstream error", { status: 500 }));
    const app = buildApp({ fetchImpl: fetchMock as unknown as typeof fetch });

    const res = await request(app)
      .post("/api/beefree/token")
      .set("Authorization", "Bearer valid-test-token")
      .send({});

    expect(res.status).toBe(502);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("BEEFREE_UPSTREAM_ERROR");
    expect(writeAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "beefree.token.failed",
        metadata: expect.objectContaining({
          orgId: "org-a",
          outcome: "upstream_error",
          upstreamStatus: 500,
        }),
      }),
    );
    expect(emitSecurityEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "provider.auth_failure",
        identity: "user-1",
        resource: "/api/beefree/token",
      }),
    );
  });

  it("enforces rate limiting with canonical 429 envelope", async () => {
    process.env.BEEFREE_CLIENT_ID = "test-client-id";
    process.env.BEEFREE_CLIENT_SECRET = "super-secret-value";

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ access_token: "bf-token-rl", v2: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const app = buildApp({
      fetchImpl: fetchMock as unknown as typeof fetch,
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });

    const r1 = await request(app)
      .post("/api/beefree/token")
      .set("Authorization", "Bearer valid-test-token")
      .send({});
    const r2 = await request(app)
      .post("/api/beefree/token")
      .set("Authorization", "Bearer valid-test-token")
      .send({});
    const r3 = await request(app)
      .post("/api/beefree/token")
      .set("Authorization", "Bearer valid-test-token")
      .send({});

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.success).toBe(false);
    expect(r3.body.error.code).toBe("RATE_LIMITED");
  });
});
