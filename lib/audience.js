// "Send to ZoomInfo": push selected ranked attendees into a GTM Studio CONTACT audience.
// Each row is linked to a ZoomInfo person through the audience's ZI_CONTACT_ID match column, so
// ZoomInfo fills its own columns (first/last name, title, email, phone...). The contact id comes from
// the free search_contacts tool (name + company), cached in cache/contact_ids.json.
// Flow: upsert_audience (create) or get_audience (existing) -> manage_audience_columns (missing custom
// columns) -> manage_audience_rows (50 per call; rows already in the audience are updated, not duplicated).
const fs = require('fs');
const path = require('path');
const { signalsLine } = require('./signals');

const ID_CACHE = path.join(__dirname, '..', 'cache', 'contact_ids.json');
const loadIds = () => { try { return JSON.parse(fs.readFileSync(ID_CACHE, 'utf8')); } catch { return {}; } };
const saveIds = (c) => { fs.mkdirSync(path.dirname(ID_CACHE), { recursive: true }); fs.writeFileSync(ID_CACHE, JSON.stringify(c, null, 1)); };
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(inc|llc|ltd|corp|corporation|company|gmbh)$/, '');

const COLUMNS = [
  { key: 'name', name: 'Name', dataType: 'TEXT', get: (r) => r.name },
  { key: 'title', name: 'Title', dataType: 'TEXT', get: (r) => r.title || '' },
  { key: 'company', name: 'Company', dataType: 'TEXT', get: (r) => r.company || '' },
  { key: 'domain', name: 'Company Website', dataType: 'TEXT', get: (r) => r.company_data?.domain || '' },
  { key: 'score', name: 'Fit Score', dataType: 'INTEGER', get: (r) => Math.round(r.score) },
  { key: 'tier', name: 'Fit Tier', dataType: 'TEXT', get: (r) => ({ strong: 'Strong', medium: 'Medium', poor: 'Poor' }[r.tier] || '') },
  { key: 'why', name: 'Why Reach Out', dataType: 'LARGE_TEXT', get: (r) => r.pitch || r.reason || '' },
  { key: 'signals', name: 'ZoomInfo Signals', dataType: 'LARGE_TEXT', get: (r) => signalsLine(r.signals) },
  { key: 'met', name: 'Met Before', dataType: 'TEXT', get: (r) => (r.metBefore === 'person' ? 'Yes' : r.metBefore === 'company' ? 'Colleague' : '') },
  { key: 'note', name: 'Meeting Note', dataType: 'LARGE_TEXT', get: (r) => r.meetingNote || '' },
  { key: 'linkedin', name: 'LinkedIn', dataType: 'TEXT', get: (r) => r.linkedin || '' },
  { key: 'event', name: 'Event', dataType: 'TEXT', get: (r, ctx) => ctx.eventName },
];

// GTM Studio names allow only letters, numbers, spaces and , . - _ & ( ) ' / # +
const clean = (s, n) => String(s || '').replace(/[–—]/g, '-').replace(/[^A-Za-z0-9 ,.\-_&()'\/#+\n]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, n);

function selectRows(result, tiers, met) {
  if (!tiers.length && !met) return result.ranked;
  // Tiers and Met before combine as a union.
  return result.ranked.filter((r) => tiers.includes(r.tier) || (met && r.metBefore));
}

function plan(result, { tiers, met, name }) {
  const rows = selectRows(result, tiers, met);
  const label = tiers.length || met ? [...tiers.map((t) => t[0].toUpperCase() + t.slice(1)), ...(met ? ['Met before'] : [])].join(' + ') : 'All';
  const audName = clean(name || `${result.eventName} - ${label}`, 100);
  const desc = clean(`${rows.length} attendees from ${result.eventName}${result.eventDate ? ` (${result.eventDate})` : ''}, ranked against our ICP by Post Event Attendee Outreach System. Selection: ${label}.`, 500);
  return { name: audName, description: desc, rows, count: rows.length };
}

// Find each attendee's ZoomInfo contact id with search_contacts (free). Exact full-name match required;
// tries the ZoomInfo company id first, then the company name.
async function resolveContacts(zi, rows, log = () => {}) {
  const cache = loadIds();
  const out = new Map();
  const todo = [];
  for (const r of rows) {
    const k = `${norm(r.name)}|${norm(r.company)}`;
    const fresh = cache[k] && (cache[k].id || Date.now() - Date.parse(cache[k].at) < 7 * 86400e3); // retry misses after a week
    if (fresh) { if (cache[k].id) out.set(r, cache[k]); } else todo.push(r);
  }
  const c = zi.getClient();
  const search = async (args) => (zi.findRecords(zi.toolResultToData(await c.callTool('search_contacts', { ...args, pageSize: 10 }))) || []);
  const pickFrom = (list, r) => {
    const want = norm(r.name);
    const toks = String(r.name).trim().split(/\s+/).map(norm);
    // Exact full name, or same first name + a last name that is one of ours ("Matamala" for "Matamala Ortiz")
    const hits = list.filter((x) => x.attributes && (norm(`${x.attributes.firstName || ''}${x.attributes.lastName || ''}`) === want
      || (toks.length > 2 && norm(x.attributes.firstName) === toks[0] && toks.slice(1).includes(norm(x.attributes.lastName)))));
    const co = norm(r.company);
    return hits.find((x) => norm(x.attributes?.company?.name) === co) || hits.find((x) => norm(x.attributes?.company?.name).includes(co)) || hits[0];
  };
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(todo.slice(i, i + 4).map(async (r) => {
      const k = `${norm(r.name)}|${norm(r.company)}`;
      try {
        let hit = null, via = '';
        const cid = r.company_data && !r.company_data.mock && r.company_data.ziCompanyId;
        if (cid) { hit = pickFrom(await search({ fullName: r.name, companyIdList: [String(cid)] }), r); via = 'company id'; }
        if (!hit && r.company) { hit = pickFrom(await search({ fullName: r.name, companyName: r.company }), r); via = 'company name'; }
        const toks = String(r.name).trim().split(/\s+/);
        if (!hit && toks.length > 2 && r.company) { hit = pickFrom(await search({ firstName: toks[0], lastName: toks[1], companyName: r.company }), r); via = 'company name, short last name'; }
        if (hit && hit.id) {
          cache[k] = { id: String(hit.id), zName: `${hit.attributes?.firstName || ''} ${hit.attributes?.lastName || ''}`.trim(), zCompany: hit.attributes?.company?.name || '', zTitle: hit.attributes?.jobTitle || '', via, at: new Date().toISOString() };
          out.set(r, cache[k]);
        } else cache[k] = { id: '', at: new Date().toISOString() };
      } catch (e) { log(`Contact search failed for ${r.name}: ${e.message}`); }
    }));
  }
  saveIds(cache);
  return out;
}

async function preview(zi, result, opts) {
  const p = plan(result, opts);
  const ids = zi ? await resolveContacts(zi, p.rows) : new Map();
  return {
    name: p.name, description: p.description, count: p.count,
    matched: p.rows.filter((r) => ids.has(r)).length,
    matches: p.rows.filter((r) => ids.has(r)).map((r) => ({ name: r.name, company: r.company, ziName: ids.get(r).zName, ziCompany: ids.get(r).zCompany, ziTitle: ids.get(r).zTitle })),
    unmatched: p.rows.filter((r) => !ids.has(r)).map((r) => `${r.name} (${r.company})`),
    columns: COLUMNS.map((c) => `${c.name} (${c.dataType})`),
  };
}

async function pushAudience(zi, result, opts, log = () => {}) {
  const p = plan(result, opts);
  if (!p.count) throw new Error('No attendees in the selected tiers');
  const c = zi.getClient();
  const call = async (tool, args) => {
    const data = zi.toolResultToData(await c.callTool(tool, args));
    if (data && data.status === 'ERROR') throw new Error(`${tool}: ${data.message || 'error'}`);
    return data;
  };
  const getAud = async (id) => { const d = await call('get_audience', { audienceId: id, previewRows: true, previewRowLimit: 25 }); return d.audience || d; };

  const ids = await resolveContacts(zi, p.rows, log);
  log(`Matched ${ids.size}/${p.count} attendees to ZoomInfo contacts`);

  let aud;
  if (opts.audienceId) {
    aud = await getAud(opts.audienceId);
    log(`Updating existing audience "${aud.name}"`);
  } else {
    const created = await call('upsert_audience', {
      name: p.name, type: 'CONTACT', description: p.description,
      notes: clean('Created by Post Event Attendee Outreach System. Rows are event attendees supplied by the user (not ZoomInfo prospecting), scored against the seller ICP and linked to ZoomInfo contacts by id where found.', 1000),
      agentInstruction: `Create a new CONTACT audience named "${p.name}" to hold ${p.count} event attendees from "${result.eventName}" that the user ranked against their ideal customer profile. The rows come from the user's own attendee list, not from a ZoomInfo search, so create it empty; rows will be added next with manageAudienceRows, each linked to a ZoomInfo contact id where one was found.`,
    });
    const id = (created.audience || created).id;
    if (!id) throw new Error('upsert_audience returned no audience id');
    aud = await getAud(id);
    log(`Created audience "${p.name}" (${id})`);
  }

  // Custom columns: create only the ones the audience doesn't have yet
  let cols = aud.columns || [];
  const byName = (n) => cols.find((x) => String(x.name).toLowerCase() === n.toLowerCase() && x.columnType === 'CUSTOM');
  const missing = COLUMNS.filter((col) => !byName(col.name));
  if (missing.length) {
    const resp = await call('manage_audience_columns', {
      audienceId: aud.id,
      columns: missing.map((col) => ({ name: col.name, dataType: col.dataType, agentInstruction: `Create a ${col.dataType} column named "${col.name}" for values supplied directly via manageAudienceRows. Do not auto-populate it.` })),
      userIntent: 'Add columns for ranked event attendees: fit score, tier, outreach reason, ZoomInfo signals, meeting notes',
    });
    cols = [...cols, ...(resp.columns || resp.audience?.columns || [])];
  }
  const idOf = new Map(COLUMNS.map((col) => [col.key, byName(col.name)?.id]).filter(([, v]) => v));
  const matchCol = cols.find((x) => x.dataType === 'ZI_CONTACT_ID' && x.columnType === 'ZOOMINFO_MATCH') || cols.find((x) => x.dataType === 'ZI_CONTACT_ID');
  if (!matchCol) log('No ZoomInfo contact match column found; rows will carry only our columns');

  // Rows already in the audience (from an earlier send) are updated by Name + Company instead of duplicated
  const cell = (row, key) => (row.values || []).find((v) => v.columnId === idOf.get(key))?.value;
  const existing = new Map((aud.rows || []).map((row) => [`${norm(cell(row, 'name'))}|${norm(cell(row, 'company'))}`, row.id]));

  let added = 0, updated = 0, asString = false;
  const failed = [];
  for (let i = 0; i < p.rows.length; i += 50) {
    const batch = p.rows.slice(i, i + 50);
    const build = () => batch.map((r) => {
      const values = COLUMNS.filter((col) => idOf.has(col.key)).map((col) => ({ columnId: idOf.get(col.key), value: col.get(r, result) }))
        .filter((v) => v.value !== '' && v.value != null);
      const zid = ids.get(r)?.id;
      if (matchCol && zid) values.push({ columnId: matchCol.id, value: asString ? zid : Number(zid) });
      const rowId = existing.get(`${norm(r.name)}|${norm(r.company)}`);
      return rowId ? { rowId, values } : { values };
    });
    const table = ['| Name | Company | ZoomInfo Contact ID | Fit Score |', '|---|---|---|---|',
      ...batch.map((r) => `| ${r.name} | ${r.company} | ${ids.get(r)?.id || 'not found'} | ${Math.round(r.score)} |`)].join('\n');
    const send = () => call('manage_audience_rows', {
      audienceId: aud.id, rows: build(),
      agentInstruction: `Create or update ${batch.length} rows in audience ${aud.id} exactly as given in the structured rows field (one row per event attendee; rows with rowId are updates). The ZoomInfo Contact ID match column links each row to that ZoomInfo contact. Do not modify, enrich or deduplicate the supplied values. Summary:\n${table}`,
    });
    try {
      try { await send(); } catch (e) {
        if (!asString && /type|value|shape|integer|number/i.test(e.message)) { asString = true; await send(); } else throw e;
      }
      const rs = build();
      updated += rs.filter((x) => x.rowId).length; added += rs.filter((x) => !x.rowId).length;
      log(`Sent rows ${i + 1}-${i + batch.length}`);
    } catch (e) { failed.push(`rows ${i + 1}-${i + batch.length}: ${e.message}`); }
  }
  return {
    audienceId: aud.id, name: aud.name || p.name, url: aud.uiUrl || '', added, updated, total: p.count,
    matched: ids.size, unmatched: p.rows.filter((r) => !ids.has(r)).map((r) => `${r.name} (${r.company})`), failed, at: new Date().toISOString(),
  };
}

module.exports = { plan, preview, pushAudience, resolveContacts, COLUMNS };
