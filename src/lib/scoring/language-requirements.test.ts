import { describe, expect, it } from "vitest";

import type { ProfileData } from "@/lib/profile";

import type { FactorAnswers } from "./factors";
import { enforceExplicitLanguageLevels } from "./language-requirements";

const answers = (text: string, covered = true): FactorAnswers => ({
  requirements: [{ text, mustHave: true, covered, evidence: covered ? "Listed language" : null }],
  work: { value: 1, reason: "" },
  extra: { value: 1, reason: "" },
  education: { value: 1, reason: "" },
  seniority: { fit: "fits", reason: "" },
  location: { fit: "fits", reason: "" },
  thin: false,
});
const languages = (level: ProfileData["languages"][number]["level"], name = "Deutsch"): ProfileData["languages"] => [{ id: "test", name, level }];

describe("explicit language requirements", () => {
  it.each(["Deutschkenntnisse mindestens B2", "German (B2)", "Deutsch auf B2-Niveau", "German: at least B2"])("downgrades a lower recorded level for %s", (text) => {
    expect(enforceExplicitLanguageLevels(answers(text), languages("B1")).requirements[0]).toMatchObject({ covered: false, evidence: null });
  });

  it.each(["B2", "C1", "C2", "NATIVE"] as const)("does not downgrade sufficient proficiency %s", (level) => {
    const original = answers("German B2");
    expect(enforceExplicitLanguageLevels(original, languages(level, "German"))).toBe(original);
  });

  it("handles English aliases and never upgrades a model answer", () => {
    expect(enforceExplicitLanguageLevels(answers("English C1"), languages("B2", "Englisch")).requirements[0].covered).toBe(false);
    const original = answers("German B2", false);
    expect(enforceExplicitLanguageLevels(original, languages("C2"))).toBe(original);
  });

  it.each(["German or English B2", "Deutsch B2 oder C1", "German preferred", "German B2 and DATEV"])("leaves ambiguous requirements for review: %s", (text) => {
    const original = answers(text);
    expect(enforceExplicitLanguageLevels(original, languages("A1"))).toBe(original);
  });

  it("does not infer an absent or conflicting profile level", () => {
    const original = answers("German B2");
    expect(enforceExplicitLanguageLevels(original, [])).toBe(original);
    expect(enforceExplicitLanguageLevels(original, [...languages("B1"), ...languages("C1", "German")])).toBe(original);
  });
});
