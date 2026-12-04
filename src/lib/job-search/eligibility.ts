import germanPlaces from "./german-places.json";
import { POSTED_WITHIN, type FoundPosting, type SearchQuery } from "./search";

export type EligibilityEvidence = { employment?: "part" | "full" | "both"; coordinates?: [number, number]; expiresAt?: string };
export type Eligibility = { status: "eligible" | "unverified" | "rejected"; reasons: string[] };
type Point = [number, number];

const fold = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const places = new Map<string, { state: string; point: Point }[]>();
for (const row of germanPlaces) {
  const [name, state, lat, lon] = row as [string, string, number, number];
  const key = fold(name);
  const known = places.get(key) ?? [];
  known.push({ state: fold(state), point: [lat, lon] });
  places.set(key, known);
}
const aliases: Record<string, string> = { muenchen: "munich", koeln: "cologne", nuernberg: "nuremberg" };

function germanPoint(place: string): Point | null {
  // Avoid guessing which branch of a multi-site posting is offered.
  if (/[\/;|]/.test(place)) return null;
  const [name, ...qualifiers] = place.split(",").map(fold);
  const key = name.replace(/^\d{5}\s+/, "");
  const candidates = places.get(aliases[key] ?? key) ?? [];
  const hint = qualifiers.join(" ");
  const matching = candidates.filter((candidate) => hint.includes(candidate.state));
  const options = matching.length ? matching : candidates;
  return options.length === 1 ? options[0].point : null;
}

function km(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Use title and explicit employment/working-time lines; not incidental references
// to part-time colleagues, benefits or a previous role in the description.
const PART = /\b(?:teilzeit|part[\s-]?time)\b|teil[\s/-]*(?:oder[\s/-]*)?vollzeit|voll[\s/-]*(?:oder[\s/-]*)?teilzeit/i;
const FULL = /\b(?:vollzeit|full[\s-]?time)\b/i;
const HOURS = /(?<![\d.,])(\d{1,2})(?:\s*(?:-|–|bis|to)\s*(\d{1,2}))?\s*(?:stunden\s*(?:pro|je|in der)?\s*woche|wochenstunden|std\.?\s*\/?\s*woche|h\s*\/\s*woche|hours?\s*(?:per|a|\/)\s*week)\b/gi;

function explicitHours(posting: FoundPosting): [number, number] | null {
  const text = posting.title + "\n" + posting.description;
  // Do not turn an open-ended limit into an exact number of hours.
  if (/\b(?:bis zu|mindestens|höchstens|up to|at least|at most|ab|ca\.?)\s+\d{1,2}\s*(?:stunden|wochenstunden|std|h\b|hours)/i.test(text)) return null;
  const matches = [...text.matchAll(HOURS)].map((m) => [Number(m[1]), Number(m[2] ?? m[1])] as [number, number]).filter(([a,b]) => a > 0 && b >= a && b <= 60);
  if (!matches.length || matches.some(([a,b]) => a !== matches[0][0] || b !== matches[0][1])) return null;
  return matches[0];
}

/** Deterministic eligibility at search time. Provider metadata is evidence,
 * not the request filter itself. Unknown values never become confirmed matches.
 * German radius checks use straight-line place-centre distances, with a
 * two-kilometre review band around the boundary for approximate locations.
 */
export function assessEligibility(posting: FoundPosting, query: SearchQuery, evidence: EligibilityEvidence = {}, now = new Date()): Eligibility {
  const rejected: string[] = [], unknown: string[] = [];
  if (evidence.expiresAt && Date.parse(evidence.expiresAt) < now.getTime()) rejected.push("explicitly expired");
  const days = POSTED_WITHIN.find((option) => option.value === query.postedWithin)?.days;
  if (days) {
    const posted = posting.postedAt ? Date.parse(posting.postedAt) : NaN;
    if (!Number.isFinite(posted) || posted > now.getTime()) unknown.push("publication date");
    else if (now.getTime() - posted > days * 86_400_000) rejected.push("outside publication window");
  }

  if (query.country === "de" && query.place && query.radiusKm !== null && !query.remoteOnly) {
    const centre = germanPoint(query.place);
    // For a single worksite use reported coordinates if present; for multiple sites
    // or ambiguous place strings keep it for review, not for automatic qualification.
    const named = germanPoint(posting.place);
    const reported = evidence.coordinates;
    const inconsistent = named && reported && km(named, reported) > 15;
    const point = /[\/;|]/.test(posting.place) || inconsistent ? null : reported ?? named;
    if (!centre || !point || !posting.place.trim()) unknown.push("location or radius");
    else {
      const distance = km(centre, point);
      if (distance > query.radiusKm + 2) rejected.push("outside radius");
      else if (distance >= query.radiusKm - 2) unknown.push("near radius boundary");
    }
  }

  const hours = explicitHours(posting);
  if (query.partTimeOnly) {
    const explicit = [posting.title, ...posting.description.split(/\r?\n/).filter((line) => /^(?:\s*[-•*]\s*)?(?:arbeitszeit|beschäftigungsart|beschäftigungsumfang|employment type|working hours|job type)\s*[:–-]/i.test(line))].join(" ");
    const textPart = PART.test(explicit), textFull = FULL.test(explicit);
    const textBoth = textPart && textFull;
    const negativePart = /\b(?:keine|kein|nicht in)\s+teilzeit\b|\bteilzeit\s+(?:nicht möglich|ausgeschlossen)\b|\bno part[\s-]?time\b/i.test(explicit);
    const part = textPart || evidence.employment === "part" || evidence.employment === "both";
    const full = textFull || evidence.employment === "full";
    if (negativePart) {
      if (evidence.employment === "part" || evidence.employment === "both") unknown.push("conflicting employment type");
      else rejected.push("part-time explicitly excluded");
    } else if ((evidence.employment === "full" && textPart && !textBoth) || (textFull && !textPart && (evidence.employment === "part" || evidence.employment === "both"))) {
      unknown.push("conflicting employment type");
    } else if (!part && full) rejected.push("full-time only");
    else if (!part) unknown.push("part-time not confirmed");
  }
  if (query.minWeeklyHours !== undefined || query.maxWeeklyHours !== undefined) {
    const min = query.minWeeklyHours ?? 0, max = query.maxWeeklyHours ?? 60;
    if (!hours || min > max) unknown.push("weekly hours not confirmed");
    else if (hours[1] < min || hours[0] > max) rejected.push("outside weekly hours");
    else if (hours[0] < min || hours[1] > max) unknown.push("weekly hours only partly overlap");
  }
  return rejected.length ? { status: "rejected", reasons: rejected } : unknown.length ? { status: "unverified", reasons: unknown } : { status: "eligible", reasons: [] };
}

export function eligiblePage(postings: readonly FoundPosting[], query: SearchQuery, evidence: Record<string, EligibilityEvidence> = {}, now = new Date()) {
  const selected: FoundPosting[] = [];
  let rejected = 0, unverified = 0, eligible = 0;
  const reasons = new Map<string, number>();
  for (const posting of postings) {
    const result = assessEligibility(posting, query, evidence[posting.externalId], now);
    if (result.status === "rejected") rejected++;
    else if (result.status === "unverified") unverified++;
    else eligible++;
    for (const reason of result.reasons) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    if (result.status === (query.unverifiedOnly ? "unverified" : "eligible")) selected.push(posting);
  }
  const note = rejected || unverified || query.unverifiedOnly
    ? "Eligibility: " + eligible + " eligible, " + unverified + " unverified, " + rejected + " rejected. " +
      (query.unverifiedOnly ? "Review only; check each posting manually. " : "Unverified postings are excluded; run a separate unverified-only search to review them. ") +
      [...reasons].map(([reason, count]) => reason + ": " + count).join("; ")
    : undefined;
  return { postings: selected, note };
}
