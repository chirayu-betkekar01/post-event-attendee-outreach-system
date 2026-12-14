# Post Event Attendee Outreach System

Contest entry for the ZoomInfo GTM.AI build contest. Ranks event attendees (CSV of name, title, company) against a plain-English ICP using the ZoomInfo MCP at https://mcp.zoominfo.com/mcp.

- Run: `node server.js` and open http://localhost:3000. Node 18+, no npm dependencies; keep it that way.
- Credentials live in `.env` (ZI_CLIENT_ID / ZI_CLIENT_SECRET, OAuth client credentials). Never commit `.env`.
- `lib/zoominfo.js`: token + minimal MCP Streamable HTTP client. Enrich tools answer `{company_1: {success, data}, ...}` in input order. Unmatched names are resolved with the free `search_companies` tool and then enriched by companyId.
- `lib/icp.js`: heuristic ICP parser and title classifier. `lib/score.js`: weighted scoring and one-line reasons.
- `lib/notes.js`: meeting notes (saved in `context/notes.json`, global across runs) matched to attendees by person, then company; +8/+4 score boost that never lifts a poor fit (<50) out of poor. `lib/docx.js`: dependency-free .docx text reader.
- Company fallback matching via `search_companies` uses domain, then website root, then exact name only (no prefix matching); name-only matches are flagged `lowConfidence` ("check match" tag).
- `lib/signals.js`: "ZoomInfo Signals" column. `enrich_company_signals` (intent/news/scoops, costs credits) runs only for strong fits (75+) and met-before attendees, 10 companies per call, cached per companyId in `cache/signals.json` for 7 days. Signals older than 12 months and near-duplicates are dropped; top 3 shown and fed to the Why prompt.
- `lib/audience.js`: "Send to ZoomInfo" button. Creates a GTM Studio CONTACT audience (`upsert_audience` -> `manage_audience_columns` -> `manage_audience_rows`, 50 rows per call) from the selected tiers of a saved run; `POST /api/history/:id/audience` (`dryRun: true` builds the request without writing). Rows are linked to ZoomInfo people through the audience's `ZI_CONTACT_ID`/`ZOOMINFO_MATCH` column (without it, ZoomInfo's own columns show "No results"); contact ids come from free `search_contacts` (name + company id or name), cached in `cache/contact_ids.json` (misses are retried after 7 days). Sending to an existing audience updates rows by Name + Company. Results are stored on the run as `audiences`. Never push live while testing; it writes to the owner's ZoomInfo account.
- `cache/` holds enrichment results (avoid spending credits again). `history/` holds one JSON file per run.
- Enrichment costs ZoomInfo credits (about 1 per company or contact). Search is free.
