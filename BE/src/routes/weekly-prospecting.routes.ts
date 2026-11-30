import { Router } from "express";
import { z } from "zod";
import { weeklyProspectingSchema } from "../validators/campaign.validator";
import { weeklyProspectingService } from "../services/weekly-prospecting.service";
import { asyncHandler } from "../utils/async-handler";

const router = Router();
const requestKeySchema = z.string().min(8).max(100).regex(/^[a-zA-Z0-9:_-]+$/);

router.get("/weekly-prospecting", asyncHandler(async (req, res) => {
  const limit = z.coerce.number().int().min(1).max(50).default(20).parse(req.query.limit);
  res.json({ success: true, data: await weeklyProspectingService.list(limit) });
}));

router.post("/weekly-prospecting", asyncHandler(async (req, res) => {
  const input = weeklyProspectingSchema.parse(req.body);
  const requestKey = requestKeySchema.parse(req.header("Idempotency-Key"));
  const submission = await weeklyProspectingService.submit(input, requestKey);
  res.status(202).json({ success: true, data: submission });
}));

export default router;
