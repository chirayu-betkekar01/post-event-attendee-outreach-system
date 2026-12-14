// Event Attendee Prioritizer: rank event attendees against a plain-English ICP
// using ZoomInfo GTM.AI MCP enrichment. Zero npm dependencies; Node 18+.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Load .env without dependencies
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const zi = require('./lib/zoominfo');
const { parseIcp } = require('./lib/icp');
const { rankAttendees, fmtEmployees, fmtMoney } = require('./lib/score');
const { toAttendees, toCsv } = require('./lib/csv');
const { mockEnrich } = require('./lib/mock');
const llm = require('./lib/llm');
const { applyNotes } = require('./lib/notes');
const { docxToText } = require('./lib/docx');
const { attachSignals, signalsLine } = require('./lib/signals');
const audience = require('./lib/audience');

const PORT = Number(process.env.PORT || 3000);
const CACHE_FILE = path.join(__dirname, 'cache', 'companies.json');
const CONTACT_CACHE_FILE = path.join(__dirname, 'cache', 'contacts.json');
const HISTORY_DIR = path.join(__dirname, 'history');
const CONTEXT_FILE = path.join(__dirname, 'context', 'saved.json');
const NOTES_FILE = path.join(__dirname, 'context', 'notes.json');
function loadNotes() { const n = loadJson(NOTES_FILE); return Array.isArray(n) ? n : []; }

// ---------- Run history: one JSON file per run in history/ ----------
function saveRun(run) {
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
  fs.writeFileSync(path.join(HISTORY_DIR, `${run.id}.json`), JSON.stringify(run, null, 1));
}
function loadRun(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(HISTORY_DIR, `${id}.json`), 'utf8')); } catch { return null; }
}
function listRuns() {
  if (!fs.existsSync(HISTORY_DIR)) return [];
  return fs.readdirSync(HISTORY_DIR).filter((f) => f.endsWith('.json')).map((f) => {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(HISTORY_DIR, f), 'utf8'));
      return {
        id: r.id, eventName: r.eventName, eventDate: r.eventDate, fileName: r.fileName, createdAt: r.createdAt,
        icp: r.icp, topN: r.result.topN, total: r.result.total, source: r.result.source,
        strongFits: r.result.ranked.filter((x) => x.score >= 75).length,
        top3: r.result.ranked.slice(0, 3).map((x) => `${x.name} (${x.company})`),
        audiences: (r.audiences || []).map((a) => ({ name: a.name, added: a.added, url: a.url, at: a.at })),
      };
    } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
function slug(s) { return String(s || 'event').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event'; }

function loadJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } }
function saveJson(f, d) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d, null, 2)); }

const jobs = new Map();

const TIERS = { strong: [75, 101], medium: [50, 75], poor: [-1, 50] };
function tierOf(score) { return score >= 75 ? 'strong' : score >= 50 ? 'medium' : 'poor'; }

function sanitizeCriteria(c, icp) {
  const arr = (v) => (Array.isArray(v) ? v.map(String) : []);
  const range = (r) => (Array.isArray(r) && (r[0] != null || r[1] != null) ? [Number(r[0]) || 0, r[1] == null || r[1] === '' ? Infinity : Number(r[1])] : null);
  return {
    industries: arr(c.industries), industryKeywords: arr(c.industryKeywords).map((x) => x.toLowerCase()), excludeIndustries: arr(c.excludeIndustries),
    functions: arr(c.functions), seniority: arr(c.seniority), geos: arr(c.geos), personas: arr(c.personas),
    employees: range(c.employees), revenue: range(c.revenue), raw: icp || c.raw || '', summary: String(c.summary || ''), source: c.source || 'edited',
  };
}

async function runJob(job, { csv, icp, mode, topN, enrichContacts, eventName, eventDate, fileName, criteria, context, signals = true }) {
  const log = (m) => { job.log.push(`${new Date().toLocaleTimeString()}  ${m}`); };
  const attendees = toAttendees(csv);
  if (!attendees.length) throw new Error('No attendees found in the CSV. Expected columns like name, title, company.');
  const crit = criteria ? sanitizeCriteria(criteria, icp) : parseIcp(icp);
  log(criteria && criteria.source === 'llm' ? `Using ICP criteria extracted by ${llm.MODEL()}` : 'Using keyword-parsed ICP criteria');
  job.criteria = crit;
  log(`Parsed ${attendees.length} attendees across ${new Set(attendees.map((a) => a.company)).size} companies`);

  const domainOf = new Map();
  for (const a of attendees) if (a.company && a.domain && !domainOf.has(a.company)) domainOf.set(a.company, a.domain);
  const uniqueCompanies = [...new Set(attendees.map((a) => a.company).filter(Boolean))].map((name) => ({ name, domain: domainOf.get(name) || '' }));
  const live = mode !== 'mock' && zi.hasCredentials();
  let companyMap = new Map();
  let source = 'mock';

  if (live) {
    const cache = loadJson(CACHE_FILE);
    const todo = [];
    for (const c of uniqueCompanies) {
      const hit = cache[zi.normName(c.name)];
      if (hit && hit.notFound) continue; // ZoomInfo had no match last time; don't re-search every run
      if (hit) companyMap.set(c.name, hit); else todo.push(c);
    }
    log(`${companyMap.size} companies from cache, ${todo.length} to enrich via ZoomInfo MCP`);
    if (todo.length) {
      try {
        const fresh = await zi.enrichCompanies(todo, log);
        for (const [name, rec] of fresh) {
          companyMap.set(name, rec);
          cache[zi.normName(name)] = { ...rec, v: 2 };
        }
        for (const c of todo) if (!fresh.has(c.name)) cache[zi.normName(c.name)] = { notFound: true, v: 2, at: new Date().toISOString() };
        saveJson(CACHE_FILE, cache);
        job.creditsUsed = fresh.size;
        log(`ZoomInfo matched ${fresh.size}/${todo.length} new companies`);
      } catch (e) {
        log(`ZoomInfo MCP unavailable: ${e.message}`);
        if (mode === 'live') throw e;
      }
    }
    source = 'zoominfo';
    // Fill any gaps with mock so the demo never shows blanks
    const missing = uniqueCompanies.filter((c) => !companyMap.has(c.name));
    if (missing.length && mode !== 'live') {
      if (companyMap.size === 0) source = 'mock';
      const m = mockEnrich(missing);
      for (const [k, v] of m) companyMap.set(k, v);
      log(`${missing.length} companies not found in ZoomInfo; using mock profiles for those (flagged in results)`);
    }
  } else {
    if (mode !== 'mock') log('No ZoomInfo credentials configured, so running in mock mode');
    companyMap = mockEnrich(uniqueCompanies);
    log(`Mock-enriched ${companyMap.size} companies`);
  }

  log('Scoring attendees against ICP');
  let ranked = rankAttendees(attendees, companyMap, crit);

  if (enrichContacts && live && source === 'zoominfo') {
    const top = ranked.slice(0, topN);
    const ccache = loadJson(CONTACT_CACHE_FILE);
    const todo = top.filter((p) => !ccache[`${zi.normName(p.name)}|${zi.normName(p.company)}`]);
    log(`Verifying top ${top.length} contacts with ZoomInfo (${top.length - todo.length} cached)`);
    try {
      if (todo.length) {
        const res = await zi.enrichContacts(todo.map((p) => ({ id: p.id, name: p.name, company: p.company, title: p.title })), log);
        for (const p of todo) {
          const r = res.get(p.id);
          if (r) ccache[`${zi.normName(p.name)}|${zi.normName(p.company)}`] = r;
        }
        saveJson(CONTACT_CACHE_FILE, ccache);
      }
      const byId = new Map(attendees.map((a) => [a.id, a]));
      for (const p of top) {
        const r = ccache[`${zi.normName(p.name)}|${zi.normName(p.company)}`];
        if (r) Object.assign(byId.get(p.id), { enrichedTitle: r.title, managementLevel: r.managementLevel, linkedin: r.linkedin, verified: true });
      }
      ranked = rankAttendees(attendees, companyMap, crit);
    } catch (e) {
      log(`Contact verification skipped: ${e.message}`);
    }
  }

  const notes = loadNotes();
  if (notes.length) {
    const { matched } = applyNotes(ranked, notes);
    log(`Meeting notes: ${notes.length} saved, matched ${matched} attendee${matched === 1 ? '' : 's'} (person or company)`);
  }

  if (signals) {
    try {
      const live = source === 'zoominfo';
      await attachSignals(ranked, { zi, live, contextText: [context?.product, context?.icp].filter(Boolean).join('\n'), log });
    } catch (e) { log(`ZoomInfo signals skipped: ${e.message}`); }
  }

  // Outreach reasons: LLM-written for every attendee (batches of 20, 3 in parallel), grounded in the
  // seller's saved context and the ZoomInfo data. Falls back to the rule-based reason if no key.
  if (llm.hasKey() && context && (context.product || context.company || context.icp)) {
    const list = ranked.slice(0, 150);
    log(`Writing outreach reasons for ${list.length} attendees with ${llm.MODEL()}`);
    const batches = [];
    for (let i = 0; i < list.length; i += 20) batches.push(list.slice(i, i + 20));
    let got = 0;
    const doBatch = async (batch) => {
      try {
        const pitches = await llm.writePitches(context, batch.map((r) => ({
          id: r.id, name: r.name, title: r.title, company: r.company, score: r.score,
          notes: r.reason.includes('; ') ? r.reason.slice(r.reason.indexOf('; ') + 2) : r.reason,
          industry: r.company_data?.industry, employees: r.company_data?.employees, revenue: r.company_data?.revenue,
          country: r.company_data?.country, description: String(r.company_data?.description || '').slice(0, 220),
          meeting: r.meetingNote || '',
          signals: r.signals && r.signals.length ? signalsLine(r.signals) : '',
        })));
        for (const r of batch) if (pitches.get(r.id)) { r.pitch = pitches.get(r.id); got++; }
      } catch (e) { log(`An outreach-reason batch failed: ${e.message}`); }
    };
    for (let i = 0; i < batches.length; i += 3) await Promise.all(batches.slice(i, i + 3).map(doBatch));
    log(`Wrote ${got} outreach reasons`);
  }

  job.result = {
    runId: job.id,
    context: context || null,
    eventName: eventName || 'Untitled event',
    eventDate: eventDate || '',
    createdAt: new Date().toISOString(),
    source,
    criteria: crit,
    total: ranked.length,
    topN,
    ranked: ranked.map((r) => ({
      rank: r.rank,
      score: r.score,
      tier: tierOf(r.score),
      name: r.name,
      title: r.title || r.enrichedTitle,
      ziTitle: r.enrichedTitle || '',
      managementLevel: r.managementLevel || '',
      company: r.company,
      reason: r.reason,
      pitch: r.pitch || '',
      seniority: r.seniority,
      functions: r.functions,
      verified: !!r.verified,
      linkedin: r.linkedin || '',
      metBefore: r.metBefore || '',
      meetingNote: r.meetingNote || '',
      noteBoost: r.noteBoost || 0,
      signals: r.signals || [],
      breakdown: r.breakdown,
      company_data: r.company_data && {
        name: r.company_data.name,
        domain: r.company_data.domain,
        industry: r.company_data.industry,
        employees: r.company_data.employees,
        employeesLabel: fmtEmployees(r.company_data.employees) || r.company_data.employeeRange || '',
        revenue: r.company_data.revenue,
        revenueLabel: fmtMoney(r.company_data.revenue) || r.company_data.revenueRange || '',
        country: r.company_data.country,
        mock: !!r.company_data.mock,
        matchedVia: r.company_data.matchedVia || '',
        lowConfidence: !!r.company_data.lowConfidence,
      },
    })),
  };
  log(`Done. Top ${topN} ready.`);
  if (job.id) {
    saveRun({ id: job.id, eventName: job.result.eventName, eventDate: job.result.eventDate, fileName: fileName || '', createdAt: job.result.createdAt, icp, mode, topN, enrichContacts, log: job.log, result: job.result });
    log(`Saved to run history as "${job.result.eventName}"`);
  }
}

function exportCsv(result, topN, tiers, met) {
  let rows = result.ranked;
  if (met) rows = rows.filter((r) => r.metBefore);
  if (tiers && tiers.length) rows = rows.filter((r) => tiers.includes(r.tier || tierOf(r.score)));
  else rows = rows.slice(0, topN);
  return toCsv(rows, [
    { label: 'event', get: () => result.eventName },
    { label: 'rank', get: (r) => r.rank },
    { label: 'score', get: (r) => r.score },
    { label: 'fit', get: (r) => r.tier || tierOf(r.score) },
    { label: 'name', get: (r) => r.name },
    { label: 'title', get: (r) => r.title },
    { label: 'company', get: (r) => r.company },
    { label: 'industry', get: (r) => r.company_data?.industry },
    { label: 'employees', get: (r) => r.company_data?.employees },
    { label: 'revenue_usd', get: (r) => r.company_data?.revenue },
    { label: 'hq_country', get: (r) => r.company_data?.country },
    { label: 'seniority', get: (r) => r.seniority },
    { label: 'reason', get: (r) => r.reason },
    { label: 'why_reach_out', get: (r) => r.pitch },
    { label: 'zoominfo_signals', get: (r) => signalsLine(r.signals) },
    { label: 'met_before', get: (r) => r.metBefore || '' },
    { label: 'meeting_note', get: (r) => r.meetingNote || '' },
    { label: 'zoominfo_title', get: (r) => r.ziTitle },
    { label: 'linkedin', get: (r) => r.linkedin },
    { label: 'data_source', get: (r) => (r.company_data?.mock ? 'mock' : 'zoominfo') },
    { label: 'match_confidence', get: (r) => (r.company_data?.lowConfidence ? 'low (name only)' : '') },
  ]);
}

// ---------- HTTP ----------
function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 10e6) reject(new Error('Body too large')); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'index.html')), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/sample.csv') {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'data', 'saastr_speakers.csv')), 'text/csv; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/sample-context/notes') {
      const dir = path.join(__dirname, 'data', 'sample-context', 'notes');
      const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')) : [];
      return send(res, 200, files.map((f) => ({ file: f, text: fs.readFileSync(path.join(dir, f), 'utf8') })));
    }
    const sc = url.pathname.match(/^\/sample-context\/(company|product|icp)\.md$/);
    if (req.method === 'GET' && sc) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'data', 'sample-context', `${sc[1]}.md`)), 'text/markdown; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/api/status') {
      return send(res, 200, { live: zi.hasCredentials(), mcpUrl: zi.MCP_URL, llm: llm.hasKey(), llmModel: llm.MODEL() });
    }
    if (req.method === 'GET' && url.pathname === '/api/tools') {
      return send(res, 200, await zi.describeTools());
    }
    // Saved selling context (company, product, ICP): reused across runs until changed
    if (url.pathname === '/api/context' && req.method === 'GET') {
      return send(res, 200, loadJson(CONTEXT_FILE));
    }
    if (url.pathname === '/api/context' && req.method === 'PUT') {
      const body = await readBody(req);
      const cur = loadJson(CONTEXT_FILE);
      for (const sec of ['company', 'product', 'icp']) {
        if (!(sec in body)) continue;
        const v = body[sec];
        if (!v || !String(v.text || '').trim()) { delete cur[sec]; continue; }
        cur[sec] = {
          text: String(v.text).slice(0, 20000), file: String(v.file || '').slice(0, 200), summary: String(v.summary || '').slice(0, 300),
          chips: Array.isArray(v.chips) ? v.chips.slice(0, 20) : [], criteria: v.criteria && typeof v.criteria === 'object' ? v.criteria : null,
          source: String(v.source || ''), updatedAt: new Date().toISOString(),
        };
      }
      saveJson(CONTEXT_FILE, cur);
      return send(res, 200, cur);
    }
    if (req.method === 'POST' && url.pathname === '/api/context/extract') {
      const { section, text } = await readBody(req);
      if (!String(text || '').trim()) return send(res, 400, { error: 'Empty text' });
      if (!llm.hasKey()) {
        if (section === 'icp') return send(res, 200, { source: 'keywords', criteria: { ...parseIcp(text), source: 'keywords' } });
        return send(res, 200, { source: 'none', chips: [], note: 'Add OPENROUTER_API_KEY to .env to extract highlights' });
      }
      try {
        return send(res, 200, { source: 'llm', ...(await llm.extractSection(section, text)) });
      } catch (e) {
        if (section === 'icp') return send(res, 200, { source: 'keywords', error: e.message, criteria: { ...parseIcp(text), source: 'keywords' } });
        return send(res, 502, { error: e.message });
      }
    }
    // Meeting notes: many notes, saved globally (context/notes.json), used in every run
    if (url.pathname === '/api/notes' && req.method === 'GET') {
      return send(res, 200, loadNotes());
    }
    const nm = url.pathname.match(/^\/api\/notes(?:\/([\w-]+))?$/);
    if (nm && (req.method === 'POST' || req.method === 'PUT')) {
      const body = await readBody(req);
      let text = String(body.text || '');
      if (body.docx) {
        try { text = docxToText(Buffer.from(String(body.docx), 'base64')); } catch (e) { return send(res, 400, { error: `Could not read the .docx: ${e.message}` }); }
      }
      text = text.trim().slice(0, 20000);
      if (!text) return send(res, 400, { error: 'The note is empty' });
      let info = { people: [], companies: [], date: '', summary: '', chips: [] };
      let note = '';
      if (llm.hasKey()) {
        try { info = await llm.extractNote(text); } catch (e) { note = `Highlights unavailable: ${e.message}`; }
      } else note = 'Add OPENROUTER_API_KEY to .env to extract highlights; the note is still matched by names in its text.';
      const notes = loadNotes();
      const id = req.method === 'PUT' ? nm[1] : crypto.randomUUID();
      const prev = notes.find((n) => n.id === id);
      if (req.method === 'PUT' && !prev) return send(res, 404, { error: 'Note not found' });
      const rec = { id, text, file: String(body.file || prev?.file || '').slice(0, 200), ...info, note, createdAt: prev?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
      const out = prev ? notes.map((n) => (n.id === id ? rec : n)) : [rec, ...notes];
      saveJson(NOTES_FILE, out);
      return send(res, 200, rec);
    }
    if (nm && nm[1] && req.method === 'DELETE') {
      saveJson(NOTES_FILE, loadNotes().filter((n) => n.id !== nm[1]));
      return send(res, 200, { deleted: nm[1] });
    }
    if (req.method === 'POST' && url.pathname === '/api/parse-icp') {
      const { icp } = await readBody(req);
      return send(res, 200, parseIcp(icp));
    }
    if (req.method === 'POST' && url.pathname === '/api/jobs') {
      const body = await readBody(req);
      const id = crypto.randomUUID();
      const job = { id, status: 'running', log: [], result: null, error: null };
      jobs.set(id, job);
      const opts = {
        csv: body.csv || '',
        icp: body.icp || '',
        mode: ['live', 'mock', 'auto'].includes(body.mode) ? body.mode : 'auto',
        topN: Math.max(1, Math.min(100, Number(body.topN) || 20)),
        enrichContacts: !!body.enrichContacts,
        signals: body.signals !== false,
        eventName: String(body.eventName || '').trim().slice(0, 120),
        eventDate: String(body.eventDate || '').trim().slice(0, 20),
        fileName: String(body.fileName || '').slice(0, 200),
        criteria: body.criteria && typeof body.criteria === 'object' ? body.criteria : null,
        context: body.context && typeof body.context === 'object' ? {
          company: String(body.context.company || '').slice(0, 20000),
          product: String(body.context.product || '').slice(0, 20000),
          icp: String(body.context.icp || body.icp || '').slice(0, 20000),
        } : null,
      };
      runJob(job, opts).then(() => { job.status = 'done'; }).catch((e) => {
        job.status = 'error'; job.error = e.message; job.log.push(`Error: ${e.message}`);
      });
      return send(res, 200, { id });
    }
    if (req.method === 'GET' && url.pathname === '/api/history') {
      return send(res, 200, listRuns());
    }
    // Send to ZoomInfo: push the selected tiers of a saved run into a GTM Studio audience
    const am = url.pathname.match(/^\/api\/history\/([\w-]+)\/audience$/);
    if (am && req.method === 'POST') {
      const run = loadRun(am[1]);
      if (!run) return send(res, 404, { error: 'Run not found' });
      const body = await readBody(req);
      const opts = {
        tiers: (Array.isArray(body.tiers) ? body.tiers : []).filter((t) => TIERS[t]),
        met: !!body.met, name: String(body.name || '').slice(0, 100),
        audienceId: /^[0-9a-f-]{36}$/i.test(String(body.audienceId || '')) ? String(body.audienceId) : '',
      };
      if (body.dryRun) {
        // Free: only search_contacts runs, to show how many attendees link to ZoomInfo people
        return send(res, 200, { dryRun: true, ...(await audience.preview(zi.hasCredentials() ? zi : null, run.result, opts)) });
      }
      if (!zi.hasCredentials()) return send(res, 400, { error: 'No ZoomInfo credentials configured' });
      const out = await audience.pushAudience(zi, run.result, opts, (m) => console.log(`[audience] ${m}`));
      run.audiences = [...(run.audiences || []).filter((a) => a.audienceId !== out.audienceId), out];
      saveRun(run);
      return send(res, 200, out);
    }
    const hm = url.pathname.match(/^\/api\/history\/([\w-]+)(\/export\.csv)?$/);
    if (hm && req.method === 'GET') {
      const run = loadRun(hm[1]);
      if (!run) return send(res, 404, { error: 'Run not found' });
      if (hm[2]) {
        const n = Number(url.searchParams.get('top')) || run.result.topN;
        const tiers = (url.searchParams.get('tiers') || '').split(',').filter((t) => TIERS[t]);
        const met = url.searchParams.get('met') === '1';
        res.setHeader('Content-Disposition', `attachment; filename="${slug(run.eventName)}-${tiers.length ? tiers.join('-') : `top${n}`}${met ? '-met' : ''}.csv"`);
        return send(res, 200, exportCsv(run.result, n, tiers, met), 'text/csv; charset=utf-8');
      }
      return send(res, 200, run);
    }
    if (hm && req.method === 'DELETE') {
      if (!loadRun(hm[1])) return send(res, 404, { error: 'Run not found' });
      fs.unlinkSync(path.join(HISTORY_DIR, `${hm[1]}.json`));
      return send(res, 200, { deleted: hm[1] });
    }
    const jm = url.pathname.match(/^\/api\/jobs\/([\w-]+)(\/export\.csv)?$/);
    if (req.method === 'GET' && jm) {
      const job = jobs.get(jm[1]);
      if (!job) return send(res, 404, { error: 'Job not found' });
      if (jm[2]) {
        if (!job.result) return send(res, 409, { error: 'Not ready' });
        const n = Number(url.searchParams.get('top')) || job.result.topN;
        const tiers = (url.searchParams.get('tiers') || '').split(',').filter((t) => TIERS[t]);
        const met = url.searchParams.get('met') === '1';
        res.setHeader('Content-Disposition', `attachment; filename="${slug(job.result.eventName)}-${tiers.length ? tiers.join('-') : `top${n}`}${met ? '-met' : ''}.csv"`);
        return send(res, 200, exportCsv(job.result, n, tiers, met), 'text/csv; charset=utf-8');
      }
      return send(res, 200, { status: job.status, log: job.log, error: job.error, result: job.result });
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Event Attendee Prioritizer running at http://localhost:${PORT}`);
    console.log(zi.hasCredentials() ? `ZoomInfo MCP: live (${zi.MCP_URL})` : 'ZoomInfo MCP: no credentials, mock mode');
  });
}

module.exports = { runJob, server };
