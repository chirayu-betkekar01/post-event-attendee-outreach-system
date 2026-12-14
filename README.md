# Post Event Attendee Outreach System

You get the attendee list two days before a conference, and it has 105 names on it. You can't meet them all. This app tells you who to meet, why now, and what to say, then sends that list into ZoomInfo.

Built on the **ZoomInfo GTM.AI MCP** (`https://mcp.zoominfo.com/mcp`). A 3-minute demo script is in [DEMO.md](DEMO.md).

## The flow

1. **Attendees.** Type the event name (required; nothing is prefilled), upload the attendee CSV (name, title, company; an optional domain/website column improves matching) and check it in a spreadsheet-style preview. You can edit cells, delete rows or add rows before confirming.
2. **Context.** Three saved documents tell the app what you sell, plus your meeting notes:
   - **Our company**, **Product / service** and **Ideal customer profile**: upload a .md/.txt file or type. An LLM reads each one and shows what it understood as chips (features, buyers, ICP criteria). They're saved and reused for every run until you change them.
   - **Meeting notes**: type, paste, or upload .txt/.md/.docx. Each note becomes chips (who, company, when, pain, interest, objection, next step). Notes are saved and apply to every run.
3. **Ranked list.** Every attendee gets a 0-100 fit score, a tier, ZoomInfo signals and a written "why reach out". Filter by **Strong / Medium / Poor** (multi-select) and **Met before**, then **Export CSV** or **Send to ZoomInfo**.

Every run is saved to **Run history** (top right) under its event name. Reopening a run costs no credits.

## What makes the ranking

| Piece | Source | What it does |
|---|---|---|
| Fit score (0-100) | ICP chips + ZoomInfo firmographics | Weighted checklist: role/function 30, industry 20, size 15, seniority 15, region 10, revenue 10. Exclusions cap the score at 10, and a company more than 10x outside the ICP size range is capped at 49 (Poor). Only criteria your ICP mentions count; unknown data counts 40%. |
| Tier | Score | Strong 75+, Medium 50-74, Poor under 50. |
| Met before | Meeting notes | Matched by person name, then company. Person match +8 ("Met before"), colleague at the same company +4 ("Met colleague"). The boost never lifts a poor fit out of poor. |
| ZoomInfo Signals | `enrich_company_signals` | Up to 3 recent intent topics, news items and scoops per company (funding, exec moves, sales hiring...). Strong fits and met-before attendees only. Items older than 12 months and duplicates are dropped. |
| Why reach out | LLM (OpenRouter) | Written from your company/product/ICP docs, the attendee's ZoomInfo data, meeting notes (first) and signals ("why now"). Tone follows the tier: strong = angle to lead with; medium = what fits, the gaps, a light-touch ask; poor = one line on why to skip. It flags company data that looks like a wrong match. |

## ZoomInfo MCP tools used

| Tool | Why | Credits |
|---|---|---|
| `enrich_companies` | Firmographics for every attendee company (industry, size, revenue, HQ), 10 per call | ~1 per new company; free to re-pull within 12 months |
| `search_companies` | Resolves names the enrich call can't match (by domain, website, then exact name; name-only matches get a "check match" tag) | Free |
| `enrich_contacts` | Optional "verify top contacts": ZoomInfo title, management level, LinkedIn | ~1 per contact |
| `enrich_company_signals` | Intent, news and scoops for the "why now" | Charged per company not under management |
| `search_contacts` | Finds each attendee's ZoomInfo Contact ID before sending to ZoomInfo | Free |
| `upsert_audience`, `manage_audience_columns`, `manage_audience_rows`, `get_audience` | **Send to ZoomInfo**: creates or updates a GTM Studio contact audience | No data credits listed (revealing email/phone in GTM Studio may use credits) |

The server speaks MCP Streamable HTTP directly (`initialize` → `tools/list` → `tools/call`), builds arguments from each tool's JSON schema, and retries with backoff on HTTP 429.

**Caching, so credits aren't spent twice:** companies in `cache/companies.json` (including "not found"), signals per company in `cache/signals.json` for 7 days, contact IDs in `cache/contact_ids.json`. The run log shows how many companies were sent versus read from cache.

## Send to ZoomInfo

The button sends the rows you have selected (tiers + Met before filter) to a GTM Studio **contact audience**: new, or an existing one you sent to before (existing rows are updated, not duplicated). Before you confirm, the dialog runs a free `search_contacts` lookup and shows how many attendees matched a ZoomInfo person. Each matched row carries the ZoomInfo Contact ID in the audience's match column, so ZoomInfo fills its own columns (name, title, email, phone, management level). Our columns travel with it: fit score, tier, why reach out, ZoomInfo signals, met before, meeting note, event.

## Setup

Node 18+. No npm dependencies.

```bash
cp .env.example .env
# fill in:
#   ZI_CLIENT_ID=...          ZoomInfo MCP app (OAuth client credentials)
#   ZI_CLIENT_SECRET=...
#   OPENROUTER_API_KEY=...    optional; turns on context chips, note reading and written reasons
node server.js               # http://localhost:3000
```

- ZoomInfo credentials: in the ZoomInfo app, **API/MCP** → create an MCP app (or developer.zoominfo.com → Create App → MCP App). The server gets and refreshes tokens itself. `http://localhost:3000/api/tools` lists the MCP tools as a sanity check.
- Without ZoomInfo credentials the app runs in **mock mode**: illustrative firmographics and signals, flagged "mock" everywhere. In live mode, the "Data source" setting chooses **ZoomInfo only** or **ZoomInfo, mock fallback**. Use ZoomInfo only for demos.
- Without an OpenRouter key, the ICP is read with keyword rules and the reasons are rule-based one-liners.
- Behind a corporate proxy: `NODE_USE_ENV_PROXY=1 node server.js` (Node 22.21+).

**Try it fast:** in step 1, type an event name and upload `data/saastr_speakers.csv` (105 public SaaStr speakers); in step 2, click "Load sample context + notes (Pipewise)". The sample notes are fictional and exist so the demo shows "Met before" rows.

## Data on disk (not committed)

| Path | Holds |
|---|---|
| `.env` | credentials |
| `context/saved.json`, `context/notes.json` | your saved context docs and meeting notes |
| `history/*.json` | one file per run: event, settings, log, ranked list, audiences sent |
| `cache/*.json` | ZoomInfo results (companies, signals, contact IDs) |

## Files

```
server.js          HTTP server, job runner, CSV export, API
lib/zoominfo.js    OAuth client credentials, minimal MCP client, company/contact enrichment and matching
lib/icp.js         ICP keyword parser, title classifier
lib/score.js       weighted scoring and rule-based reasons
lib/llm.js         OpenRouter: context chips, ICP criteria, meeting-note extraction, "why reach out"
lib/notes.js       meeting-note matching and score boost
lib/signals.js     ZoomInfo signals: fetch, cache, rank, dedupe
lib/audience.js    Send to ZoomInfo (GTM Studio audiences, Contact ID matching)
lib/docx.js        dependency-free .docx text reader
lib/csv.js         CSV parse/export
lib/mock.js        offline mock firmographics
public/index.html  single-page UI (3 steps, results, history drawer)
data/              sample SaaStr speaker list and sample context/notes
```

## API

`GET /api/status` · `GET /api/tools` · `GET|PUT /api/context` · `POST /api/context/extract` · `GET|POST /api/notes`, `PUT|DELETE /api/notes/:id` · `POST /api/jobs`, `GET /api/jobs/:id`, `GET /api/jobs/:id/export.csv?tiers=strong,medium&met=1` · `GET /api/history`, `GET|DELETE /api/history/:id`, `GET /api/history/:id/export.csv` · `POST /api/history/:id/audience` (`dryRun: true` = free match preview, no write)
