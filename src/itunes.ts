export interface AppListingRecord {
  recordType: 'app';
  country: string;
  keyword: string | null;
  rank: number | null;
  appId: string;
  appName: string | null;
  developer: string | null;
  bundleId: string | null;
  category: string | null;
  price: number | null;
  currency: string | null;
  averageRating: number | null;
  ratingCount: number | null;
  version: string | null;
  appUrl: string | null;
  updatedAt: string;
}

export interface AppReviewRecord {
  recordType: 'review';
  country: string;
  keyword: string | null;
  rank: number | null;
  appId: string;
  appName: string | null;
  reviewId: string;
  reviewRating: number;
  version: string | null;
  reviewTitle: string;
  reviewContent: string;
  reviewAuthor: string;
  updatedAt: string;
  appUrl: string | null;
}

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function mapItunesApp(
  raw: Record<string, unknown>,
  country: string,
  keyword: string | null,
  rank: number | null
): AppListingRecord {
  return {
    recordType: 'app',
    country,
    keyword,
    rank,
    appId: String(raw.trackId ?? ''),
    appName: typeof raw.trackName === 'string' ? raw.trackName : null,
    developer: typeof raw.sellerName === 'string' ? raw.sellerName : typeof raw.artistName === 'string' ? raw.artistName : null,
    bundleId: typeof raw.bundleId === 'string' ? raw.bundleId : null,
    category: typeof raw.primaryGenreName === 'string' ? raw.primaryGenreName : null,
    price: typeof raw.price === 'number' ? raw.price : null,
    currency: typeof raw.currency === 'string' ? raw.currency : null,
    averageRating: typeof raw.averageUserRating === 'number' ? Number(raw.averageUserRating.toFixed(2)) : null,
    ratingCount: typeof raw.userRatingCount === 'number' ? raw.userRatingCount : null,
    version: typeof raw.version === 'string' ? raw.version : null,
    appUrl: typeof raw.trackViewUrl === 'string' ? raw.trackViewUrl : null,
    updatedAt: typeof raw.currentVersionReleaseDate === 'string' ? raw.currentVersionReleaseDate : new Date().toISOString(),
  };
}

/**
 * Searches Apple App Store via iTunes Search API and returns ranked ASO listing records.
 */
export async function searchAppStoreAso(options: {
  keyword: string;
  country?: string;
  limit?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<AppListingRecord[]> {
  const country = (options.country ?? 'us').toLowerCase().slice(0, 2);
  const limit = Math.max(1, Math.min(options.limit ?? 10, 50));
  const fetchImpl = options.fetchImpl ?? fetch;
  const qs = new URLSearchParams({
    term: options.keyword.trim(),
    entity: 'software',
    country,
    limit: String(limit),
  });
  const res = await fetchImpl(`https://itunes.apple.com/search?${qs.toString()}`, {
    headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
  });
  if (!res.ok) throw new Error(`iTunes search HTTP ${res.status}`);
  const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
  return (data.results ?? []).map((r, idx) => mapItunesApp(r, country, options.keyword.trim(), idx + 1));
}

/**
 * Looks up metadata for an exact numeric Apple App Store track ID.
 */
export async function lookupAppById(options: {
  appId: string;
  country?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<AppListingRecord | null> {
  const cleanId = options.appId.replace(/\D/g, '');
  if (!cleanId) return null;
  const country = (options.country ?? 'us').toLowerCase().slice(0, 2);
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(`https://itunes.apple.com/lookup?id=${cleanId}&country=${country}`, {
    headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
  });
  if (!res.ok) throw new Error(`iTunes lookup HTTP ${res.status}`);
  const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
  const first = data.results?.[0];
  return first ? mapItunesApp(first, country, null, null) : null;
}

/**
 * Computes 1-to-5 star count distribution across extracted reviews.
 */
export function computeRatingBreakdown(reviews: Array<Pick<AppReviewRecord, 'reviewRating'>>): Record<string, number> {
  const counts: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  for (const r of reviews) {
    const k = String(Math.max(1, Math.min(5, Math.round(r.reviewRating))));
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
}

/**
 * Fetches paginated customer reviews from Apple App Store RSS JSON feed.
 */
export async function fetchAppStoreReviews(options: {
  appId: string;
  appName?: string | null;
  appUrl?: string | null;
  country?: string;
  maxReviews?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ reviews: AppReviewRecord[]; ratingBreakdown: Record<string, number> }> {
  const cleanId = options.appId.replace(/\D/g, '');
  if (!cleanId) return { reviews: [], ratingBreakdown: computeRatingBreakdown([]) };
  const country = (options.country ?? 'us').toLowerCase().slice(0, 2);
  const maxReviews = Math.max(1, Math.min(options.maxReviews ?? 15, 100));
  const fetchImpl = options.fetchImpl ?? fetch;
  const reviews: AppReviewRecord[] = [];
  const maxPages = Math.min(3, Math.ceil(maxReviews / 50));

  for (let page = 1; page <= maxPages; page++) {
    const url = `https://itunes.apple.com/${country}/rss/customerreviews/page=${page}/id=${cleanId}/sortby=mostrecent/json`;
    const res = await fetchImpl(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
    });
    if (!res.ok) break;
    const json = (await res.json()) as { feed?: { entry?: Array<Record<string, unknown>> | Record<string, unknown> } };
    const rawEntries = json.feed?.entry;
    const entries = Array.isArray(rawEntries) ? rawEntries : rawEntries ? [rawEntries] : [];
    const reviewEntries = entries.filter((e) => e['im:rating']);
    if (reviewEntries.length === 0) break;

    for (const e of reviewEntries) {
      const label = (obj: unknown): string =>
        obj && typeof obj === 'object' && 'label' in obj ? String((obj as { label: unknown }).label ?? '') : '';
      const authorObj = e.author && typeof e.author === 'object' ? (e.author as Record<string, unknown>) : {};
      reviews.push({
        recordType: 'review',
        country,
        keyword: null,
        rank: null,
        appId: cleanId,
        appName: options.appName ?? null,
        reviewId: label(e.id),
        reviewRating: Number(label(e['im:rating'])) || 0,
        version: label(e['im:version']) || null,
        reviewTitle: label(e.title),
        reviewContent: label(e.content),
        reviewAuthor: label(authorObj.name),
        updatedAt: label(e.updated) || new Date().toISOString(),
        appUrl: options.appUrl ?? `https://apps.apple.com/${country}/app/id${cleanId}`,
      });
      if (reviews.length >= maxReviews) break;
    }
    if (reviews.length >= maxReviews) break;
  }

  return { reviews, ratingBreakdown: computeRatingBreakdown(reviews) };
}
