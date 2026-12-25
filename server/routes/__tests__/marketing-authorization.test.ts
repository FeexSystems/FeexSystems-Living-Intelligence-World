/**
 * @vitest-environment node
 * F07-a / F07-b authorization regression tests.
 *
 * F07-a: writes to canonical marketing records require ADMIN/SUPER_ADMIN.
 *        Reads remain authenticated-only. Telemetry ingestion stays public.
 * F07-b: telemetry GET endpoints (entity events, stats) require authentication.
 *
 * The auth mock is REALISTIC: 401 without a Bearer token, and the role is taken
 * from an `x-test-role` header so the REAL `authorize` middleware enforces
 * USER vs ADMIN — a mock that always passed would miss the gate entirely.
 */
import request from "supertest";
import { createServer } from "../../index";

const app = createServer();

vi.mock("../../lib/middleware/auth.middleware", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/middleware/auth.middleware")>();
  return {
    ...actual,
    authMiddleware: async (req: any, res: any, next: any) => {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required" });
        return;
      }
      req.user = {
        id: "test-user-id",
        email: "test@example.com",
        firstName: "Test",
        lastName: "User",
        role: req.headers["x-test-role"] === "ADMIN" ? "ADMIN" : "USER",
      };
      next();
    },
  };
});

// Canonical marketing service — avoid a live DB; only the methods exercised
// by the allowed-path assertions need stubs.
vi.mock("../../lib/marketing/marketing.service", () => ({
  MarketingService: class {
    listProducts = vi.fn().mockResolvedValue([]);
    getProduct = vi.fn().mockResolvedValue(null);
    createProduct = vi.fn().mockResolvedValue({ id: "prod_test" });
    listContent = vi.fn().mockResolvedValue([]);
    createContent = vi.fn().mockResolvedValue({ id: "asset_test" });
    listClaims = vi.fn().mockResolvedValue([]);
    createClaim = vi.fn().mockResolvedValue({ id: "claim_test" });
    listCampaigns = vi.fn().mockResolvedValue([]);
    createCampaign = vi.fn().mockResolvedValue({ id: "camp_test" });
  },
}));

vi.mock("../../lib/marketing/opportunity-engine.service", () => ({
  detectOpportunities: vi.fn().mockResolvedValue([]),
  createRecyclingStub: vi.fn().mockResolvedValue("stub_test_id"),
}));

vi.mock("../../lib/marketing/telemetry.service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/marketing/telemetry.service")>();
  return {
    ...actual,
    MarketingTelemetryService: class {
      ingestEvent = vi.fn().mockResolvedValue({ id: "evt_test" });
      getEventsByEntity = vi.fn().mockResolvedValue([{ id: "evt_1" }]);
      getEventCounts = vi.fn().mockResolvedValue({ total: 1 });
    },
  };
});

const auth = { Authorization: "Bearer test-token" };
const admin = { ...auth, "x-test-role": "ADMIN" };

describe("F07-a canonical marketing write authorization", () => {
  it("rejects a plain authenticated USER writing a canonical product", async () => {
    const res = await request(app)
      .post("/api/marketing/products")
      .set(auth)
      .send({ name: "X" });
    expect(res.status).toBe(403);
  });

  it("rejects a plain authenticated USER on other canonical writes", async () => {
    for (const path of ["/content", "/claims", "/campaigns", "/audiences", "/features", "/topics", "/channels/bootstrap"]) {
      const res = await request(app).post(`/api/marketing${path}`).set(auth).send({});
      expect(res.status, path).toBe(403);
    }
  });

  it("rejects a USER on graph mutations and intelligence recycle", async () => {
    const res1 = await request(app)
      .post("/api/marketing/graph/evidence/propagate")
      .set(auth)
      .send({});
    expect(res1.status).toBe(403);

    const res2 = await request(app)
      .post("/api/marketing/graph/claims/c1/about")
      .set(auth)
      .send({});
    expect(res2.status).toBe(403);

    const res3 = await request(app)
      .post("/api/marketing/intelligence/recycle")
      .set(auth)
      .send({ parentAssetId: "a1" });
    expect(res3.status).toBe(403);
  });

  it("allows an ADMIN to create a canonical product", async () => {
    const res = await request(app)
      .post("/api/marketing/products")
      .set(admin)
      .send({ name: "X", slug: "x" });
    // 201 = reached the handler; 400 = reached schema validation. Both prove
    // the admin gate passed. 401/403 would mean the gate rejected.
    expect([201, 400]).toContain(res.status);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it("keeps canonical reads authenticated-but-not-admin", async () => {
    const res = await request(app).get("/api/marketing/products").set(auth);
    expect(res.status).toBe(200);
  });

  it("still rejects anonymous requests to canonical reads and writes", async () => {
    expect((await request(app).get("/api/marketing/products")).status).toBe(401);
    expect((await request(app).post("/api/marketing/products").send({})).status).toBe(401);
  });
});

describe("F07-b telemetry read authorization", () => {
  it("rejects anonymous telemetry reads", async () => {
    expect(
      (await request(app).get("/api/marketing/telemetry/events/entity/product/p1")).status
    ).toBe(401);
    expect((await request(app).get("/api/marketing/telemetry/stats")).status).toBe(401);
  });

  it("allows authenticated telemetry reads", async () => {
    const res = await request(app)
      .get("/api/marketing/telemetry/events/entity/product/p1")
      .set(auth);
    expect(res.status).toBe(200);

    const stats = await request(app).get("/api/marketing/telemetry/stats").set(auth);
    expect(stats.status).toBe(200);
  });

  it("keeps anonymous telemetry ingestion public", async () => {
    const res = await request(app)
      .post("/api/marketing/telemetry/events")
      .send({ eventType: "content.viewed", metadata: {} });
    expect(res.status).not.toBe(401);
    expect([201, 400]).toContain(res.status);
  });
});
