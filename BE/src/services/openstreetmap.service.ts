import { ApiError } from "../utils/api-error";
import type { NormalizedLead } from "../types/openstreetmap.types";

const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 100;
type OverpassElement = { type: "node" | "way" | "relation"; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };
type CacheEntry = { expiresAt: number; elements: OverpassElement[] };
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<OverpassElement[]>>();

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
  const categoryKeys = ["amenity", "shop", "office", "craft", "healthcare", "tourism", "leisure", "beauty"];
  const matches = categoryKeys.flatMap(key => [
    `nwr["${key}"]["name"~"${keywordPattern}",i](area.searchArea);`,
    `nwr["${key}"~"${keywordPattern}",i](area.searchArea);`,
  ]).join("\n  ");
  return `[out:json][timeout:25];\n${area}\n(\n  ${matches}\n);\nout center tags ${Math.min(Math.max(limit * 5, 100), 500)};`;
}

async function queryOverpass(query: string): Promise<OverpassElement[]> {
  const cached = cache.get(query);
  if (cached && cached.expiresAt > Date.now()) return cached.elements;
  const pending = inFlight.get(query);
  if (pending) return pending;
  const request = (async () => {
    let response: Response;
    try {
      response = await fetch(OVERPASS_URL, {
        method: "POST", signal: AbortSignal.timeout(35_000),
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", Accept: "application/json", "User-Agent": "Leado/1.0 (business discovery)" },
        body: new URLSearchParams({ data: query }),
      });
    } catch (error) {
      console.error("[Overpass request failed]", error instanceof Error ? error.message : "unknown error");
      throw new ApiError(502, "OpenStreetMap search is temporarily unavailable. Please retry shortly.");
    }
    if (!response.ok) {
      console.error("[Overpass response error]", response.status);
      throw new ApiError(response.status === 429 || response.status === 504 ? 503 : 502, "OpenStreetMap search is busy. Please retry shortly.");
    }
    const data = await response.json() as { elements?: OverpassElement[] };
    const elements = data.elements ?? [];
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(query, { elements, expiresAt: Date.now() + CACHE_TTL_MS });
    return elements;
  })();
  inFlight.set(query, request);
  try { return await request; } finally { inFlight.delete(query); }
}

export async function searchPlaces(textQuery: string, pageSize: number): Promise<{ elements: Array<{ type: string; id: number }> }> {
  const separator = textQuery.lastIndexOf(" in ");
  if (separator < 1) throw new ApiError(400, "Search must include a business keyword and location.");
  const keyword = textQuery.slice(0, separator).trim();
  const location = textQuery.slice(separator + 4).trim();
  const elements = await queryOverpass(buildQuery(keyword, location, pageSize));
  return { elements: elements.map(({ type, id }) => ({ type, id })) };
}

export async function getPlaceDetails(placeId: string): Promise<NormalizedLead> {
  const match = /^(node|way|relation)\/(\d+)$/.exec(placeId);
  if (!match) throw new ApiError(400, "Invalid OpenStreetMap place identifier.");
  const query = `[out:json][timeout:20];${match[1]}(${match[2]});out center tags;`;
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
  const elements = await queryOverpass(buildQuery(textQuery.slice(0, separator), textQuery.slice(separator + 4), totalLimit));
  return elements.map(tagsToLead).filter((lead): lead is NormalizedLead => lead !== null).slice(0, totalLimit);
}
