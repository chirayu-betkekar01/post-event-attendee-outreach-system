# Event Attendee Prioritizer

You get the attendee list two days before a conference and it has 105 names on it. You can't meet them all. This app ranks them for you.

The app is a three-step flow:

1. **Attendees.** Name the event, upload the attendee CSV (name, title, company), and check it in a spreadsheet-style preview that shows which columns were detected. Then confirm.
2. **Ideal customer.** Describe your ideal customer in plain English, check the criteria chips, and confirm.
3. **Ranked list.** The app enriches every company (and optionally verifies the top contacts) through the **ZoomInfo GTM.AI MCP**, scores each person against your ICP, and returns a ranked top 10/20 with a one-line reason for each.
4. Export the list to CSV and hand it to your team.
5. Every run is saved to **Run history** under its event name, so you can reopen or re-export it later.

## Events and run history

- Step 1 asks for the **event name** (prefilled from the file name) and an optional date, and you can't confirm without one.
- Every completed run is written to `history/<run-id>.json`. Each file holds the event name and date, the source file name, the ICP text and parsed criteria, the settings, the run log and the full ranked list.
- **Run history** (top right) lists past runs, newest first, with the event name, run time, attendee count, strong-fit count, ICP and top 3 names. **Open** loads the saved ranking without spending credits. **Export CSV** downloads it again (the file is named after the event). **Delete** asks you to click a second time to confirm.
- API: `GET /api/history`, `GET /api/history/:id`, `GET /api/history/:id/export.csv`, `DELETE /api/history/:id`.

## Run it

Requires Node 18 or newer. There are no npm dependencies. If you're behind a corporate HTTP proxy, start with `NODE_USE_ENV_PROXY=1 node server.js` (Node 22.21+).

```bash
cp .env.example .env      # add your ZoomInfo credentials (optional)
node server.js            # http://localhost:3000
```

Without credentials the app runs in **mock mode**, with illustrative firmographics clearly flagged as "mock" in the UI and the export.

## ZoomInfo setup

1. Create an app: use **API/MCP** in the ZoomInfo app (accounts from gtm.ai signup), or developer.zoominfo.com → *Create App* → **MCP App** (existing customers).
2. Put the Client ID and Secret in `.env`:
   ```
   ZI_CLIENT_ID=...
   ZI_CLIENT_SECRET=...
   ```
   The server gets a token with the OAuth Client Credentials flow (`POST https://api.zoominfo.com/gtm/oauth/v1/token`) and refreshes it automatically.
   For a quick test you can instead set `ZI_ACCESS_TOKEN=` to a bearer token from the app page's "Generate Bearer Token".
3. Restart. The header badge turns green ("ZoomInfo MCP connected").
4. Optional sanity check: `http://localhost:3000/api/tools` lists the MCP tools and their input schemas.

### How it uses the MCP

- Talks MCP Streamable HTTP directly to `https://mcp.zoominfo.com/mcp` (`initialize` → `tools/list` → `tools/call`).
- Discovers `enrich_companies`, `enrich_contacts` and `search_companies` from `tools/list` and builds arguments from their JSON schemas, 10 records per call (the tool maximum), and asks only for the fields it scores on (`requiredFields`).
- **Two-pass company matching.** Pass 1 enriches by name. Names that come back `NO_MATCH` (for example "Anthropic" or "Glean") are resolved to a ZoomInfo `companyId` with the free `search_companies` tool, then enriched by id. On the SaaStr list this raises the match rate from 40/84 to 73/84 companies, and a full run takes about 15 seconds.
- Retries with backoff on HTTP 429 (ZoomInfo allows 25 requests per second).
- Results are cached in `cache/`. ZoomInfo doesn't charge to re-pull a record within 12 months, and the cache also keeps reruns instant during a demo.
- **Credits:** about 1 credit per matched company (73 for the SaaStr list). Search is free. "Verify top contacts" adds about 1 credit per top-N contact and returns the ZoomInfo title, management level and LinkedIn URL. Scoring always uses the title from the event list, since it's newer; when ZoomInfo lists a different title, it appears in italics under the person's name.
- If the MCP is slow or down, "ZoomInfo, mock fallback" mode completes the run with mock profiles for the missing companies, and those rows are labeled.

## How scoring works

The ICP text is parsed into criteria, which appear as chips under the text box, so you can see what the app understood:

| Criterion | Weight | Example phrases |
|---|---|---|
| Function (the buyer persona) | 30 | "Sales and RevOps leaders", "CFOs", "HR" |
| Industry | 20 | "B2B SaaS and AI companies", "fintech" |
| Company size | 15 | "50-2000 employees", "mid-market", "over 500 employees" |
| Seniority | 15 | "CROs, VPs, Heads of …", "decision makers" |
| Region | 10 | "North America or Europe" |
| Revenue | 10 | "$10M-$100M revenue" |
| Exclusions | cap at 10 | "Exclude investors and media" |

- Only the criteria you mention count. The score is the weighted share of them that a person meets (0–100).
- Partial credit applies for a company within 2x of the size range and for an adjacent seniority level (Director vs VP).
- A founder or CEO at a company of 300 or fewer people gets most of the function credit, because at that size they usually make the purchase themselves.
- Unknown data (ZoomInfo had no value) counts as 40%, not zero.
- "We sell X to Y" is understood: X is your product and is not treated as the target industry.

## Demo script (about 3 minutes)

1. **The problem (20s).** "SaaStr's speaker list has 105 people. My AE has time for maybe 15 meetings. Who should they be?"
2. **Load (10s).** Click **Load SaaStr speakers (105)** and name the event "SaaStr Annual 2026" in the popup.
3. **ICP in plain English (30s).** Click the **Sales tech** example, or type your own. Point at the chips: "It read industry, size, region, seniority, function and an exclusion straight from that sentence."
4. **Rank (30s).** Leave "ZoomInfo, mock fallback" on and press **Rank attendees**. The log shows the MCP calls: `enrich_companies` in batches of 10, then `search_companies` for the names ZoomInfo couldn't match directly. 73 of 84 companies come back with real ZoomInfo data, and the rest are tagged "mock". After the first run, results come from the cache instantly.
5. **Read the list (45s).** "The CROs at mid-size SaaS companies rise to the top. Founders of small AI startups come next because they own the purchase. Google and Salesforce drop because they're far outside the size range. Every row says why in one line." Click a row to show the per-criterion breakdown.
6. **Change the ICP live (30s).** Click **Data infra**. The ranking reshuffles: CTOs and data leaders at larger companies move up, and investors and SaaStr itself drop.
7. **Hand-off (15s).** Tick **Verify top contacts** and rerun. The top people get an "in ZoomInfo" tag, a LinkedIn link and ZoomInfo's version of their title. Example: the event list says "Head of GTM, Startups" at Vercel, and ZoomInfo says "Vice President, Sales, Startups". Then click **Export top 20 CSV**. That file is the meeting list.
8. **History (15s).** Open **Run history**. Both runs are there under the event name with their ICPs. Reopen one: it loads instantly and costs no credits.

## Files

```
server.js          HTTP server, job runner, CSV export
lib/zoominfo.js    OAuth client-credentials, minimal MCP client, enrichment adapters
lib/icp.js         plain-English ICP parser, title classifier
lib/score.js       weighted scoring and one-line reasons
lib/mock.js        offline mock firmographics (illustrative, not ZoomInfo data)
lib/csv.js         CSV parse/export
public/index.html  single-page UI (event popup, results, run history drawer)
history/           saved runs, one JSON file each (created on first run)
data/              sample attendee list (public SaaStr speakers)
```
