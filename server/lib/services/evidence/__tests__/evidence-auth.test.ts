/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import type { Request } from "express";
import { verifyEvidenceSignature } from "../evidence-auth";

const SECRET = "test-evidence-secret";

function fakeReq(opts: {
  secret?: string;
  signature?: string;
  rawBody?: string;
  body?: unknown;
}): Request {
  const req = {
    header: (name: string) =>
      name.toLowerCase() === "x-feex-evidence-signature" ? opts.signature : undefined,
    rawBody: opts.rawBody !== undefined ? Buffer.from(opts.rawBody, "utf8") : undefined,
    body: opts.body,
  } as unknown as Request & { rawBody?: Buffer };
  return req;
}

function sign(body: string, secret = SECRET): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

describe("verifyEvidenceSignature", () => {
  const prev = process.env.WORLD_MODEL_EVIDENCE_SECRET;

  beforeEach(() => {
    process.env.WORLD_MODEL_EVIDENCE_SECRET = SECRET;
  });

  afterEach(() => {
    if (prev === undefined) delete process.env.WORLD_MODEL_EVIDENCE_SECRET;
    else process.env.WORLD_MODEL_EVIDENCE_SECRET = prev;
  });

  it("returns not_configured when the secret is unset (route → 503)", () => {
    delete process.env.WORLD_MODEL_EVIDENCE_SECRET;
    const req = fakeReq({ signature: "abc", rawBody: "{}" });
    expect(verifyEvidenceSignature(req)).toBe("not_configured");
  });

  it("returns invalid when the signature header is missing", () => {
    const req = fakeReq({ rawBody: "{}" });
    expect(verifyEvidenceSignature(req)).toBe("invalid");
  });

  it("returns invalid on a wrong signature", () => {
    const req = fakeReq({ signature: "deadbeef".repeat(8), rawBody: "{}" });
    expect(verifyEvidenceSignature(req)).toBe("invalid");
  });

  it("returns invalid when signed with a different secret", () => {
    const body = JSON.stringify({ hello: "world" });
    const req = fakeReq({ signature: sign(body, "other-secret"), rawBody: body });
    expect(verifyEvidenceSignature(req)).toBe("invalid");
  });

  it("returns ok on a valid HMAC over the raw body", () => {
    const body = JSON.stringify({ events: [] });
    const req = fakeReq({ signature: sign(body), rawBody: body });
    expect(verifyEvidenceSignature(req)).toBe("ok");
  });

  it("falls back to JSON.stringify(req.body) when rawBody is absent", () => {
    const body = { events: [{ eventId: "evt-12345678" }] };
    const serialized = JSON.stringify(body);
    const req = fakeReq({ signature: sign(serialized), body });
    expect(verifyEvidenceSignature(req)).toBe("ok");
  });
});
