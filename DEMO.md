# Demo script (3 minutes)

The story: **105 conference speakers, time for 15 meetings. Who, why now, and straight into ZoomInfo.**
Seller in the demo: Pipewise, an AI revenue-forecasting tool sold to CROs and RevOps (sample context in `data/sample-context`).

## Before the demo (checklist)

- [ ] `node server.js` is running, and the header badge says **ZoomInfo MCP connected**.
- [ ] Step 2 settings: **Data source = ZoomInfo only**, **Pull ZoomInfo signals** ticked.
- [ ] **Warm the cache:** do one full run on the SaaStr list the same day. The demo run then reads companies and signals from cache: fast, and no new credits.
- [ ] Keep that finished run in **Run history** as a backup in case the network fails.
- [ ] Spot-check the top 10: no "check match" tag on a row you plan to talk about, and the company data looks right.
- [ ] Sample context + notes loaded (step 2 → "Load sample context + notes (Pipewise)"). Confirm the two sample notes are there.
- [ ] Have a GTM Studio tab open and signed in.
- [ ] Clear old test audiences in GTM Studio so the new one is easy to find.

## Script

| Time | Click | Say |
|---|---|---|
| **0:00-0:20** Hook | Nothing; app on step 1. | "Two days before SaaStr, my AE gets the speaker list: 105 people. She has time for maybe 15 meetings. Picking them by gut takes a day, and she'll still miss the ones who are actually buying right now. This app does it in a minute, using ZoomInfo through its MCP." |
| **0:20-0:35** Upload | Type the event name ("SaaStr Annual 2026"), upload `data/saastr_speakers.csv`. Point at the preview. Click **Confirm attendees**. | "Any attendee CSV works. Name, title, company. It detects the columns and I can fix or delete rows right here, like a spreadsheet." |
| **0:35-1:05** Context | Step 2. Point at the three cards and their chips. | "Instead of one prompt, the app keeps a context layer: who we are, what we sell, who we sell to. I wrote these once; they're saved for every event. The chips are what it understood. The ICP chips drive the score: B2B SaaS, 50 to 2,000 employees, CROs and RevOps, no investors." |
| **1:05-1:20** Meeting note | Scroll to **Meeting notes**. Point at the Replit note's chips. | "And this is what no database has: my own notes. I had coffee with Replit's CRO in October. Forecast pain, wants a demo after January. The app pulled out the who, the pain and the next step." |
| **1:20-1:40** Run | **Confirm and rank**. Point at the log as it runs. | "Now it calls ZoomInfo: firmographics for every company, then intent, news and scoops for the strong fits only. Everything is cached, so I never pay twice for the same company. Then it writes a reason for every person." |
| **1:40-2:10** Ranked list | Tier tabs: show Strong, click Medium to combine. Point at **Gabriela Belnikolovska, Payhawk**. | "Strong fits on top. Look at Payhawk: CRO, the economic buyer. ZoomInfo Signals: they just raised a $280M Series C, and they have more open sales roles than at any time in nine months. So the 'why reach out' isn't 'matches your ICP'. It's: a sales team scaling fast needs forecasting that holds up as new reps ramp." |
| **2:10-2:25** Met before | Click **Met before**. Point at **Ghazi Masood, Replit**, then **Jennifer Lawrence, Redpanda** ("Met colleague"). | "My meeting notes come back here. Replit's CRO is flagged Met before, and the reason opens with our October conversation and the January demo he asked for. At Redpanda I only spoke to their RevOps manager, so their CRO is tagged Met colleague: go in warm." |
| **2:25-2:50** Send to ZoomInfo | Select Strong (+ Medium). **Send to ZoomInfo**. Point at "X of Y matched". **Create audience**. Switch to GTM Studio. | "One click sends this list into ZoomInfo GTM Studio. It first finds each person's ZoomInfo contact ID with a free search, so ZoomInfo fills in title, email and phone, and our score, signals and reasons ride along as columns. My AE works the list from there." |
| **2:50-3:00** Close | Back to the app. | "One flow, about nine ZoomInfo MCP tools: enrich, search, signals, contacts and audiences. It takes an attendee list to a prioritized, reasoned meeting list inside ZoomInfo, and the AE spends her time in the right 15 meetings." |

## If the judges ask

**How does scoring work?**
A transparent weighted checklist against the ICP chips: role 30, industry 20, company size 15, seniority 15, region 10, revenue 10. Exclusions cap a person at 10. Click any row to see the breakdown. Meeting notes add +8 (person) or +4 (colleague) but never lift a poor fit out of poor. The LLM writes the reason; it doesn't change the score, so the ranking is explainable.

**How many credits does it use?**
About one per new company for firmographics (73 matched companies for the SaaStr list, first run only). Signals run only for strong fits and are cached for 7 days. Contact verification is opt-in. Company search, contact search and audience creation list no data credits. Reruns and reopened runs cost nothing, and the run log shows what was sent versus read from cache.

**What if ZoomInfo doesn't find a company or a person?**
Companies go through two passes: enrich by name, then a free `search_companies` lookup by domain, website or exact name. No fuzzy prefix matching, because that matched "Qualified" to "Qualified Staffing". Anything matched by name only gets a red "check match" tag. Unmatched companies are marked as such (or mock-flagged in fallback mode). For Send to ZoomInfo, the dialog lists the people ZoomInfo doesn't have; they're still added with our columns.

**Why an LLM at all?**
Three places: reading the context documents into criteria and chips, reading messy meeting notes, and writing the reason a rep would actually read. The score itself stays rule-based and inspectable.

**Is the meeting-note data real?**
In the demo, no. The two sample notes are fictional and labeled as samples. In real use they're your own notes, stored locally in `context/notes.json`.

**What about privacy?**
Everything runs locally. Credentials stay in `.env`; context, notes, history and caches stay on disk and are excluded from git.
