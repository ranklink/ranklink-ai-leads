import assert from "assert";
import { normalizePlace } from "../src/services/openstreetmap.service";

const business = {
  placeId: "node/123",
  name: "Café Monaco",
  category: "cafe",
  primaryType: "amenity",
  address: "1 Avenue Example, Monaco",
  latitude: 43.7384,
  longitude: 7.4246,
  phone: "+377 00 00 00 00",
  internationalPhone: "+377 00 00 00 00",
  website: null,
  mapUrl: "https://www.openstreetmap.org/node/123",
  rating: null,
  reviewCount: 0,
  businessStatus: null,
  reviews: [],
};

assert.equal(normalizePlace(business).placeId, "node/123");
assert.equal(normalizePlace(business).rating, null);
assert.equal(normalizePlace(business).website, null);
