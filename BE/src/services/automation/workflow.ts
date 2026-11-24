import type { AutomationRun, Campaign, Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../config/database";
import { runRepository } from "../../repositories/run.repository";
import { leadRepository } from "../../repositories/lead.repository";
import { searchAndEnrich, getPlaceDetails, normalizePlace } from "../openstreetmap.service";
import type { NormalizedLead } from "../../types/openstreetmap.types";
import { calculateLeadScore } from "../lead-scoring.service";
import { detectOpportunities, opportunitySummary } from "../opportunity.service";
import { campaignConfigSchema } from "../../validators/campaign.validator";
import { enqueueResearch } from "../agents/agent-workflow.service";
import { BudgetExceeded, RunStopped } from "./policy";
import { currentOrganization } from "../../context/request-context";

const candidateSchema = z.array(z.union([
  z.string().min(1).max(255),
  z.object({ placeId: z.string().min(1), name: z.string().min(1) }).passthrough(),
])).max(100);
function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
export async function executeWorkflow(run: AutomationRun & { campaign: Campaign }) {
  const config = campaignConfigSchema.parse(run.config);
  const token = run.leaseToken!;
  const fence = <T>(operation: (tx: Prisma.TransactionClient) => Promise<T>) => runRepository.fenced(run.id, token, operation);
  const reservePlaces = () => runRepository.reserveCall(run.id, token, "placesCalls", config.maxGoogleCalls);

  if (!run.searchId) {
    run.searchId = await fence(async tx => {
      const search = await tx.leadSearch.create({ data: { organizationId: currentOrganization(), keyword: config.keyword, location: config.location, websiteFilter: config.website, requestedCount: config.limit, status: "PROCESSING" } });
      await tx.automationRun.update({ where: { id: run.id }, data: { searchId: search.id, events: { create: { type: "DISCOVERY", message: "Searching OpenStreetMap for campaign targets" } } } });
      return search.id;
    });
  }
  let candidates: Array<string | NormalizedLead>;
  if (run.discoveryData === null) {
    await reservePlaces();
    const discovered = await searchAndEnrich(`${config.keyword} in ${config.location}`, Math.min(Math.max(config.limit * 5, 50), 100));
    candidates = discovered.filter(lead => config.website === "ANY" || (config.website === "HAS_WEBSITE") === !!lead.website).slice(0, config.limit);
    await fence(tx => tx.automationRun.update({ where: { id: run.id }, data: { discoveryData: toJson(candidates) } }));
  } else candidates = candidateSchema.parse(run.discoveryData) as Array<string | NormalizedLead>;

  for (const candidate of candidates) {
    await fence(async () => undefined);
    const placeId = typeof candidate === "string" ? candidate : candidate.placeId;
    const enrolled = await prisma.searchLead.findFirst({ where: { searchId: run.searchId, lead: { organizationId: currentOrganization(), placeId } } });
    if (enrolled) continue;
    if (typeof candidate === "string") await reservePlaces();
    const normalized = typeof candidate === "string" ? normalizePlace(await getPlaceDetails(placeId)) : normalizePlace(candidate);
    if (!normalized.placeId) throw new Error("INVALID_PLACE_RESPONSE");
    const matches = (config.website === "ANY" || (config.website === "HAS_WEBSITE") === !!normalized.website);
    if (!matches) continue;
    const score = calculateLeadScore(normalized);
    const opportunities = opportunitySummary(detectOpportunities(normalized));
    // Upsert is scoped and repeatable. Enrollment is committed under the run lease below.
    const { reviews, ...fields } = normalized;
    const lead = await leadRepository.upsertLead({ ...fields, websiteExists: !!normalized.website, leadScore: score, opportunitySummary: opportunities });
    await fence(async tx => {
      if (reviews?.length) {
        await tx.review.deleteMany({ where: { leadId: lead.id } });
        await tx.review.createMany({ data: reviews.map(review => ({ ...review, leadId: lead.id })) });
      }
      await tx.searchLead.upsert({ where: { searchId_leadId: { searchId: run.searchId!, leadId: lead.id } }, create: { searchId: run.searchId!, leadId: lead.id }, update: {} });
      await tx.leadAssessment.upsert({ where: { runId_leadId: { runId: run.id, leadId: lead.id } }, create: { runId: run.id, leadId: lead.id }, update: {} });
    });
  }
  await fence(async tx => {
    await tx.leadSearch.update({ where: { id: run.searchId! }, data: { status: "COMPLETED", resultCount: await tx.searchLead.count({ where: { searchId: run.searchId! } }) } });
    await tx.automationRun.update({ where: { id: run.id }, data: { stage: "QUALIFICATION", events: { create: { type: "QUALIFICATION", message: "Assessing discovered businesses and preparing reviewable drafts" } } } });
  });

  const pending = await prisma.leadAssessment.findMany({ where: { runId: run.id, status: "PENDING" } });
  for (const assessment of pending) {
    await fence(async () => undefined);
    await enqueueResearch({ leadId: assessment.leadId, campaignId: run.campaignId, automationRunId: run.id, assessmentId: assessment.id, idempotencyKey: `research:${assessment.id}:1` });
  }
  await fence(async tx => {
    await tx.automationRun.update({ where: { id: run.id }, data: pending.length ? { status: "WAITING", stage: "RESEARCH", leaseToken: null, leaseUntil: null, events: { create: { type: "AGENTS_QUEUED", message: `${pending.length} leads queued for research and qualification.` } } } : { status: "COMPLETED", stage: "REVIEW", finishedAt: new Date(), leaseToken: null, leaseUntil: null } });
  });
}
