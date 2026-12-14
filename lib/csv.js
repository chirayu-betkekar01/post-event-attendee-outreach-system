// Tiny RFC4180-ish CSV parser/writer (handles quotes, commas, newlines in quotes).
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQ = false;
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',' || c === '\t') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

// Map CSV rows to attendees, detecting name/title/company columns loosely.
function toAttendees(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (res) => header.findIndex((h) => res.some((r) => r.test(h)));
  let iName = idx([/^name$/, /full.?name/, /attendee/, /^contact/]);
  const iFirst = idx([/first/]);
  const iLast = idx([/last/]);
  const iTitle = idx([/title/, /role/, /position/]);
  const iCompany = idx([/company/, /organi[sz]ation/, /account/, /employer/]);
  const iEmail = idx([/e-?mail/]);
  const iDomain = idx([/domain/, /website/, /^url$/, /company.?site/]);
  const hasHeader = iTitle >= 0 || iCompany >= 0 || iName >= 0 || iFirst >= 0;
  const body = hasHeader ? rows.slice(1) : rows;
  if (!hasHeader) iName = 0;
  return body.map((r, i) => {
    const get = (j) => (j >= 0 ? (r[j] || '').trim() : '');
    const name = iName >= 0 ? get(iName) : [get(iFirst), get(iLast)].filter(Boolean).join(' ');
    return {
      id: i + 1,
      name,
      title: hasHeader ? get(iTitle) : (r[1] || '').trim(),
      company: hasHeader ? get(iCompany) : (r[2] || '').trim(),
      email: get(iEmail),
      domain: get(iDomain),
    };
  }).filter((a) => a.name || a.company);
}

function toCsv(rows, cols) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map((c) => esc(c.label)).join(','), ...rows.map((r) => cols.map((c) => esc(c.get(r))).join(','))].join('\n');
}

module.exports = { parseCsv, toAttendees, toCsv };
