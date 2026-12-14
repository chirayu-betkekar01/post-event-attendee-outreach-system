// ZoomInfo "why now" signals: intent, news and scoops per company via enrich_company_signals.
// Fetched only for strong fits and met-before attendees, cached per company for 7 days.
const fs = require('fs');
const path = require('path');

const CACHE_FILE = path.join(__dirname, '..', 'cache', 'signals.json');
const TTL_MS = 7 * 24 * 3600 * 1000;

function loadCache() { try { return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { return {}; } }
function saveCache(c) { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(c)); }

const STRONG_SCOOPS = /funding|executive move|management move|new hire|hiring plans|pain point|project|merger|acquisition|product launch|partnership|expansion|relocation|ipo|earnings|layoffs|promotion/i;

function words(text) {
  return new Set(String(text || '').toLowerCase().match(/[a-z]{4,}/g) || []);
}

// Rank raw signals for one company and return up to `max` display items.
function pickSignals(raw, contextText, max = 3) {
  const ctx = words(contextText);
  const now = Date.now();
  const recent = (d) => (d && now - Date.parse(d) < 30 * 86400e3 ? 1 : 0);
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const items = [];
  const intents = raw.filter((s) => s.signalType === 'intent' && s.details?.topic);
  if (intents.length) {
    const scored = intents.map((s) => {
      const t = s.details.topic;
      const rel = [...words(t)].some((w) => ctx.has(w)) ? 2 : 0;
      return { s, t, rel, score: s.details.signalScore || 60 };
    }).sort((a, b) => b.rel - a.rel || b.score - a.score);
    const top = scored.slice(0, 3);
    items.push({
      type: 'Intent', date: fmtDate(intents[0].date),
      text: `Researching ${top.map((x) => `${x.t} (${x.score})`).join(', ')}`,
      rank: 3 + Math.max(...top.map((x) => x.rel)) + (top[0].score - 60) / 20 + recent(intents[0].date),
    });
  }
  const seen = new Set();
  for (const s of raw) {
    if (s.signalType === 'intent' || !s.summary) continue;
    if (s.date && now - Date.parse(s.date) > 365 * 86400e3) continue; // stale news is not a "why now"
    const link = s.details?.url || s.details?.link || '';
    const key = link || s.summary.slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    let rank = 1;
    if (s.signalType === 'news') {
      const cats = (s.details?.categories || []).join(' ');
      rank = /FUNDING|ACQUISITION|MERGER|PERSON|EXECUTIVE|EARNINGS|PRODUCT/i.test(cats) ? 3 : 1.5;
    } else {
      const types = (s.details?.types || []).map((t) => t.type).join(' ');
      if (/open position/i.test(types)) rank = /sales|revenue|revops|operations|forecast|account exec|cro|go-to-market|gtm/i.test(s.summary) ? 2 : 0.3;
      else if (STRONG_SCOOPS.test(types)) rank = 2.5;
      else rank = 1;
    }
    if ([...words(s.summary)].some((w) => ctx.has(w) && w.length > 6)) rank += 0.5;
    rank += recent(s.date);
    items.push({ type: s.signalType === 'news' ? 'News' : 'Scoop', date: fmtDate(s.date), text: s.summary.replace(/\s+/g, ' ').trim().slice(0, 180), link, rank });
  }
  // Drop near-duplicates (the same funding round reported by three outlets)
  const out = [];
  const sim = (x, y) => { const a = words(x), b = words(y); const inter = [...a].filter((w) => b.has(w)).length; return inter / Math.max(1, Math.min(a.size, b.size)); };
  for (const it of items.sort((a, b) => b.rank - a.rank)) {
    const amt = (t) => (String(t).toLowerCase().match(/\$\s?(\d+(?:\.\d+)?)\s?(m|mn|million|b|bn|billion)\b/) || []).slice(1, 2).join('');
    if (out.some((o) => o.type !== 'Intent' && (sim(o.text, it.text) > 0.45 || (amt(o.text) && amt(o.text) === amt(it.text))))) continue;
    out.push(it);
    if (out.length >= max) break;
  }
  return out.map(({ rank, ...x }) => x);
}

// Mock signals for offline demos (clearly flagged).
function mockSignals(company) {
  const n = company.length;
  const pool = [
    { type: 'Intent', text: 'Researching Sales Forecasting (82), Revenue Operations (74)' },
    { type: 'News', text: `${company} announced a new funding round to expand go-to-market` },
    { type: 'Scoop', text: `${company} is hiring a VP of Revenue Operations` },
    { type: 'Scoop', text: `${company} has more open Sales roles than at any time in the past 9 months` },
  ];
  return [pool[n % 4], pool[(n + 1) % 4]].map((x) => ({ ...x, date: '', mock: true }));
}

// rows: ranked attendees with company_data. Returns { fetched, cached, sent }.
async function attachSignals(rows, { zi, live, contextText, log }) {
  const targets = rows.filter((r) => r.score >= 75 || r.metBefore);
  const byCompany = new Map();
  for (const r of targets) if (r.company) byCompany.set(r.company, r.company_data);
  if (!byCompany.size) { log('ZoomInfo signals: no strong-fit or met-before companies to check'); return { sent: 0 }; }

  const result = new Map();
  if (!live) {
    for (const name of byCompany.keys()) result.set(name, mockSignals(name));
    log(`ZoomInfo signals: mock signals for ${byCompany.size} companies (illustrative)`);
  } else {
    const cache = loadCache();
    const todo = [];
    let cached = 0;
    for (const [name, cd] of byCompany) {
      const id = cd && !cd.mock && cd.ziCompanyId;
      if (!id) continue;
      const hit = cache[id];
      if (hit && Date.now() - Date.parse(hit.at) < TTL_MS) { result.set(name, pickSignals(hit.signals, contextText)); cached++; } else todo.push({ name, id: String(id) });
    }
    log(`ZoomInfo signals: ${byCompany.size} strong-fit / met-before companies; ${cached} from cache, ${todo.length} sent to enrich_company_signals`);
    for (let i = 0; i < todo.length; i += 10) {
      const batch = todo.slice(i, i + 10);
      try {
        const r = await zi.getClient().callTool('enrich_company_signals', {
          zoominfoCompanyIds: batch.map((b) => Number(b.id)),
          userIntent: 'Find recent intent, news and scoops for event attendee companies to explain why to meet them now',
        });
        const data = zi.toolResultToData(r);
        const list = Array.isArray(data?.results) ? data.results : [];
        for (const b of batch) {
          const entry = list.find((x) => String(x.company?.zoominfoCompanyId) === b.id);
          const sigs = entry?.signals || [];
          cache[b.id] = { at: new Date().toISOString(), name: b.name, signals: sigs };
          result.set(b.name, pickSignals(sigs, contextText));
        }
      } catch (e) { log(`Signals batch failed: ${e.message}`); }
    }
    saveCache(cache);
  }
  for (const r of rows) if (result.has(r.company)) r.signals = result.get(r.company);
  return { sent: byCompany.size };
}

function signalsLine(sigs) {
  return (sigs || []).map((s) => `${s.type}${s.date ? ` (${s.date})` : ''}: ${s.text}`).join(' | ');
}

module.exports = { attachSignals, pickSignals, signalsLine };
