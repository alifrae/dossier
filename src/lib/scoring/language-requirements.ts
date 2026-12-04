import type { ProfileData } from "@/lib/profile";

import type { FactorAnswers } from "./factors";

// A narrow deterministic safeguard for explicitly stated CEFR levels.
// Only unambiguous single-language requirements are handled here; compound
// requirements, alternatives and qualitative levels stay with the scorer.
const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2", "NATIVE"];
const ALIASES = {
  de: /^(?:deutsch(?:kenntnisse)?|german(?: language skills)?)$/i,
  en: /^(?:englisch(?:kenntnisse)?|english(?: language skills)?)$/i,
} as const;

const REQUIREMENT = /^(deutsch(?:kenntnisse)?|german(?: language skills)?|englisch(?:kenntnisse)?|english(?: language skills)?)\s*[:–-]?\s*(?:auf\s+|at\s+|mindestens\s+|at least\s+|minimum\s+|niveau\s+|level\s+)*(?:\(\s*)?([ABC][12])(?:\s*\))?(?:\s*[-–]?\s*(?:niveau|level|oder höher|or higher))?\s*[.!]?$/i;

function languageKey(name: string): keyof typeof ALIASES | null {
  return ALIASES.de.test(name.trim()) ? "de" : ALIASES.en.test(name.trim()) ? "en" : null;
}

/** Never upgrades a model answer. Downgrade only when the structured profile
 * explicitly lists a lower proficiency than an unambiguous CEFR requirement.
 * Missing, conflicting or ambiguous evidence remains for the scorer/reviewer.
 */
export function enforceExplicitLanguageLevels(answers: FactorAnswers, languages: ProfileData["languages"]): FactorAnswers {
  let changed = false;
  const requirements = answers.requirements.map((requirement) => {
    if (!requirement.covered) return requirement;
    const match = REQUIREMENT.exec(requirement.text.trim());
    if (!match) return requirement;
    const key = languageKey(match[1]);
    const known = languages.filter((language) => languageKey(language.name) === key);
    if (!key || known.length !== 1) return requirement;
    const actual = LEVELS.indexOf(known[0].level);
    const minimum = LEVELS.indexOf(match[2].toUpperCase());
    if (actual < 0 || minimum < 0 || actual >= minimum) return requirement;
    changed = true;
    return { ...requirement, covered: false, evidence: null };
  });
  return changed ? { ...answers, requirements } : answers;
}
