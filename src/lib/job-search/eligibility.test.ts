import { describe, expect, it } from "vitest";

import { assessEligibility, eligiblePage } from "./eligibility";
import { EMPTY_QUERY, type FoundPosting, type SearchQuery } from "./search";

const now = new Date("2026-12-04T12:00:00Z");
const query: SearchQuery = { ...EMPTY_QUERY, keywords: "Buchhaltung", country: "de", place: "Bietigheim-Bissingen", radiusKm: 25, postedWithin: "month", partTimeOnly: true };
const posting: FoundPosting = { source: "JSEARCH", externalId: "1", title: "Buchhalterin Teilzeit", company: "Example", place: "Kornwestheim, Deutschland", remote: false, salary: "", postedAt: "2026-11-30T10:00:00Z", url: "", via: "", description: "", complete: true };
const assess = (change: Partial<FoundPosting>, q = query) => assessEligibility({ ...posting, ...change }, q, {}, now);

describe("job eligibility", () => {
  it("keeps local recent part-time jobs and excludes unrelated cities and stale postings", () => {
    expect(assess({}).status).toBe("eligible");
    expect(assess({ place: "Hamburg" }).status).toBe("rejected");
    expect(assess({ place: "München" }).status).toBe("rejected");
    expect(assessEligibility({ ...posting, place: "Hamburg" }, query, { coordinates: [48.967, 9.133] }, now).status).toBe("unverified");
    expect(assessEligibility(posting, query, { expiresAt: "2026-12-01T00:00:00Z" }, now).status).toBe("rejected");
    expect(assess({ title: "Buchhalter Teilzeit nicht möglich" }).status).toBe("rejected");
    expect(assess({ place: "Düsseldorf" }).status).toBe("rejected");
    expect(assess({ postedAt: "2026-07-07T10:00:00Z" }).status).toBe("rejected");
    expect(assess({ place: "Pleidelsheim" }).status).toBe("eligible");
  });
  it("separates uncertainty from eligibility", () => {
    expect(assess({ place: "Unrecognised village" }).status).toBe("unverified");
    expect(assess({ place: "Stuttgart / Hamburg" }).status).toBe("unverified");
    expect(assess({ postedAt: null }).status).toBe("unverified");
    expect(assess({ title: "Buchhalter", description: "We work with part-time colleagues." }).status).toBe("unverified");
    expect(assess({ title: "Buchhalter Vollzeit" }).status).toBe("rejected");
    expect(assess({ title: "Buchhalter Teil-/Vollzeit" }).status).toBe("eligible");
  });
  it("uses explicit provider metadata instead of trusting a query filter", () => {
    expect(assessEligibility({ ...posting, title: "Buchhalter" }, query, { employment: "part" }, now).status).toBe("eligible");
    expect(assessEligibility({ ...posting, title: "Buchhalter Teilzeit" }, query, { employment: "full" }, now).status).toBe("unverified");
  });
  it("checks explicitly stated weekly hours conservatively", () => {
    const hours = { ...query, minWeeklyHours: 20, maxWeeklyHours: 30 };
    expect(assess({ description: "25 Stunden pro Woche" }, hours).status).toBe("eligible");
    expect(assess({ description: "35 Wochenstunden" }, hours).status).toBe("rejected");
    expect(assess({ description: "15–25 Stunden pro Woche" }, hours).status).toBe("unverified");
    expect(assess({}, hours).status).toBe("unverified");
  });
  it("keeps a separate review page and counts discarded rows", () => {
    const rows = [posting, { ...posting, externalId: "2", postedAt: null }, { ...posting, externalId: "3", place: "Berlin" }];
    expect(eligiblePage(rows, query, {}, now)).toMatchObject({ postings: [posting], note: expect.stringContaining("1 eligible, 1 unverified, 1 rejected") });
    expect(eligiblePage(rows, { ...query, unverifiedOnly: true }, {}, now).postings.map((row) => row.externalId)).toEqual(["2"]);
  });
});
