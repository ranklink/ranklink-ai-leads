import { env } from "../config/env";
import type { NormalizedLead } from "../types/openstreetmap.types";
import { ApiError } from "../utils/api-error";

const SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.types",
  "places.primaryType",
  "places.formattedAddress",
  "places.location",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.rating",
  "places.userRatingCount",
  "places.businessStatus",
  "places.googleMapsUri",
  "nextPageToken",
].join(",");

interface GooglePlace {
  id?: string;
  displayName?: { text?: string };
  types?: string[];
  primaryType?: string;
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  businessStatus?: string;
  googleMapsUri?: string;
}

interface GoogleSearchResponse {
  places?: GooglePlace[];
  nextPageToken?: string;
}

function normalizePlace(place: GooglePlace): NormalizedLead | null {
  if (!place.id || !place.displayName?.text) return null;
  const types = place.types ?? [];
  return {
    placeId: `google:${place.id}`,
    name: place.displayName.text,
    category: place.primaryType ?? types[0] ?? null,
    primaryType: place.primaryType ?? null,
    address: place.formattedAddress ?? null,
    latitude: place.location?.latitude ?? null,
    longitude: place.location?.longitude ?? null,
    phone: place.nationalPhoneNumber ?? place.internationalPhoneNumber ?? null,
    internationalPhone: place.internationalPhoneNumber ?? null,
    website: place.websiteUri ?? null,
    mapUrl: place.googleMapsUri ?? `https://www.google.com/maps/search/?api=1&query_place_id=${encodeURIComponent(place.id)}`,
    rating: place.rating ?? null,
    reviewCount: place.userRatingCount ?? 0,
    businessStatus: place.businessStatus ?? null,
    reviews: [],
  };
}

export async function searchGooglePlaces(textQuery: string, totalLimit: number): Promise<NormalizedLead[]> {
  if (!env.GOOGLE_PLACES_API_KEY) {
    throw new ApiError(503, "Google Places is not configured. Add GOOGLE_PLACES_API_KEY to the backend environment and restart the backend.");
  }

  const places: GooglePlace[] = [];
  let pageToken: string | undefined;
  const resultLimit = Math.min(totalLimit, 60);

  do {
    const pageSize = Math.min(resultLimit - places.length, 20);
    const response = await fetch(SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": env.GOOGLE_PLACES_API_KEY,
        "X-Goog-FieldMask": FIELD_MASK,
      },
      body: JSON.stringify({ textQuery, pageSize, ...(pageToken ? { pageToken } : {}) }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new ApiError(503, "Google Places search timed out or could not be reached. Please retry shortly.");
    });

    if (!response.ok) {
      const status = response.status;
      if (status === 429 || status >= 500) throw new ApiError(503, "Google Places is temporarily unavailable. Please retry shortly.");
      console.error("[Google Places request rejected]", status);
      throw new ApiError(502, "Google Places rejected the search. Check the API key, Places API access, and billing configuration.");
    }

    const data = await response.json() as GoogleSearchResponse;
    places.push(...(data.places ?? []));
    pageToken = data.nextPageToken;
  } while (pageToken && places.length < resultLimit);

  return places.map(normalizePlace).filter((lead): lead is NormalizedLead => lead !== null).slice(0, resultLimit);
}
