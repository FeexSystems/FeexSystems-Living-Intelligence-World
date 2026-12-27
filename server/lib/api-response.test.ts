import { describe, it, expect, vi } from "vitest";
import type { Request, Response } from "express";
import { sendOk, sendError } from "./api-response";

function mockRes() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as Response & { statusCode: number; body: any };
}

const req = { headers: {}, id: "req-test-1" } as unknown as Request;

describe("sendOk", () => {
  it("emits { success: true, data, meta }", () => {
    const res = mockRes();
    sendOk(req, res, { items: [1, 2] });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({ items: [1, 2] });
    expect(res.body.meta.timestamp).toBeTruthy();
    expect(res.body.meta.requestId).toBe("req-test-1");
  });

  it("honors custom status", () => {
    const res = mockRes();
    sendOk(req, res, { id: "x" }, { status: 201 });
    expect(res.statusCode).toBe(201);
  });
});

describe("sendError", () => {
  it("wraps string errors with a status-derived code", () => {
    const res = mockRes();
    sendError(req, res, 404, "project not found");
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: { code: "NOT_FOUND", message: "project not found" },
      meta: expect.objectContaining({ timestamp: expect.any(String) }),
    });
  });

  it("passes through structured error bodies", () => {
    const res = mockRes();
    sendError(req, res, 503, {
      code: "GPU_TIER_WARMING",
      message: "warming",
      retryable: true,
    });
    expect(res.body.error).toEqual({
      code: "GPU_TIER_WARMING",
      message: "warming",
      retryable: true,
    });
  });
});
