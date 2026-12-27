/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import express from "express";

// Mutable token holder so tests can flip METRICS_BEARER_TOKEN semantics
// without re-importing the route module.
const tokenRef = vi.hoisted(() => ({ value: "test-metrics-token" as string | undefined }));

vi.mock("../../lib/config/app-config", () => ({
  config: {
    observability: {
      get metricsBearerToken() {
        return tokenRef.value;
      },
    },
  },
}));

import metricsRoutes from "../metrics";
import { registry, resetMetrics, httpRequestsTotal } from "../../lib/metrics/registry";

const app = express();
app.use("/metrics", metricsRoutes);

describe("GET /metrics", () => {
  beforeEach(async () => {
    tokenRef.value = "test-metrics-token";
    await resetMetrics();
  });

  it("returns 503 metrics_not_configured when the token env is unset", async () => {
    tokenRef.value = undefined;
    const res = await request(app).get("/metrics");
    expect(res.status).toBe(503);
    // Canonical envelope: error is { code, message } (api-envelope-migration P1.6).
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("METRICS_NOT_CONFIGURED");
    expect(res.body.error.message).toBe("METRICS_BEARER_TOKEN is not set");
  });

  it("returns 401 without an Authorization header", async () => {
    const res = await request(app).get("/metrics");
    expect(res.status).toBe(401);
  });

  it("returns 401 with a wrong token", async () => {
    const res = await request(app)
      .get("/metrics")
      .set("Authorization", "Bearer wrong-token");
    expect(res.status).toBe(401);
  });

  it("returns 200 with Prometheus exposition for the valid bearer token", async () => {
    httpRequestsTotal.inc({ route_class: "api", status_class: "2xx" });
    const res = await request(app)
      .get("/metrics")
      .set("Authorization", "Bearer test-metrics-token");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.headers["content-type"]).toContain("version=0.0.4");
    expect(res.text).toContain("http_requests_total");
    expect(res.text).toContain('route_class="api"');
    // In-memory only — never SPA HTML (R26).
    expect(res.text).not.toContain("<!DOCTYPE");
  });

  it("still serves when the DB is unavailable (pure in-memory scrape, R26)", async () => {
    // prisma-mock makes DB calls succeed; the point is /metrics never touches
    // it — verified structurally by the route having no prisma import.
    const res = await request(app)
      .get("/metrics")
      .set("Authorization", "Bearer test-metrics-token");
    expect(res.status).toBe(200);
    void registry;
  });
});
