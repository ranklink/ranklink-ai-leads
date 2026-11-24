# Leado — Local Business Lead Generation

**Monorepo:** `FE` (Next.js 15) + `BE` (Express + Prisma + MySQL)

```
AI-leads/
  FE/  → Next.js frontend (App Router)
  BE/  → Express API (OpenStreetMap/Overpass, scoring, CSV, MySQL)
```

## Architecture
```
Next.js  --REST--> Express --Prisma--> MySQL
                    └─→ Public OpenStreetMap Overpass API (no key required)
```

## Prereqs
- Node 20+
- MySQL 8+ (`CREATE DATABASE google_leads;`)

## Backend Setup
```bash
cd BE
npm install
cp .env.example .env
# edit DATABASE_URL; business discovery needs no API key
npx prisma migrate dev --name init
npx prisma generate
npm run dev # http://localhost:5000/api/v1/health
```

## Run Backend and Frontend Together

From the repository root:

```bash
npm run dev
```

This starts the backend at `http://localhost:5000`, the frontend at `http://localhost:3000`, and the automation worker. Press `Ctrl+C` to stop all processes.

## NVIDIA and Automated Outreach

The existing agents use NVIDIA's OpenAI-compatible chat completions API. In `BE/.env`, configure:

```env
AI_PROVIDER=nvidia
NVIDIA_API_KEY=your_nvidia_api_key
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1
NVIDIA_MODEL=meta/llama-3.1-8b-instruct
```

Keep `OUTREACH_ENABLED=false` while testing. To enable Hunter delivery after connecting and verifying a mailbox:

```env
HUNTER_API_KEY=your_hunter_api_key
HUNTER_EMAIL_ACCOUNT_ID=your_hunter_email_account_id
OUTREACH_ENABLED=true
```

To find company contact details, configure `HUNTER_API_KEY` in `BE/.env`, restart the backend, open a lead with a website, and choose **Find contacts**. The backend searches Hunter by the website domain and saves matching professional email addresses, names, roles, confidence, and verification status to that lead. This uses your Hunter API plan. A mailbox ID and `OUTREACH_ENABLED=true` are not needed for contact search; those settings only apply to sending email.

Create campaigns in `DRAFT_ONLY` mode first. `AUTO_SEND` requires outbound configuration, selects only contacts that meet the campaign confidence and verification rules, enforces the daily send limit, records idempotent Hunter events, and can schedule one opt-in follow-up.

Business discovery reads community-mapped OpenStreetMap data through the public Overpass service. No API key or paid place-data plan is required. Results are incomplete when businesses are not mapped or their tags are missing. The app shows website gaps as “not listed,” not as proof that a business has no website. Public Overpass servers enforce fair-use limits and may throttle requests. Include visible attribution to [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright); the data is available under the Open Database License (ODbL).

## Telegram lead-search assistant

The Telegram bot supports secure account linking and `/find <business type> | <city>` searches. It sends up to five ranked results from each search. Results are also saved in the signed-in organization's account. Telegram does not send outreach messages or start phone calls.

1. Create a bot with Telegram's `@BotFather` and copy its token and username.
2. For local development, set the bot token and username in `BE/.env` and leave the webhook variables empty. The worker uses Telegram long polling, so local development does not need a public API URL. For deployment, use a public HTTPS API host and configure webhook values in both API and worker environments:

   ```env
   TELEGRAM_BOT_TOKEN=your_bot_token
   TELEGRAM_BOT_USERNAME=your_bot_username
   TELEGRAM_WEBHOOK_SECRET=generate_a_random_32_character_or_longer_value
   TELEGRAM_WEBHOOK_URL=https://api.example.com/api/v1/telegram/webhook
   ```

   The webhook secret must contain 32–256 letters, numbers, underscores, or hyphens. Use the same values for the API and worker. Never commit the bot token or webhook secret.
3. Run the database migration and restart both services:

   ```bash
   cd BE
   npx prisma migrate deploy
   npx prisma generate
   npm run build
   ```

   The API registers the Telegram webhook at startup when all webhook settings are present. With webhook settings empty, the worker uses long polling. Keep the worker running to process incoming commands.
4. Open **Settings → Telegram assistant**, generate a one-time code, and send `/link <code>` to your bot. The code expires after ten minutes.
5. Try `/find dentists | Pune` or `/help` in the linked Telegram chat.

Each organization can connect one Telegram chat. Only the Telegram account that linked the chat can use search commands. Disconnect it from Settings. A public HTTPS API endpoint is required for Telegram webhooks.

## Frontend Setup
```bash
cd FE
npm install
cp .env.example .env.local
npm run dev # http://localhost:3000
```

## Render deployment (frontend, API, and always-on worker)

This repository includes a Render Blueprint for the Next.js frontend, Express API, and Telegram/automation worker. The database is external: create a TiDB Cloud Starter database and use its Prisma-compatible MySQL connection string with TLS enabled (`sslaccept=strict`). TiDB requires TLS for public endpoints; see [TiDB's Prisma connection guide](https://docs.pingcap.com/developer/dev-guide-sample-application-nodejs-prisma/). Do not commit or share the connection string, Telegram bot token, or bootstrap password.

1. Push this project to a private GitHub repository and connect it to Render.
2. Create a TiDB Cloud Starter instance and database. Copy its Prisma-compatible MySQL URL (including `sslaccept=strict`).
3. In Render, create a Blueprint from the repository root using `render.yaml`. Enter the `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` (without `@`), and `FRONTEND_URL` as private environment values. `FRONTEND_URL` must be the exact HTTPS URL Render assigns to `ai-leads-frontend` (no trailing slash). OpenStreetMap search needs no API key.
4. The API creates a `Default Workspace` organization on first use if the database has no organization. Requests use the first created organization.
5. The worker uses Telegram long polling, so no inbound Telegram webhook URL is required. Keep the worker running to process bot commands and automation jobs.

`OUTREACH_ENABLED` is forced off. Automated sending is not enabled by this deployment. Render free web services sleep after inactivity and are intended for previews; the worker requires a paid always-on plan. Render lists the smallest worker plan at about $7/month at the time of writing; confirm current pricing in Render before deploying. The TiDB Starter plan has its own limits and terms.
The app does not require sign-in. Anyone who can reach the frontend can access the shared workspace and its lead data. Keep the frontend and API deployment private if that data must remain private.

## API Examples
- `POST /api/v1/leads/search` {keyword, location, limit, website}
- `GET /api/v1/leads?page=1&limit=25&website=NO_WEBSITE&minScore=80`
- `GET /api/v1/leads/:id`
- `GET /api/v1/leads/export?website=NO_WEBSITE&minScore=80` → CSV
- `GET /api/v1/searches` / `GET /api/v1/searches/:id`
- `GET /api/v1/dashboard/stats`

## Workflow
Find Leads → Validate (Zod) → Create LeadSearch → Overpass area and business query → normalize OSM tags → lead score + opportunities → Prisma upsert (OSM element dedupe) → SearchLead relations → return to Next.js → table + filters + CSV. OpenStreetMap does not provide ratings, reviews, or guaranteed complete contact details.

## Tests
```bash
cd BE
npm test # runs tests/* via tsx --test
# or
npx tsx --test tests/lead-scoring.test.ts
```
# leado
