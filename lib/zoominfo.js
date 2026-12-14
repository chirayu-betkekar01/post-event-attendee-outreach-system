// ZoomInfo GTM.AI MCP client: auth + minimal Streamable HTTP MCP client + tool adapters.
// Zero dependencies (Node 18+ fetch).

const MCP_URL = process.env.ZI_MCP_URL || 'https://mcp.zoominfo.com/mcp';
const TOKEN_URL = process.env.ZI_TOKEN_URL || 'https://api.zoominfo.com/gtm/oauth/v1/token';
const PROTOCOL_VERSION = '2025-06-18';

let cachedToken = null;
const COMPANY_FIELDS = ['name', 'website', 'primaryIndustry', 'industries', 'employeeCount', 'employeeRange', 'revenue', 'revenueRange', 'country', 'city', 'state', 'description', 'totalFundingAmount'];
const CONTACT_FIELDS = ['firstName', 'lastName', 'jobTitle', 'managementLevel', 'jobFunction', 'companyName', 'externalUrls']; // { token, expiresAt }

function hasCredentials() {
  return Boolean(process.env.ZI_ACCESS_TOKEN || (process.env.ZI_CLIENT_ID && process.env.ZI_CLIENT_SECRET));
}

async function getToken() {
  if (process.env.ZI_ACCESS_TOKEN) return process.env.ZI_ACCESS_TOKEN.trim();
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.token;
  const basic = Buffer.from(`${process.env.ZI_CLIENT_ID}:${process.env.ZI_CLIENT_SECRET}`).toString('base64');
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`ZoomInfo token request failed (${res.status}): ${text.slice(0, 300)}`);
  const json = JSON.parse(text);
  cachedToken = { token: json.access_token, expiresAt: Date.now() + (json.expires_in || 900) * 1000 };
  return cachedToken.token;
}

// ---------- Minimal MCP client over Streamable HTTP ----------
class McpClient {
  constructor() {
    this.sessionId = null;
    this.nextId = 1;
    this.tools = null;
    this.initialized = false;
  }

  async rpc(method, params, { notification = false } = {}) {
    const token = await getToken();
    const body = notification
      ? { jsonrpc: '2.0', method, params }
      : { jsonrpc: '2.0', id: this.nextId++, method, params };
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      'MCP-Protocol-Version': PROTOCOL_VERSION,
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    const res = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(body) });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    if (notification) return null;
    const raw = await res.text();
    if (!res.ok) {
      if (res.status === 401) cachedToken = null;
      throw new Error(`MCP ${method} failed (${res.status}): ${raw.slice(0, 400)}`);
    }
    const ctype = res.headers.get('content-type') || '';
    let msg;
    if (ctype.includes('text/event-stream')) {
      // Take the last JSON-RPC message that carries our id
      const events = raw.split(/\n\n/).map((chunk) =>
        chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
      ).filter(Boolean);
      for (const e of events) {
        try {
          const parsed = JSON.parse(e);
          if (parsed.id === body.id) msg = parsed;
        } catch { /* ignore keepalives */ }
      }
    } else {
      msg = JSON.parse(raw);
    }
    if (!msg) throw new Error(`MCP ${method}: no response message`);
    if (msg.error) throw new Error(`MCP ${method} error: ${msg.error.message || JSON.stringify(msg.error)}`);
    return msg.result;
  }

  async init() {
    if (this.initialized) return;
    await this.rpc('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'post-event-attendee-outreach-system', version: '1.0.0' },
    });
    await this.rpc('notifications/initialized', {}, { notification: true });
    this.initialized = true;
  }

  async listTools() {
    await this.init();
    if (this.tools) return this.tools;
    const out = [];
    let cursor;
    do {
      const r = await this.rpc('tools/list', cursor ? { cursor } : {});
      out.push(...(r.tools || []));
      cursor = r.nextCursor;
    } while (cursor);
    this.tools = out;
    return out;
  }

  async callTool(name, args) {
    await this.init();
    let r;
    for (let attempt = 1; ; attempt++) {
      try {
        r = await this.rpc('tools/call', { name, arguments: args });
        break;
      } catch (e) {
        // Back off on rate limits (25 req/s) and transient errors
        if (attempt < 5 && /\((429|502|503|504)\)/.test(e.message)) {
          await new Promise((res) => setTimeout(res, 1100 * attempt));
          continue;
        }
        throw e;
      }
    }
    if (r.isError) {
      const txt = (r.content || []).map((c) => c.text || '').join('\n');
      throw new Error(`Tool ${name} returned an error: ${txt.slice(0, 400)}`);
    }
    return r;
  }
}

let client = null;
function getClient() {
  if (!client) client = new McpClient();
  return client;
}
function resetClient() { client = null; }

// ---------- Result parsing helpers ----------
function toolResultToData(result) {
  if (result.structuredContent) return result.structuredContent;
  const texts = (result.content || []).filter((c) => c.type === 'text').map((c) => c.text);
  const parsed = [];
  for (const t of texts) {
    try { parsed.push(JSON.parse(t)); } catch { parsed.push(t); }
  }
  return parsed.length === 1 ? parsed[0] : parsed;
}

// Find the largest array of objects anywhere in a JSON value (the record list).
function findRecords(data) {
  let best = [];
  const walk = (v, depth) => {
    if (depth > 6 || v == null) return;
    if (Array.isArray(v)) {
      if (v.length && v.every((x) => x && typeof x === 'object' && !Array.isArray(x)) && v.length > best.length) best = v;
      v.forEach((x) => walk(x, depth + 1));
    } else if (typeof v === 'object') {
      Object.values(v).forEach((x) => walk(x, depth + 1));
    }
  };
  walk(data, 0);
  if (!best.length && data && typeof data === 'object' && !Array.isArray(data)) return [data];
  return best;
}

// Flatten nested keys: { a: { b: 1 } } -> { 'a.b': 1 }
function flatten(obj, prefix = '', out = {}) {
  if (obj == null || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

function pick(flat, patterns, { exclude } = {}) {
  for (const p of patterns) {
    for (const [k, v] of Object.entries(flat)) {
      if (exclude && exclude.test(k)) continue;
      if (/^(input|inputCriteria|retryInfo)\./i.test(k)) continue;
      const leaf = k.split('.').pop();
      if ((p.test(leaf) || p.test(k)) && v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) return v;
    }
  }
  return undefined;
}

function asText(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? x.name || x.value || JSON.stringify(x) : x)).join(', ');
  if (typeof v === 'object') return v.name || v.value || JSON.stringify(v);
  return String(v);
}

function asNumber(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  const s = String(v).replace(/,/g, '');
  const m = s.match(/([\d.]+)\s*([kmb])?/i);
  if (!m) return null;
  let n = parseFloat(m[1]);
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
  return n * mult;
}

function normalizeCompany(rec) {
  const flat = flatten(rec);
  const industries = pick(flat, [/^industries$/i, /primaryindustry/i, /industry/i, /sector/i]);
  const primary = pick(flat, [/^primaryindustry$/i, /^industry$/i]);
  const primaryList = Array.isArray(primary) ? primary : primary ? [primary] : [];
  return {
    ziCompanyId: pick(flat, [/^id$/i, /companyid/i, /company_id/i]),
    name: asText(pick(flat, [/^name$/i, /companyname/i, /company_name/i, /^company$/i])),
    domain: asText(pick(flat, [/domain/i, /website/i])),
    industry: (() => {
      const all = Array.isArray(industries) ? industries.map(asText) : asText(industries).split(/,\s*/);
      const sw = [...primaryList.map(asText), ...all].filter((x) => /software|services|financ|payment|bank/i.test(x) && !/^software$/i.test(x));
      return sw[0] || asText(primaryList[primaryList.length - 1]) || all[0] || '';
    })(),
    industryAll: asText(industries),
    employees: asNumber(pick(flat, [/employeecount$/i, /employee_count/i, /^employees$/i, /employee/i], { exclude: /range|growth/i }))
      ?? asNumber(pick(flat, [/employeerange/i, /employee_range/i])),
    employeeRange: asText(pick(flat, [/employeerange/i, /employee_range/i, /employeecountrange/i])),
    revenue: asNumber(pick(flat, [/^revenue$/i, /revenue$/i, /annualrevenue/i], { exclude: /range|growth/i })),
    revenueRange: asText(pick(flat, [/revenuerange/i, /revenue_range/i])),
    country: asText(pick(flat, [/country/i])),
    state: asText(pick(flat, [/state/i, /region/i])),
    city: asText(pick(flat, [/city/i])),
    funding: asText(pick(flat, [/fundingstage/i, /funding_stage/i, /lastfundingtype/i, /funding.*(round|type)/i, /totalfunding/i, /funding/i])),
    techs: asText(pick(flat, [/technolog/i, /techstack/i])).slice(0, 300),
    description: asText(pick(flat, [/description/i, /overview/i])).slice(0, 400),
    _raw: rec,
  };
}

function rootDomain(s) {
  return String(s || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
}

function normName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(inc|llc|ltd|corp|corporation|company|gmbh)$/, '');
}

// ZoomInfo enrich tools answer { company_1: { success, input, data }, company_2: ... } in input order.
function keyedResults(data, prefix) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const keys = Object.keys(data).filter((k) => new RegExp(`^${prefix}_\\d+$`).test(k));
  if (!keys.length) return null;
  return keys.map((k) => ({ index: Number(k.split('_').pop()) - 1, ok: !!data[k].success && !!data[k].data, data: data[k].data, error: data[k].error || data[k].message }));
}

// ---------- Adapters (schema-aware argument builders) ----------
function findTool(tools, patterns) {
  for (const p of patterns) {
    const t = tools.find((x) => p.test(x.name));
    if (t) return t;
  }
  return null;
}

// Build arguments for an "enrich companies" call from the tool's JSON schema.
function buildCompanyArgs(tool, companies) {
  const props = tool.inputSchema?.properties || {};
  const entries = Object.entries(props);
  // Case 1: an array of objects
  for (const [key, schema] of entries) {
    if (schema.type === 'array' && schema.items && (schema.items.type === 'object' || schema.items.properties)) {
      const ip = Object.keys(schema.items.properties || {});
      const nameKey = ip.find((k) => /name/i.test(k)) || 'companyName';
      const domainKey = ip.find((k) => /domain|website/i.test(k));
      return {
        [key]: companies.map((c) => {
          const o = { [nameKey]: c.name };
          if (domainKey && c.domain) o[domainKey] = c.domain;
          return o;
        }),
      };
    }
  }
  // Case 2: array of strings (names)
  for (const [key, schema] of entries) {
    if (schema.type === 'array' && (!schema.items || schema.items.type === 'string')) {
      return { [key]: companies.map((c) => c.domain || c.name) };
    }
  }
  // Case 3: single string param
  const strKey = entries.find(([k, s]) => s.type === 'string' && /name|compan|query|domain/i.test(k));
  if (strKey) return { [strKey[0]]: companies.map((c) => c.name).join(', ') };
  return { companies: companies.map((c) => ({ companyName: c.name })) };
}

function buildContactArgs(tool, people) {
  const props = tool.inputSchema?.properties || {};
  for (const [key, schema] of Object.entries(props)) {
    if (schema.type === 'array' && schema.items && (schema.items.type === 'object' || schema.items.properties)) {
      const ip = Object.keys(schema.items.properties || {});
      const full = ip.find((k) => /full.?name/i.test(k));
      const first = ip.find((k) => /first/i.test(k));
      const last = ip.find((k) => /last/i.test(k));
      const comp = ip.find((k) => /compan/i.test(k) && /name/i.test(k)) || ip.find((k) => /compan/i.test(k));
      const title = ip.find((k) => /title/i.test(k));
      return {
        [key]: people.map((p) => {
          const o = {};
          const [fn, ...rest] = p.name.split(' ');
          if (first && last) { o[first] = fn; o[last] = rest.join(' '); } else o[full || 'fullName'] = p.name;
          if (comp) o[comp] = p.company;
          return o;
        }),
      };
    }
  }
  return { contacts: people.map((p) => ({ fullName: p.name, companyName: p.company })) };
}

async function describeTools() {
  const tools = await getClient().listTools();
  return tools.map((t) => ({ name: t.name, description: (t.description || '').slice(0, 200), inputSchema: t.inputSchema }));
}

async function enrichCompanies(companies, onLog = () => {}) {
  const c = getClient();
  const tools = await c.listTools();
  const tool = findTool(tools, [/^enrich_compan(y|ies)$/i, /enrich.*compan/i]);
  if (!tool) throw new Error(`No company enrichment tool found. Tools: ${tools.map((t) => t.name).join(', ')}`);
  const results = new Map();
  const batches = [];
  for (let i = 0; i < companies.length; i += 10) batches.push(companies.slice(i, i + 10));
  let done = 0;
  const runBatch = async (batch) => {
    const args = buildCompanyArgs(tool, batch);
    const props = tool.inputSchema?.properties || {};
    if (props.requiredFields) args.requiredFields = COMPANY_FIELDS.filter((f) => (props.requiredFields.items?.enum || COMPANY_FIELDS).includes(f));
    if (props.userIntent) args.userIntent = 'Prioritize event attendees by scoring their companies against an ideal customer profile';
    try {
      const r = await c.callTool(tool.name, args);
      const data = toolResultToData(r);
      const keyed = keyedResults(data, 'company');
      if (keyed) {
        for (const k of keyed) {
          if (k.ok && batch[k.index]) results.set(batch[k.index].name, normalizeCompany(k.data));
        }
        done += batch.length;
        onLog(`Enriched ${done}/${companies.length} companies via ${tool.name} (${keyed.filter((k) => k.ok).length}/${batch.length} matched in this batch)`);
        return;
      }
      const records = findRecords(data).map(normalizeCompany);
      for (const input of batch) {
        const key = normName(input.name);
        const named = records.filter((rec) => normName(rec.name));
        const hit = named.find((rec) => normName(rec.name) === key)
          || (batch.length === 1 && records.length === 1 && records[0])
          || (records.length === batch.length && !named.length && records[batch.indexOf(input)]);
        if (hit) results.set(input.name, hit);
      }
    } catch (e) {
      onLog(`Batch failed (${batch.map((b) => b.name).join(', ')}): ${e.message}`);
    }
    done += batch.length;
    onLog(`Enriched ${done}/${companies.length} companies via ${tool.name}`);
  };
  // 2 batches in flight to stay under the rate limit
  for (let i = 0; i < batches.length; i += 2) await Promise.all(batches.slice(i, i + 2).map(runBatch));

  // Second pass: names that didn't match get resolved to a ZoomInfo companyId with the free
  // search_companies tool, then enriched by id.
  const missing = companies.filter((co) => !results.has(co.name));
  const searchTool = findTool(tools, [/^search_companies$/i]);
  if (missing.length && searchTool) {
    onLog(`Resolving ${missing.length} unmatched names with ${searchTool.name} (free)`);
    const resolved = [];
    for (let i = 0; i < missing.length; i += 4) {
      await Promise.all(missing.slice(i, i + 4).map(async (co) => {
        try {
          const r = await c.callTool(searchTool.name, { companyName: co.name, pageSize: 5, userIntent: 'Resolve event attendee company names to ZoomInfo companies' });
          const list = findRecords(toolResultToData(r)).map((x) => ({
            id: x.id, name: x.attributes?.name || x.name, emp: Number(x.attributes?.employeeCount || x.employeeCount || 0),
            site: rootDomain(x.attributes?.website || x.website || x.attributes?.domain || ''),
          }));
          const key = normName(co.name);
          const want = rootDomain(co.domain);
          // No prefix matching: it mapped "Qualified" to "Qualified Staffing" and "Opsin" to "OPS-In".
          let best = null, via = '';
          if (want) { best = list.find((x) => x.site && x.site === want); via = 'domain'; }
          if (!best) { best = list.filter((x) => x.site && normName(x.site.split('.')[0]) === key).sort((a, b) => b.emp - a.emp)[0]; via = 'website'; }
          if (!best) { best = list.filter((x) => normName(x.name) === key).sort((a, b) => b.emp - a.emp)[0]; via = 'name'; }
          if (best && best.id) resolved.push({ name: co.name, companyId: String(best.id), matchedVia: via });
        } catch (e) { onLog(`Search failed for ${co.name}: ${e.message}`); }
      }));
    }
    onLog(`Search resolved ${resolved.length}/${missing.length}; enriching them by companyId`);
    for (let i = 0; i < resolved.length; i += 10) {
      const batch = resolved.slice(i, i + 10);
      try {
        const args = { companies: batch.map((b) => ({ companyId: b.companyId })) };
        const props = tool.inputSchema?.properties || {};
        if (props.requiredFields) args.requiredFields = COMPANY_FIELDS;
        if (props.userIntent) args.userIntent = 'Prioritize event attendees by scoring their companies against an ideal customer profile';
        const keyed = keyedResults(toolResultToData(await c.callTool(tool.name, args)), 'company') || [];
        for (const k of keyed) if (k.ok && batch[k.index]) results.set(batch[k.index].name, { ...normalizeCompany(k.data), matchedVia: batch[k.index].matchedVia, lowConfidence: batch[k.index].matchedVia === 'name' });
      } catch (e) { onLog(`Enrich-by-id batch failed: ${e.message}`); }
    }
  }
  return results;
}

async function enrichContacts(people, onLog = () => {}) {
  const c = getClient();
  const tools = await c.listTools();
  const tool = findTool(tools, [/^enrich_contacts?$/i, /enrich.*contact/i]);
  if (!tool) throw new Error('No contact enrichment tool found');
  const results = new Map();
  for (let i = 0; i < people.length; i += 10) {
    const batch = people.slice(i, i + 10);
    try {
      const args = buildContactArgs(tool, batch);
      const props = tool.inputSchema?.properties || {};
      if (props.requiredFields) args.requiredFields = CONTACT_FIELDS.filter((f) => (props.requiredFields.items?.enum || CONTACT_FIELDS).includes(f));
      if (props.userIntent) args.userIntent = 'Verify titles of top-ranked event attendees for meeting prioritization';
      const r = await c.callTool(tool.name, args);
      const data = toolResultToData(r);
      const keyed = keyedResults(data, 'contact');
      const recs = keyed ? keyed.map((k) => (k.ok ? k.data : null)) : findRecords(data);
      const records = recs.map((rec) => {
        if (!rec) return null;
        const flat = flatten(rec);
        return {
          name: [asText(pick(flat, [/firstname/i])), asText(pick(flat, [/lastname/i]))].filter(Boolean).join(' ')
            || asText(pick(flat, [/fullname/i, /^name$/i])),
          title: asText(pick(flat, [/jobtitle/i, /^title$/i, /title/i])),
          managementLevel: asText(pick(flat, [/managementlevel/i, /management_level/i, /seniority/i])),
          department: asText(pick(flat, [/department/i, /jobfunction/i, /function/i])),
          linkedin: asText(pick(flat, [/linkedin/i])) || (JSON.stringify(rec).match(/https?:[^"]*linkedin\.com[^"]*/) || [''])[0],
        };
      });
      batch.forEach((p, i) => {
        const hit = keyed ? records[i] : records.find((r) => r && normName(r.name) === normName(p.name));
        if (hit) results.set(p.id, hit);
      });
    } catch (e) {
      onLog(`Contact batch failed: ${e.message}`);
    }
    onLog(`Enriched ${Math.min(i + 10, people.length)}/${people.length} contacts`);
  }
  return results;
}

module.exports = {
  hasCredentials, getToken, getClient, resetClient, describeTools, enrichCompanies, enrichContacts,
  normalizeCompany, findRecords, toolResultToData, normName, MCP_URL,
};
