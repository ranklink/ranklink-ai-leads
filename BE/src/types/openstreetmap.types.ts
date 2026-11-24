export interface NormalizedLead {
  placeId: string;
  name: string;
  category: string | null;
  primaryType: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  internationalPhone: string | null;
  website: string | null;
  mapUrl: string | null;
  rating: number | null;
  reviewCount: number;
  businessStatus: string | null;
  reviews?: NormalizedReview[];
}

export interface NormalizedReview {
  author: string | null;
  rating: number | null;
  comment: string | null;
  publishedAt: Date | null;
}
