// legal-min: the facts on the page "Как это работает и конфиденциальность" come from the code
// (lib/privacy/facts.ts). These tests pin them to the engine's own defaults, so the page and the
// code cannot drift apart silently: if a default changes, the page changes with it, and this test
// shows what the page now says.
import { afterEach, describe, expect, it, vi } from "vitest";

import { spaceTtlMs } from "@/lib/byok/visitor-space";
import { briefMaxBudgetUsd, getMaxBudgetUsd } from "@/lib/council/budget-guard";
import { COUNCIL_ROLES } from "@/lib/council/registry";
import {
  MODEL_CALLS_PER_COUNCIL,
  companyForModel,
  councilModels,
  privacyFacts,
} from "@/lib/privacy/facts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("privacy page facts", () => {
  it("default values equal the engine's defaults", () => {
    vi.stubEnv("COUNCIL_BYOK_TTL_HOURS", "");
    vi.stubEnv("COUNCIL_MAX_BUDGET_USD", "");
    vi.stubEnv("COUNCIL_BRIEF_MAX_BUDGET_USD", "");
    vi.stubEnv("COUNCIL_MODE", "");

    const facts = privacyFacts();
    expect(facts.mode).toBe("owner");
    expect(facts.ttlHours).toBe(24);
    expect(facts.ttlHours * 3600 * 1000).toBe(spaceTtlMs());
    expect(facts.councilBudgetUsd).toBe(8);
    expect(facts.councilBudgetUsd).toBe(getMaxBudgetUsd());
    expect(facts.briefBudgetUsd).toBe(1);
    expect(facts.briefBudgetUsd).toBe(briefMaxBudgetUsd());
    expect(facts.expertCount).toBe(COUNCIL_ROLES.length);
    expect(facts.expertCount).toBe(5);
  });

  it("follows the server settings (lifetime, caps, mode)", () => {
    vi.stubEnv("COUNCIL_BYOK_TTL_HOURS", "6");
    vi.stubEnv("COUNCIL_MAX_BUDGET_USD", "2.5");
    vi.stubEnv("COUNCIL_MODE", "byok");

    const facts = privacyFacts();
    expect(facts.ttlHours).toBe(6);
    expect(facts.councilBudgetUsd).toBe(2.5);
    expect(facts.mode).toBe("byok");
  });

  it("model calls per council: 5 brief + 5 round 1 + 1 comparison + 5 round 2 + 1 chair", () => {
    // The same numbers the full-path e2e (customer-path.spec.ts) counts in the stub log.
    expect(MODEL_CALLS_PER_COUNCIL).toBe(5 + 5 + 1 + 5 + 1);
  });

  it("model companies with the default models: every model has a known company name", () => {
    const models = councilModels();
    for (const role of COUNCIL_ROLES) expect(models).toContain(role.model);
    // Fallbacks of lib/council/model-capabilities.ts are included.
    expect(models).toContain("google/gemini-2.5-flash");
    for (const model of models) {
      expect(companyForModel(model), model).not.toBe(model.split("/")[0]);
    }
    expect([...privacyFacts().companies].sort()).toEqual(
      ["Anthropic", "Google", "Moonshot AI", "OpenAI", "Z.ai"].sort(),
    );
  });

  it("an unknown model prefix is shown as is (never hidden)", () => {
    expect(companyForModel("mistralai/mistral-large")).toBe("mistralai");
  });
});
