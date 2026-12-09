// lib/council/duplicate-guard.ts — identity of a Round 1 input and the
// filesystem claim that lets only one identical run start.

import { existsSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createSandbox, type Sandbox } from "./helpers/sandbox";

type GuardModule = typeof import("@/lib/council/duplicate-guard");

let sandbox: Sandbox;
let guard: GuardModule;

beforeAll(async () => {
  sandbox = await createSandbox();
  guard = await import("@/lib/council/duplicate-guard");
});

afterAll(async () => {
  await sandbox.cleanup();
});

const CHALLENGE = "Should we move our monolith to microservices this year?";

describe("duplicate-guard: identity", () => {
  it("is deterministic: same challenge and type -> same hash and councilId", () => {
    const a = guard.createCouncilDuplicateIdentity(CHALLENGE, "architecture");
    const b = guard.createCouncilDuplicateIdentity(CHALLENGE, "architecture");
    expect(a).toEqual(b);
    expect(a.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.councilId).toBe(`council-${a.inputHash.slice(0, 32)}`);
  });

  it("trims surrounding whitespace before hashing", () => {
    const a = guard.createCouncilDuplicateIdentity(CHALLENGE, "architecture");
    const b = guard.createCouncilDuplicateIdentity(`  \n${CHALLENGE}\t `, "architecture");
    expect(b.inputHash).toBe(a.inputHash);
  });

  it("changes when the council type or the text changes", () => {
    const base = guard.createCouncilDuplicateIdentity(CHALLENGE, "architecture");
    expect(guard.createCouncilDuplicateIdentity(CHALLENGE, "business").inputHash).not.toBe(base.inputHash);
    expect(guard.createCouncilDuplicateIdentity(`${CHALLENGE}!`, "architecture").inputHash).not.toBe(base.inputHash);
  });

  it("changes when a role model changes (models are part of the immutable input)", async () => {
    const base = guard.createCouncilDuplicateIdentity(CHALLENGE, "architecture");
    process.env.COUNCIL_MODEL_CHIEF_CRITIC = "openai/gpt-4o";
    try {
      vi.resetModules();
      const fresh: GuardModule = await import("@/lib/council/duplicate-guard");
      expect(fresh.createCouncilDuplicateIdentity(CHALLENGE, "architecture").inputHash).not.toBe(base.inputHash);
    } finally {
      delete process.env.COUNCIL_MODEL_CHIEF_CRITIC;
    }
  });

  it("rejects a challenge shorter than 10 or longer than 30 000 characters (after trim)", () => {
    expect(() => guard.createCouncilDuplicateIdentity("   short   ", "architecture")).toThrow("Invalid Council challenge.");
    // abuse-guard: limit = question 30 000 + brief/answers 20 000 (ABUSE_MAX_CHALLENGE_CHARS).
    expect(() => guard.createCouncilDuplicateIdentity("x".repeat(30_001), "architecture")).not.toThrow();
    expect(() => guard.createCouncilDuplicateIdentity("x".repeat(50_001), "architecture")).toThrow("Invalid Council challenge.");
    expect(() => guard.createCouncilDuplicateIdentity("x".repeat(10), "architecture")).not.toThrow();
    expect(() => guard.createCouncilDuplicateIdentity("x".repeat(30_000), "architecture")).not.toThrow();
  });
});

describe("duplicate-guard: claim", () => {
  it("first claim wins, second identical claim is refused, release frees it", async () => {
    const identity = guard.createCouncilDuplicateIdentity(`${CHALLENGE} #claim-1`, "architecture");

    expect(await guard.claimCouncilDuplicate(identity)).toBe(true);
    expect(existsSync(path.join(sandbox.dataDir, "council-claims", identity.inputHash))).toBe(true);
    expect(await guard.claimCouncilDuplicate(identity)).toBe(false);

    await guard.releaseCouncilDuplicateClaim(identity);
    expect(existsSync(path.join(sandbox.dataDir, "council-claims", identity.inputHash))).toBe(false);
    expect(await guard.claimCouncilDuplicate(identity)).toBe(true);
  });

  it("exactly one of 20 parallel identical claims wins", async () => {
    const identity = guard.createCouncilDuplicateIdentity(`${CHALLENGE} #claim-parallel`, "security");
    const results = await Promise.all(
      Array.from({ length: 20 }, () => guard.claimCouncilDuplicate(identity)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("releasing a claim that does not exist is a no-op", async () => {
    const identity = guard.createCouncilDuplicateIdentity(`${CHALLENGE} #never-claimed`, "business");
    await expect(guard.releaseCouncilDuplicateClaim(identity)).resolves.toBeUndefined();
  });
});
