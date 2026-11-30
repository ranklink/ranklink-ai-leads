---
name: weekly-foreign-prospecting
description: Run the Leado workflow when the user provides a new niche and wants foreign business prospects, evidence-backed qualification, contact enrichment, and outreach drafts.
---

# Weekly foreign prospecting

Use this skill when the user supplies a new business niche and wants prospective clients in another country. Complete one prospecting cycle for that niche and return a reviewable lead report.

## Inputs

- Use the niche the user provided.
- Use the target country or region they specify. Monaco was used previously; treat it only as a fallback preference when the user has not given a market for this run. Ask for the target market if it cannot be reasonably inferred.
- Use the user's saved service/offering and ideal-client criteria when available. Otherwise ask only for information that materially affects qualification; do not invent the user's offer.
- Honor requested lead counts and exclusions. Keep the prospecting scope to the requested geography.

## Workflow

1. Check that the local Leado frontend/backend, worker, and database are available before creating records. Read provider readiness from the app's configuration endpoint without exposing secrets. If a required provider, worker, or database is unavailable, explain the blocker and do not claim the run completed.
2. Submit the weekly niche, location, offer, sender name, and qualification criteria through Leado's `/weekly-prospecting` intake page. This creates one idempotent, draft-only run. Use the recent weekly runs list to follow its status; do not create a recurring fixed-keyword campaign for a changing niche.
3. Leado's worker searches for businesses matching the niche and target market through OpenStreetMap, then queues its configured research, qualification, and contact-enrichment agents. Use app niche suggestions only as ideas; they are not proof of demand. Avoid repeated requests and reuse existing cached or saved results where possible.
4. Deduplicate candidates by normalized domain where available, then by business name plus address and source identifier. Preserve the source URL and location for every lead.
5. Qualify businesses only from evidence. Check for a website and online presence using available, permitted sources. Treat a missing OSM website field as unknown until checked; never label a business as having no website or no social presence without verification. Social-profile data is not connected in the current Leado app, so report it as "not checked" or "unknown" unless a permitted web source verifies it.
6. Enrich contact details through configured providers such as Hunter, using the business domain. Keep provider verification/confidence and source. Never guess email addresses, phone numbers, decision-makers, or business problems. Mark unavailable data as missing.
7. Use the configured agent workflow to research and qualify candidates where available. If model-backed agents are unavailable, report that limitation and use only deterministic app results; do not present a fallback summary as independent research.
8. Review the saved agent run and prepare a concise, personalized outreach draft for each sufficiently qualified lead using the user's actual service. Cite supporting evidence. Put uncertain or weak matches in a review-needed group.
9. Return a weekly report with lead name, location, website, available verified contacts, evidence, fit, confidence, and draft status.

## Automation and safety boundaries

- A skill runs when invoked; it does not wake itself every week. A recurring Codex automation or another scheduler must trigger it. If the user supplies a new niche weekly, run when that niche arrives.
- Leado campaigns repeat the same keyword and location. Do not describe that as rotating weekly niches. Create or update a campaign for a new niche only when the user asks for that change.
- Do not send email, messages, or other outreach automatically. The current Leado backend may have outbound sending disabled; even if enabled later, require clear user authorization for the specific campaign before sending.
- OpenStreetMap coverage can be incomplete, and OSM/Nominatim do not guarantee complete business or contact lists. Describe results as discovered matches, not all businesses in the market.
- Never expose API keys, credentials, or raw environment values in reports.
