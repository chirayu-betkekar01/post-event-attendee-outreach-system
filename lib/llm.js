// LLM layer (OpenRouter): turns company / product / ICP documents into structured context,
// and writes "why they'd care" lines for top-ranked attendees. Zero dependencies.

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MODEL = () => process.env.OPENROUTER_MODEL || 'anthropic/claude-sonnet-5.5';

const INDUSTRY_LABELS = ['SaaS / Software', 'AI / ML', 'Fintech / Payments', 'Data / Analytics', 'Developer tools / Infra', 'Security', 'HR / People tech', 'Marketing / Sales tech', 'E-commerce / Retail', 'Healthcare', 'Investors / VC', 'Media / Events', 'Travel / Hospitality', 'Legal tech'];
const FUNCTION_LABELS = ['Sales', 'Marketing', 'Revenue Ops', 'Engineering', 'Product', 'Finance', 'HR / People', 'Customer Success', 'Data', 'Executive'];
const SENIORITY_LABELS = ['C-level', 'VP', 'Director', 'Manager', 'IC'];
const GEO_LABELS = ['North America', 'Europe', 'APAC', 'LATAM'];

function hasKey() { return Boolean(process.env.OPENROUTER_API_KEY); }

async function chatJson(system, user, { maxTokens = 1500 } = {}) {
  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'X-Title': 'Post Event Attendee Outreach System',
    },
    body: JSON.stringify({
      model: MODEL(),
      max_tokens: maxTokens,
      temperature: 0,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${text.slice(0, 300)}`);
  const content = JSON.parse(text).choices?.[0]?.message?.content || '';
  const m = content.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, content];
  const raw = m[1].trim();
  const start = raw.search(/[[{]/);
  return JSON.parse(raw.slice(start));
}

const oneOf = (list) => (v) => list.find((x) => x.toLowerCase() === String(v).toLowerCase());
const cleanList = (arr, list) => [...new Set((Array.isArray(arr) ? arr : []).map(oneOf(list)).filter(Boolean))];
const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

// ---- Section extraction ----
const PROMPTS = {
  company: `You read a short document about the SELLER's own company. Return JSON only:
{"summary": "<one sentence, max 20 words>",
 "chips": [{"label": "<one of: What we do, HQ, Size, Stage, Customers, Differentiator>", "value": "<max 6 words>"}]}
Give 3 to 8 chips, only facts stated or clearly implied in the document.`,
  product: `You read a document about the product or service the SELLER sells. Return JSON only:
{"summary": "<one sentence, max 25 words: what it is and who it helps>",
 "chips": [{"label": "<one of: Feature, Solves, Buyer, Pricing, Integration, Outcome>", "value": "<max 6 words>"}]}
Give 4 to 10 chips. "Buyer" chips name the job titles or teams that buy or use it. Only facts from the document.`,
  icp: `You turn a seller's Ideal Customer Profile document into scoring criteria for ranking event attendees. Return JSON only:
{"industries": [<zero or more of ${JSON.stringify(INDUSTRY_LABELS)}>],
 "industryKeywords": [<extra lowercase industry words to match against company industry descriptions, e.g. "payroll", "logistics"; max 8>],
 "excludeIndustries": [<zero or more of the same industry list>],
 "employees": [<min or null>, <max or null>],
 "revenue": [<min USD or null>, <max USD or null>],
 "geos": [<zero or more of ${JSON.stringify(GEO_LABELS)}>],
 "seniority": [<zero or more of ${JSON.stringify(SENIORITY_LABELS)}>],
 "functions": [<zero or more of ${JSON.stringify(FUNCTION_LABELS)}>],
 "personas": [<the target job titles as written, max 8>],
 "summary": "<one sentence, max 25 words>"}
Rules: describe the TARGET customer, not the seller's product. Use null when the document does not say. "Mid-market" means 200-2000 employees, "enterprise" 1000+, "SMB" 1-200, "startup" 1-250 unless the document defines them. Founders/CEOs map to "Executive" only if the document targets them.`,
};

async function extractSection(section, text) {
  if (!PROMPTS[section]) throw new Error('Unknown section');
  const out = await chatJson(PROMPTS[section], String(text).slice(0, 20000));
  if (section !== 'icp') {
    return {
      summary: String(out.summary || '').slice(0, 200),
      chips: (Array.isArray(out.chips) ? out.chips : []).slice(0, 12).map((c) => ({ label: String(c.label || '').slice(0, 30), value: String(c.value || '').slice(0, 80) })).filter((c) => c.value),
    };
  }
  const emp = Array.isArray(out.employees) ? out.employees : [];
  const rev = Array.isArray(out.revenue) ? out.revenue : [];
  const criteria = {
    industries: cleanList(out.industries, INDUSTRY_LABELS),
    industryKeywords: (Array.isArray(out.industryKeywords) ? out.industryKeywords : []).map((s) => String(s).toLowerCase().trim()).filter(Boolean).slice(0, 8),
    excludeIndustries: cleanList(out.excludeIndustries, INDUSTRY_LABELS),
    employees: num(emp[0]) != null || num(emp[1]) != null ? [num(emp[0]) ?? 0, num(emp[1])] : null,
    revenue: num(rev[0]) != null || num(rev[1]) != null ? [num(rev[0]) ?? 0, num(rev[1])] : null,
    geos: cleanList(out.geos, GEO_LABELS),
    seniority: cleanList(out.seniority, SENIORITY_LABELS),
    functions: cleanList(out.functions, FUNCTION_LABELS),
    personas: (Array.isArray(out.personas) ? out.personas : []).map(String).slice(0, 8),
    summary: String(out.summary || '').slice(0, 200),
    raw: String(text).slice(0, 4000),
    source: 'llm',
  };
  return { summary: criteria.summary, criteria };
}

// ---- Meeting notes ----
async function extractNote(text) {
  const sys = `You read a seller's rough notes from a meeting or conversation with a prospect. Return JSON only:
{"people": [{"name": "<full name as written>", "title": "<or empty>", "company": "<or empty>"}],
 "companies": ["<company names mentioned as the prospect's company>"],
 "date": "<date of the meeting as written or YYYY-MM-DD, or empty>",
 "summary": "<one sentence, max 25 words: who, what was discussed, where it stands>",
 "chips": [{"label": "<one of: Who, Company, When, Pain, Interest, Objection, Next step>", "value": "<max 8 words>"}]}
Only facts from the notes. people = the prospect-side people met (not the seller). Give 3 to 10 chips.`;
  const out = await chatJson(sys, String(text).slice(0, 20000));
  const str = (v, n) => String(v || '').slice(0, n);
  return {
    people: (Array.isArray(out.people) ? out.people : []).slice(0, 10).map((x) => ({ name: str(x.name, 80), title: str(x.title, 80), company: str(x.company, 80) })).filter((x) => x.name || x.company),
    companies: (Array.isArray(out.companies) ? out.companies : []).map((c) => str(c, 80)).filter(Boolean).slice(0, 10),
    date: str(out.date, 40),
    summary: str(out.summary, 240),
    chips: (Array.isArray(out.chips) ? out.chips : []).slice(0, 12).map((c) => ({ label: str(c.label, 20), value: str(c.value, 90) })).filter((c) => c.value),
  };
}

// ---- Outreach reasons for attendees ----
// Tone depends on the fit tier; meeting notes, when matched, lead the text.
async function writePitches(context, people) {
  const sys = `You are a sharp B2B sales strategist helping a seller decide who to meet at an event.
Each attendee has a fit tier (STRONG score 75+, MEDIUM 50-74, POOR under 50). Write for a rep who will read and act on it:
- STRONG (35-55 words): the person's role in buying the seller's product, one specific fact about their company from the data (size, industry, region, what it does), then the outreach angle: which product capability or problem to lead with, tied to that company.
- MEDIUM (25-45 words): what fits, the 1-2 gaps that hold it back, and a light-touch angle (e.g. a quick intro, learn about their plans). Never say "not worth prioritizing".
- POOR (one sentence, max 25 words): why to skip, naming the main mismatch.
- MET BEFORE: if meeting notes are given, open with them ("You spoke with ... about ...") and use the pain, interest or next step as the reason to meet now. If the note is about a colleague at the same company, say so. Keep this even for POOR fits, as one extra short clause.
- ZOOMINFO SIGNALS: if given, use the single most relevant one as the "why now" (e.g. a funding round, a new sales leader, hiring sales reps, researching a topic the product solves), with its month. Meeting notes still come first when present. Ignore signals unrelated to the product.
- If the company facts look inconsistent with the company name (e.g. a well-known software company described as a staffing agency), say the ZoomInfo match may be wrong.
Never use generic filler like "matches all criteria" or "great fit". No greetings, no emojis, no hype. Use only facts given below; do not invent metrics or news.
Return JSON only: {"pitches": [{"id": <id>, "text": "<text>"}]} with one entry per attendee.`;
  const tier = (s) => (s >= 75 ? 'STRONG' : s >= 50 ? 'MEDIUM' : 'POOR');
  const user = `SELLER COMPANY:\n${context.company || '(not provided)'}\n\nPRODUCT:\n${context.product || '(not provided)'}\n\nICP:\n${context.icp || '(not provided)'}\n\nATTENDEES (score 0-100 against the ICP, plus rule-based notes):\n${people.map((p) => `id=${p.id} | ${tier(p.score)} | ${p.name}, ${p.title} at ${p.company} | ${[p.industry, p.employees && `${p.employees} employees`, p.revenue && `revenue ~$${Math.round(p.revenue / 1e6)}M`, p.country].filter(Boolean).join(', ')} | score ${p.score} | notes: ${p.notes}${p.description ? ` | company: ${p.description}` : ''}${p.meeting ? ` | MET BEFORE: ${p.meeting}` : ''}${p.signals ? ` | ZOOMINFO SIGNALS: ${p.signals}` : ''}`).join('\n')}`;
  const out = await chatJson(sys, user.slice(0, 60000), { maxTokens: 8000 });
  const map = new Map();
  for (const p of out.pitches || []) if (p && p.text) map.set(Number(p.id), String(p.text).slice(0, 600));
  return map;
}

module.exports = { hasKey, extractSection, extractNote, writePitches, MODEL, INDUSTRY_LABELS, FUNCTION_LABELS, SENIORITY_LABELS, GEO_LABELS };
