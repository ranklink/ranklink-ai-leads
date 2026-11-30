import { ApiError } from "../utils/api-error";
import type { NormalizedLead } from "../types/openstreetmap.types";

// Public global instances can be overloaded. Prefer a regional extract where
// the target market is known, then use global instances as fallbacks.
const GLOBAL_OVERPASS_URLS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const EUROPE_OVERPASS_URL = "https://ovp.dresel.systems/api/interpreter";
const ASIA_OVERPASS_URL = "https://ovp.dresel.systems/api-as/interpreter";
const GLOBAL_OVERPASS_REQUEST_TIMEOUT_MS = 12_000;
const REGIONAL_OVERPASS_REQUEST_TIMEOUT_MS = 30_000;
const REGIONAL_OVERPASS_QUERY_TIMEOUT_SECONDS = 25;
const EUROPE_LOCATION_PATTERN = /\b(armenia|monaco|albania|andorra|austria|belarus|belgium|bosnia|bulgaria|croatia|cyprus|czechia|denmark|estonia|finland|france|georgia|germany|greece|hungary|iceland|ireland|italy|latvia|liechtenstein|lithuania|luxembourg|malta|moldova|montenegro|netherlands|north macedonia|norway|poland|portugal|romania|san marino|serbia|slovakia|slovenia|spain|sweden|switzerland|ukraine|united kingdom|england|scotland|wales|vatican)\b/i;
const ASIA_LOCATION_PATTERN = /\b(india|bharat|karnataka|bengaluru|bangalore|mumbai|pune|hyderabad|chennai|delhi|kolkata|ahmedabad|jaipur|lucknow|kochi|thiruvananthapuram|nepal|pakistan|bangladesh|sri lanka|bhutan|maldives|china|japan|south korea|taiwan|thailand|vietnam|cambodia|laos|malaysia|singapore|indonesia|philippines|myanmar|afghanistan|iran|iraq|israel|jordan|lebanon|saudi arabia|united arab emirates|qatar|kuwait|oman|yemen|kazakhstan|uzbekistan|kyrgyzstan|tajikistan|turkmenistan|mongolia)\b/i;
const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 100;
type OverpassElement = { type: "node" | "way" | "relation"; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };
type CacheEntry = { expiresAt: number; elements: OverpassElement[] };
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<OverpassElement[]>>();
type NominatimPlace = { osm_type: string; osm_id: number; name?: string; display_name: string; category?: string; type?: string; lat: string; lon: string; extratags?: Record<string, string>; address?: { country_code?: string } };
const nominatimCache = new Map<string, { expiresAt: number; leads: NormalizedLead[] }>();
let nominatimQueue: Promise<void> = Promise.resolve();
let nextNominatimRequestAt = 0;
const COUNTRY_CODE_MATCHERS: Array<{ countryCode: string; pattern: RegExp }> = [
  { countryCode: "mc", pattern: /\bmonaco\b/i },
  { countryCode: "am", pattern: /\barmenia\b/i },
  { countryCode: "in", pattern: /\b(india|bharat)\b/i },
  { countryCode: "ca", pattern: /\bcanada\b/i },
  { countryCode: "us", pattern: /\b(united states|usa|u\.s\.)\b/i },
  { countryCode: "gb", pattern: /\b(united kingdom|uk|england|scotland|wales)\b/i },
  { countryCode: "fr", pattern: /\bfrance\b/i },
  { countryCode: "de", pattern: /\bgermany\b/i },
  { countryCode: "es", pattern: /\bspain\b/i },
  { countryCode: "it", pattern: /\bitaly\b/i },
  { countryCode: "ae", pattern: /\b(united arab emirates|uae)\b/i },
  { countryCode: "au", pattern: /\baustralia\b/i },
  { countryCode: "sg", pattern: /\bsingapore\b/i },
];

function regexEscape(value: string) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function tagsToLead(element: OverpassElement): NormalizedLead | null {
  const tags = element.tags ?? {};
  const name = tags.name?.trim();
  if (!name) return null;
  const addressParts = [tags["addr:housenumber"], tags["addr:street"], tags["addr:suburb"], tags["addr:city"], tags["addr:postcode"]].filter(Boolean);
  const category = ["amenity", "shop", "office", "craft", "healthcare", "tourism", "leisure", "beauty"].find(key => tags[key]) ?? null;
  const latitude = element.lat ?? element.center?.lat ?? null;
  const longitude = element.lon ?? element.center?.lon ?? null;
  const phone = tags.phone ?? tags["contact:phone"] ?? null;
  return {
    placeId: `${element.type}/${element.id}`, name, category: category ? tags[category] : null,
    primaryType: category, address: addressParts.length ? addressParts.join(", ") : null,
    latitude, longitude, phone, internationalPhone: phone,
    website: tags.website ?? tags["contact:website"] ?? tags.url ?? null,
    mapUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
    rating: null, reviewCount: 0, businessStatus: null, reviews: [],
  };
}

function buildQuery(keyword: string, location: string, limit: number) {
  const locationPattern = regexEscape(location.trim());
  const keywordPattern = regexEscape(keyword.trim());
  const area = /^monaco$/i.test(location.trim())
    ? 'area["ISO3166-1"="MC"][admin_level=2]->.searchArea;'
    : `area["name"~"^${locationPattern}$",i]["boundary"="administrative"]->.searchArea;`;
  const normalizedKeyword = keyword.trim().toLowerCase();
  const dentistTags = ["dentist", "dentists", "dental clinic", "dental clinics", "dentistry"].includes(normalizedKeyword)
    ? [["amenity", "dentist"], ["healthcare", "dentist"]]
    : null;
  const categoryKeys = ["amenity", "shop", "office", "craft", "healthcare", "tourism", "leisure", "beauty"];
  const matches = dentistTags
    ? dentistTags.map(([key, value]) => `nwr["${key}"="${value}"](area.searchArea);`).join("\n  ")
    : categoryKeys.flatMap(key => [
      `nwr["${key}"]["name"~"${keywordPattern}",i](area.searchArea);`,
      `nwr["${key}"~"${keywordPattern}",i](area.searchArea);`,
    ]).join("\n  ");
  return `[out:json][timeout:10];\n${area}\n(\n  ${matches}\n);\nout center tags ${Math.min(Math.max(limit * 5, 50), 200)};`;
}

function canRetryOnAnotherInstance(status: number) {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function getOverpassUrls(location?: string) {
  if (location && EUROPE_LOCATION_PATTERN.test(location)) return [EUROPE_OVERPASS_URL, ...GLOBAL_OVERPASS_URLS];
  if (location && ASIA_LOCATION_PATTERN.test(location)) return [ASIA_OVERPASS_URL, ...GLOBAL_OVERPASS_URLS];
  return GLOBAL_OVERPASS_URLS;
}

async function queryOverpass(query: string, location?: string): Promise<OverpassElement[]> {
  const cached = cache.get(query);
  if (cached && cached.expiresAt > Date.now()) return cached.elements;
  const pending = inFlight.get(query);
  if (pending) return pending;
  const request = (async () => {
    let lastError: unknown;
    const endpoints = getOverpassUrls(location);
    for (const [index, endpoint] of endpoints.entries()) {
      const isRegionalEndpoint = endpoint === EUROPE_OVERPASS_URL || endpoint === ASIA_OVERPASS_URL;
      const requestTimeoutMs = isRegionalEndpoint ? REGIONAL_OVERPASS_REQUEST_TIMEOUT_MS : GLOBAL_OVERPASS_REQUEST_TIMEOUT_MS;
      const endpointQuery = isRegionalEndpoint
        ? query.replace("[timeout:10]", `[timeout:${REGIONAL_OVERPASS_QUERY_TIMEOUT_SECONDS}]`)
        : query;
      try {
        const response = await fetch(endpoint, {
          method: "POST", signal: AbortSignal.timeout(requestTimeoutMs),
          headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", Accept: "application/json", "User-Agent": "Leado/1.0 (business discovery)" },
          body: new URLSearchParams({ data: endpointQuery }),
        });
        if (!response.ok) {
          console.warn("[Overpass response error]", response.status, new URL(endpoint).host);
          if (index < endpoints.length - 1 && canRetryOnAnotherInstance(response.status)) continue;
          throw new ApiError(response.status === 429 || response.status === 503 || response.status === 504 ? 503 : 502,
            "OpenStreetMap search is temporarily unavailable. Please retry shortly.");
        }
        const data = await response.json() as { elements?: OverpassElement[] };
        const elements = data.elements ?? [];
        if (!elements.length && isRegionalEndpoint && index < endpoints.length - 1) {
          console.info("[Overpass regional extract empty] Falling back to a global instance.", new URL(endpoint).host);
          continue;
        }
        if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
        cache.set(query, { elements, expiresAt: Date.now() + CACHE_TTL_MS });
        return elements;
      } catch (error) {
        lastError = error;
        if (error instanceof ApiError) throw error;
        console.warn("[Overpass request failed]", new URL(endpoint).host, error instanceof Error ? error.message : "unknown error");
        if (index === endpoints.length - 1) break;
      }
    }
    if (lastError instanceof ApiError) throw lastError;
    throw new ApiError(503, "OpenStreetMap search is temporarily unavailable. Please retry shortly.");
  })();
  inFlight.set(query, request);
  try { return await request; } finally { inFlight.delete(query); }
}

export async function searchPlaces(textQuery: string, pageSize: number): Promise<{ elements: Array<{ type: string; id: number }> }> {
  const separator = textQuery.lastIndexOf(" in ");
  if (separator < 1) throw new ApiError(400, "Search must include a business keyword and location.");
  const keyword = textQuery.slice(0, separator).trim();
  const location = textQuery.slice(separator + 4).trim();
  const elements = await queryOverpass(buildQuery(keyword, location, Math.min(pageSize, 200)), location);
  return { elements: elements.map(({ type, id }) => ({ type, id })) };
}

export async function getPlaceDetails(placeId: string): Promise<NormalizedLead> {
  const match = /^(node|way|relation)\/(\d+)$/.exec(placeId);
  if (!match) throw new ApiError(400, "Invalid OpenStreetMap place identifier.");
  const query = `[out:json][timeout:10];${match[1]}(${match[2]});out center tags;`;
  const element = (await queryOverpass(query)).find(item => `${item.type}/${item.id}` === placeId);
  if (!element) throw new ApiError(404, "Business no longer exists in OpenStreetMap.");
  const lead = tagsToLead(element);
  if (!lead) throw new ApiError(404, "OpenStreetMap entry has no business name.");
  return lead;
}

export function normalizePlace(place: NormalizedLead): NormalizedLead { return place; }

export async function searchAndEnrich(textQuery: string, totalLimit: number): Promise<NormalizedLead[]> {
  const separator = textQuery.lastIndexOf(" in ");
  if (separator < 1) throw new ApiError(400, "Search must include a business keyword and location.");
  const location = textQuery.slice(separator + 4).trim();
  const keyword = textQuery.slice(0, separator).trim();
  try {
    const elements = await queryOverpass(buildQuery(keyword, location, Math.min(totalLimit, 200)), location);
    const leads = elements.map(tagsToLead).filter((lead): lead is NormalizedLead => lead !== null).slice(0, totalLimit);
    if (leads.length) return leads;
  } catch (error) {
    if (!(error instanceof ApiError) || error.statusCode < 500) throw error;
    console.warn("[Nominatim fallback] Overpass unavailable; using country-bounded ranked matches only.");
  }
  return searchNominatim(keyword, location, totalLimit);
}

async function searchNominatim(keyword: string, location: string, limit: number): Promise<NormalizedLead[]> {
  const key = `${keyword.toLowerCase()}|${location.toLowerCase()}|${limit}`;
  const cached = nominatimCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.leads;
  const request = nominatimQueue.then(async () => {
    const delay = Math.max(0, nextNominatimRequestAt - Date.now());
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    nextNominatimRequestAt = Date.now() + 1_100;
    const countryCode = COUNTRY_CODE_MATCHERS.find(item => item.pattern.test(location))?.countryCode;
    const params = new URLSearchParams({ q: `${keyword} ${location}`, format: "jsonv2", addressdetails: "1", extratags: "1", limit: String(Math.min(Math.max(limit, 10), 40)) });
    if (countryCode) params.set("countrycodes", countryCode);
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { Accept: "application/json", "User-Agent": "Leado/1.0 (business discovery; https://ranklink-ai-leads.vercel.app)" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error(`Nominatim returned ${response.status}`);
    const results = await response.json() as NominatimPlace[];
    const countryMatched = results.filter(place => !countryCode || place.address?.country_code?.toLowerCase() === countryCode);
    const leads = countryMatched.map(place => {
      const type = place.osm_type.toLowerCase();
      const tags = place.extratags ?? {};
      const phone = tags.phone ?? tags["contact:phone"] ?? null;
      return {
        placeId: `${type}/${place.osm_id}`, name: place.name?.trim() || place.display_name.split(",")[0],
        category: place.type ?? place.category ?? null, primaryType: place.category ?? null,
        address: place.display_name, latitude: Number(place.lat), longitude: Number(place.lon), phone,
        internationalPhone: phone, website: tags.website ?? tags["contact:website"] ?? tags.url ?? null,
        mapUrl: `https://www.openstreetmap.org/${type}/${place.osm_id}`, rating: null, reviewCount: 0,
        businessStatus: null, reviews: [],
      } satisfies NormalizedLead;
    }).filter(lead => lead.name && Number.isFinite(lead.latitude) && Number.isFinite(lead.longitude)).slice(0, limit);
    if (nominatimCache.size >= MAX_CACHE_ENTRIES) nominatimCache.delete(nominatimCache.keys().next().value!);
    nominatimCache.set(key, { leads, expiresAt: Date.now() + CACHE_TTL_MS });
    return leads;
  });
  nominatimQueue = request.then(() => undefined, () => undefined);
  try {
    return await request;
  } catch (error) {
    console.warn("[Nominatim request failed]", error instanceof Error ? error.message : "unknown error");
    throw new ApiError(503, "OpenStreetMap search is temporarily unavailable. Please retry shortly.");
  }
}
