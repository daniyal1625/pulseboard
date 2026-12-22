import { createHash } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import { DEV_SESSION_SECRET, getServerEnv, parseRetentionDays } from "@/lib/env";
import {
  deriveWriteKey,
  hashToken,
  hashWriteKey,
  isValidAdoptTokenFormat,
  isValidWriteKeyFormat,
  newOwnerToken,
  signSessionToken,
  verifySessionToken,
} from "@/lib/projects";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("session signing", () => {
  it("signs and verifies owner tokens, rejecting tampering", () => {
    const token = newOwnerToken();
    const signed = signSessionToken(token, "unit-test-secret-0123456789abcdef");
    expect(verifySessionToken(signed, "unit-test-secret-0123456789abcdef")).toBe(token);
    expect(verifySessionToken(`${signed}x`, "unit-test-secret-0123456789abcdef")).toBeNull();
    expect(verifySessionToken(signed.replace(/^./, (c) => (c === "a" ? "b" : "a")), "unit-test-secret-0123456789abcdef")).toBeNull();
    expect(verifySessionToken(signed, "different-secret-0123456789abcdefgh")).toBeNull();
  });

  it("rejects malformed cookie values", () => {
    for (const value of [undefined, null, "", "no-dot", ".mac", "token.", "a.b.c", "x".repeat(500)]) {
      expect(verifySessionToken(value, "unit-test-secret-0123456789abcdef")).toBeNull();
    }
  });

  it("hashes tokens with SHA-256 and derives distinct write keys", () => {
    const a = newOwnerToken();
    const b = newOwnerToken();
    expect(hashToken(a)).toBe(createHash("sha256").update(a).digest("hex"));
    expect(deriveWriteKey(a)).toBe(deriveWriteKey(a));
    expect(deriveWriteKey(a)).not.toBe(deriveWriteKey(b));
    expect(deriveWriteKey(a)).not.toBe(a);
    expect(hashWriteKey(deriveWriteKey(a))).not.toBe(deriveWriteKey(a));
    expect(isValidWriteKeyFormat(deriveWriteKey(a))).toBe(true);
    expect(isValidAdoptTokenFormat(a)).toBe(true);
    expect(isValidAdoptTokenFormat("too-short")).toBe(false);
  });
});

describe("server env preflight", () => {
  it("refuses missing, short or placeholder session secrets in production", () => {
    process.env = { ...process.env, NODE_ENV: "production" };
    process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/db";
    delete process.env.SESSION_SECRET;
    expect(() => getServerEnv()).toThrow(/SESSION_SECRET/);

    process.env.SESSION_SECRET = "short";
    expect(() => getServerEnv()).toThrow(/SESSION_SECRET/);

    process.env.SESSION_SECRET = "replace-with-at-least-32-random-characters";
    expect(() => getServerEnv()).toThrow(/SESSION_SECRET/);

    process.env.SESSION_SECRET = "x".repeat(32);
    expect(() => getServerEnv()).toThrow(/SESSION_SECRET/);

    process.env.SESSION_SECRET = "ab".repeat(16);
    expect(() => getServerEnv()).toThrow(/SESSION_SECRET/);

    process.env.SESSION_SECRET = "kR8vQ2mN7xP4sT9wL3zB6cF1hJ5dY0uAe";
    expect(getServerEnv().sessionSecret).toBe(process.env.SESSION_SECRET);
    expect(getServerEnv().isProduction).toBe(true);
  });

  it("requires DATABASE_URL and a valid retention window", () => {
    process.env = { ...process.env, NODE_ENV: "development" };
    delete process.env.DATABASE_URL;
    expect(() => getServerEnv()).toThrow(/DATABASE_URL/);
    process.env.DATABASE_URL = "mysql://nope";
    expect(() => getServerEnv()).toThrow(/postgres/);
    process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/db";
    expect(parseRetentionDays(undefined)).toBe(30);
    expect(parseRetentionDays("7")).toBe(7);
    expect(() => parseRetentionDays("0")).toThrow();
    expect(() => parseRetentionDays("366")).toThrow();
    expect(() => parseRetentionDays("1.5")).toThrow();
  });

  it("falls back to the dev-only secret outside production", () => {
    process.env = { ...process.env, NODE_ENV: "development" };
    process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/db";
    process.env.SESSION_SECRET = "replace-with-at-least-32-random-characters";
    expect(getServerEnv().sessionSecret).toBe(DEV_SESSION_SECRET);
  });
});
