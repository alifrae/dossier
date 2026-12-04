import "server-only";

import { createHash } from "node:crypto";

import { logServerError } from "@/lib/log";

import { adapterFor as portalAdapterFor, portalVersion } from "@/lib/portals/adapters";

import type { PortalFields } from "@/lib/portals/engine";

import type { RequestContext } from "./adapter";
import { cached, remember } from "./cache";
import { JobSearchError, jobSearchError } from "./errors";
import { eligiblePage } from "./eligibility";
import { fitsExperience } from "./experience";
import { postingKey, type FoundPosting, type JobSource, type SearchPage, type SearchQuery } from "./search";
import { sourceCovers } from "./sources";

// Searching the chosen job source from the server (E14-1). Results are
// cached for half an hour; failures come back as JobSearchError with a
// message for the screen, and the ones that point at a problem with the
// source are logged, without the search.

export type { RequestContext } from "./adapter";
export { JobSearchError } from "./errors";

/** Every portal runs on the portal engine (E22-2), a built-in or one the user added (E23-3); its credentials are its fields' values. */
function adapterFor(source: JobSource) {
  const adapter = portalAdapterFor(source);
  if (!adapter) throw jobSearchError("off", source);
  return adapter;
}

/** Logs failures that say something about the source; a wrong key or a used-up quota is the user's to fix. */
async function logged<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof JobSearchError && (error.problem === "changed" || error.problem === "unavailable")) {
      logServerError("job search", new Error(error.detail ?? error.message));
    }
    throw error;
  }
}

/** One page of postings for `query` from `source`, from the cache when it was asked for in the last half hour. */
export async function searchPostings(
  source: JobSource,
  credentials: PortalFields,
  query: SearchQuery,
  next: string | null = null,
  context: RequestContext = {},
): Promise<SearchPage> {
  if (!sourceCovers(source, query.country)) throw jobSearchError("country", source, { country: query.country });
  const adapter = adapterFor(source);
  // The fields are in the key as a digest, so a changed list of boards asks again.
  const fieldsDigest = createHash("sha256").update(JSON.stringify(credentials)).digest("hex").slice(0, 16);
  // Local review and weekly-hours limits do not change the provider request.
  const providerQuery = { ...query, unverifiedOnly: undefined, minWeeklyHours: undefined, maxWeeklyHours: undefined };
  const key = `search:${source}@${portalVersion(source)}:${fieldsDigest}:${JSON.stringify(providerQuery)}:${next ?? ""}`;
  const hit = cached<SearchPage>(key);
  const found = hit ?? await logged(() => adapter.search(query, credentials, next, context));
  if (!hit) remember(key, found);
  // Recheck age even on a cached page. One validation path for GUI, MCP and Agent.
  const { postings, note } = eligiblePage(found.postings.filter((posting) => fitsExperience(posting, query)), query, found.eligibilityEvidence);
  const combined = [found.note, note, query.country !== "de" && query.place && query.radiusKm !== null && !query.remoteOnly ? "Local radius validation is currently available only for Germany; verify the portal's distance." : undefined].filter(Boolean).join(" ");
  return { postings, next: found.next, ...(combined ? { note: combined } : {}) };
}

/** The whole text of a posting: its own description when that's complete, else fetched; null when it can't be had. */
export async function postingDetails(
  source: JobSource,
  credentials: PortalFields,
  posting: FoundPosting,
  context: RequestContext = {},
): Promise<string | null> {
  if (posting.complete) return posting.description;
  const key = `details:${postingKey(posting)}`;
  const hit = cached<string>(key);
  if (hit) return hit;
  const text = await logged(() => adapterFor(source).details(posting, credentials, context));
  if (text) remember(key, text);
  return text;
}

/** "Test connection" in Settings → Job search: throws a JobSearchError when the source or the key doesn't work. */
export async function testSource(source: JobSource, credentials: PortalFields, context: RequestContext = {}): Promise<void> {
  await logged(() => adapterFor(source).test(credentials, context));
}
