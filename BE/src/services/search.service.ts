import { searchRepository } from "../repositories/search.repository";
import { leadRepository } from "../repositories/lead.repository";
import { searchAndEnrich } from "./openstreetmap.service";
import { searchGooglePlaces } from "./google-places.service";
import { calculateLeadScore } from "./lead-scoring.service";
import { detectOpportunities, opportunitySummary } from "./opportunity.service";
import { ApiError } from "../utils/api-error";
import prisma from "../config/database";
import type { SearchLeadsInput } from "../validators/lead-search.validator";

export class SearchService {
  async searchLeads(input: SearchLeadsInput) {
    const textQuery = `${input.keyword} in ${input.location}`;
    if (input.provider === "GOOGLE_PLACES") {
      const normalized = await searchGooglePlaces(textQuery, input.limit);
      const filtered = (input.website === "HAS_WEBSITE"
        ? normalized.filter((lead) => Boolean(lead.website))
        : input.website === "NO_WEBSITE"
          ? normalized.filter((lead) => !lead.website)
          : normalized).slice(0, input.limit);
      const leads = filtered.map((lead) => {
        const score = calculateLeadScore({ website: lead.website, rating: lead.rating, reviewCount: lead.reviewCount, phone: lead.phone, businessStatus: lead.businessStatus });
        const opportunities = detectOpportunities({ website: lead.website, reviewCount: lead.reviewCount, rating: lead.rating, phone: lead.phone });
        return {
          ...lead,
          id: lead.placeId,
          websiteExists: Boolean(lead.website),
          leadScore: score,
          opportunitySummary: opportunitySummary(opportunities),
          opportunities,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      });
      return {
        searchId: null,
        provider: input.provider,
        keyword: input.keyword,
        location: input.location,
        status: "COMPLETED",
        resultCount: leads.length,
        leads,
      };
    }

    // Create search record as PENDING then PROCESSING
    const search = await searchRepository.create({
      keyword: input.keyword,
      location: input.location,
      websiteFilter: input.website,
      requestedCount: input.limit,
      status: "PROCESSING",
    });

    try {
      const normalized = await searchAndEnrich(textQuery, Math.min(Math.max(input.limit * 5, 100), 500));

      // Apply filters that are lead-level
      let filtered = normalized;

      if (input.website === "HAS_WEBSITE") {
        filtered = filtered.filter((l) => !!l.website);
      } else if (input.website === "NO_WEBSITE") {
        filtered = filtered.filter((l) => !l.website);
      }
      filtered = filtered.slice(0, input.limit);

      // Upsert each lead
      const leadIds: string[] = [];
      const leadsForResponse: any[] = [];

      for (const n of filtered) {
        const score = calculateLeadScore({
          website: n.website,
          rating: n.rating,
          reviewCount: n.reviewCount,
          phone: n.phone,
          businessStatus: n.businessStatus,
        });

        const opportunities = detectOpportunities({
          website: n.website,
          reviewCount: n.reviewCount,
          rating: n.rating,
          phone: n.phone,
        });

        const summary = opportunitySummary(opportunities);
        const websiteExists = !!n.website;

        const lead = await leadRepository.upsertLead({
          placeId: n.placeId,
          name: n.name,
          category: n.category,
          primaryType: n.primaryType,
          address: n.address,
          latitude: n.latitude,
          longitude: n.longitude,
          phone: n.phone,
          internationalPhone: n.internationalPhone,
          website: n.website,
          mapUrl: n.mapUrl,
          rating: n.rating,
          reviewCount: n.reviewCount,
          businessStatus: n.businessStatus,
          websiteExists,
          leadScore: score,
          opportunitySummary: summary,
        });

        // Upsert reviews if available
        if (n.reviews && n.reviews.length > 0) {
          await leadRepository.upsertReviews(lead.id, n.reviews);
        }

        leadIds.push(lead.id);
        leadsForResponse.push({ ...lead, opportunities });
      }

      // Create relationships
      await searchRepository.addLeads(search.id, leadIds);

      // Update search record
      const updated = await searchRepository.update(search.id, {
        status: "COMPLETED",
        resultCount: leadsForResponse.length,
      });

      return {
        searchId: search.id,
        keyword: input.keyword,
        location: input.location,
        status: "COMPLETED",
        resultCount: leadsForResponse.length,
        leads: leadsForResponse,
      };
    } catch (error: unknown) {
      await searchRepository.update(search.id, {
        status: "FAILED",
        errorMessage: error instanceof Error ? error.message : "Search failed",
      });
      if (error instanceof ApiError) throw error;
      throw new ApiError(500, "Search failed. Please try again.");
    }
  }

  async getSearches(page: number, limit: number) {
    const { items, total } = await searchRepository.findMany(page, limit);
    const pagination = {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    };
    return { items, pagination };
  }

  async getSearchById(id: string) {
    const search = await searchRepository.findById(id);
    if (!search) return null;
    const leads = search.leads.map((sl: any) => {
      const lead = sl.lead;
      const opportunities = detectOpportunities({
        website: lead.website,
        reviewCount: lead.reviewCount,
        rating: lead.rating,
        phone: lead.phone,
      });
      return { ...lead, opportunities };
    });
    return {
      ...search,
      leads,
    };
  }
}

export const searchService = new SearchService();
