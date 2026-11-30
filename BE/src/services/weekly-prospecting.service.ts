import { Prisma } from "@prisma/client";
import prisma from "../config/database";
import { currentOrganization } from "../context/request-context";
import type { WeeklyProspectingInput } from "../validators/campaign.validator";
import { ApiError } from "../utils/api-error";

function campaignConfig(input: WeeklyProspectingInput) {
  return {
    ...input,
    intervalHours: null,
    maxAiCalls: 40,
    maxGoogleCalls: 22,
    mode: "DRAFT_ONLY" as const,
    maxDailySends: 20,
    minQualificationConfidence: 0.8,
    minContactConfidence: 0.8,
    requireVerifiedContact: true,
    followUpEnabled: false,
  };
}

function formatSubmission(submission: {
  id: string;
  keyword: string;
  location: string;
  createdAt: Date;
  campaign: { id: string; name: string };
  run: { id: string; status: string; stage: string; errorMessage: string | null; search: { resultCount: number } | null; _count: { assessments: number } };
}) {
  return {
    id: submission.id,
    keyword: submission.keyword,
    location: submission.location,
    createdAt: submission.createdAt,
    campaignId: submission.campaign.id,
    campaignName: submission.campaign.name,
    runId: submission.run.id,
    status: submission.run.status,
    stage: submission.run.stage,
    errorMessage: submission.run.errorMessage,
    resultCount: submission.run.search?.resultCount ?? 0,
    assessmentCount: submission.run._count.assessments,
  };
}

function assertSameRequest(submission: { campaign: { config: Prisma.JsonValue } }, input: WeeklyProspectingInput) {
  const storedConfig = submission.campaign.config as Record<string, unknown>;
  const requestedConfig = campaignConfig(input);
  if (Object.entries(requestedConfig).some(([key, value]) => storedConfig[key] !== value)) {
    throw new ApiError(409, "This request key was already used for a different niche submission. Retry with a new request.");
  }
}

const submissionInclude = {
  campaign: { select: { id: true, name: true, config: true } },
  run: { select: { id: true, status: true, stage: true, errorMessage: true, search: { select: { resultCount: true } }, _count: { select: { assessments: true } } } },
} satisfies Prisma.WeeklyProspectingInclude;

export const weeklyProspectingService = {
  async submit(input: WeeklyProspectingInput, requestKey: string) {
    const organizationId = currentOrganization();
    const existing = await prisma.weeklyProspecting.findUnique({ where: { organizationId_requestKey: { organizationId, requestKey } }, include: submissionInclude });
    if (existing) {
      assertSameRequest(existing, input);
      return formatSubmission(existing);
    }

    const config = campaignConfig(input);
    const name = `Weekly: ${input.keyword} — ${input.location}`.slice(0, 120);
    try {
      const submission = await prisma.$transaction(async tx => {
        const campaign = await tx.campaign.create({
          data: { organizationId, name, config, status: "ACTIVE", nextRunAt: null },
        });
        const run = await tx.automationRun.create({
          data: {
            campaignId: campaign.id,
            requestKey,
            config: config as Prisma.InputJsonValue,
            campaignVersion: campaign.version,
            events: { create: { type: "QUEUED", message: "Weekly niche prospecting run queued in draft-only mode." } },
          },
        });
        return tx.weeklyProspecting.create({
          data: { organizationId, requestKey, keyword: input.keyword, location: input.location, campaignId: campaign.id, runId: run.id },
          include: submissionInclude,
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
      return formatSubmission(submission);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const duplicate = await prisma.weeklyProspecting.findUnique({ where: { organizationId_requestKey: { organizationId, requestKey } }, include: submissionInclude });
        if (duplicate) {
          assertSameRequest(duplicate, input);
          return formatSubmission(duplicate);
        }
      }
      throw error;
    }
  },

  async list(limit = 20) {
    const submissions = await prisma.weeklyProspecting.findMany({
      where: { organizationId: currentOrganization() },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: submissionInclude,
    });
    return submissions.map(formatSubmission);
  },
};
