/** @vitest-environment node */
import { describe, it, expect, beforeEach } from "vitest";
import { EventEmitter } from "node:events";
import type { Request, Response, NextFunction } from "express";
import { httpMetricsMiddleware } from "../http-metrics";
import { classifyRoute, registry, resetMetrics } from "../registry";

function fakeReq(path: string): Request {
  return { path, originalUrl: path } as unknown as Request;
}

function fakeRes(): Response & EventEmitter {
  const res = new EventEmitter() as Response & EventEmitter;
  res.statusCode = 200;
  return res;
}

async function run(path: string, status = 200): Promise<string> {
  const req = fakeReq(path);
  const res = fakeRes();
  let nexted = false;
  httpMetricsMiddleware(req, res, (() => {
    nexted = true;
  }) as NextFunction);
  expect(nexted).toBe(true);
  res.statusCode = status;
  res.emit("finish");
  return registry.metrics();
}

beforeEach(async () => {
  await resetMetrics();
});

describe("classifyRoute", () => {
  it("collapses paths to bounded route classes", () => {
    expect(classifyRoute("/api/world-model/projects")).toBe("api");
    expect(classifyRoute("/health")).toBe("health");
    expect(classifyRoute("/health/ready")).toBe("health");
    expect(classifyRoute("/metrics")).toBe("metrics");
    expect(classifyRoute("/assets/index-abc123.js")).toBe("static");
    expect(classifyRoute("/uploads/foo.png")).toBe("static");
    expect(classifyRoute("/")).toBe("other");
  });
});

describe("httpMetricsMiddleware", () => {
  it("records api route class with status class", async () => {
    const text = await run("/api/x", 200);
    expect(text).toContain('http_requests_total{route_class="api",status_class="2xx"}');
    expect(text).toContain("http_request_duration_seconds");
  });

  it("records health route class", async () => {
    const text = await run("/health/ready", 503);
    expect(text).toContain('route_class="health",status_class="5xx"');
  });

  it("records metrics route class", async () => {
    const text = await run("/metrics", 200);
    expect(text).toContain('route_class="metrics",status_class="2xx"');
  });

  it("records static route class and never leaks raw paths", async () => {
    const text = await run("/assets/index-abc123.js", 200);
    expect(text).toContain('route_class="static"');
    expect(text).not.toContain("index-abc123");
  });
});
