// Score each attendee against parsed ICP criteria and explain why.
const { classifyTitle, industryLabelsForText, geoForCountry, SENIORITY_ORDER } = require('./icp');

const WEIGHTS = { industry: 20, employees: 15, revenue: 10, geo: 10, seniority: 15, function: 30 };

function fmtEmployees(n) {
  if (n == null) return '';
  if (n >= 1000) return `${Math.round(n / 100) / 10}k emp`;
  return `${Math.round(n)} emp`;
}
function fmtMoney(n) {
  if (n == null) return '';
  if (n >= 1e9) return `$${Math.round(n / 1e8) / 10}B`;
  if (n >= 1e6) return `$${Math.round(n / 1e6)}M`;
  return `$${Math.round(n / 1e3)}K`;
}

function rangeScore(value, [min, max]) {
  if (value == null) return null; // unknown
  if (value >= min && value <= max) return 1;
  // Partial credit within 2x of the range edges
  if (value < min && value >= min / 2) return 0.5;
  if (value > max && value <= max * 2) return 0.5;
  return 0;
}

function scoreAttendee(person, company, crit) {
  const role = classifyTitle(person.title || person.enrichedTitle);
  const parts = []; // {key, score (0..1 or null), label}
  const hits = [];
  const misses = [];
  const companyText = [company?.industry, company?.industryAll, company?.name].filter(Boolean).join(' ');
  const companyIndustries = company ? industryLabelsForText(companyText) : [];
  // Description mentions count as a weaker signal (ZoomInfo descriptions are long and mention many things)
  const descIndustries = company?.description ? industryLabelsForText(company.description).filter((i) => !companyIndustries.includes(i)) : [];
  let excluded = null;
  let founderCredit = false;

  if (crit.excludeIndustries.length && company) {
    // Exclusions need a clear match. ZoomInfo files many software companies under the broad
    // "Media & Internet" parent, so that bucket is ignored, and a company whose primary industry
    // is software can only be excluded by its primary industry (Personio was excluded as "Media").
    const primary = industryLabelsForText(`${company.industry || ''} ${company.name || ''}`);
    const all = industryLabelsForText(String(company.industryAll || '').replace(/media\s*&\s*internet/gi, ''));
    const pool = /software/i.test(company.industry || '') ? primary : [...new Set([...primary, ...all])];
    const bad = crit.excludeIndustries.find((i) => pool.includes(i));
    if (bad) excluded = bad;
  }

  const kw = crit.industryKeywords || [];
  if (crit.industries.length || kw.length) {
    let s = null;
    if (company && companyText) {
      const lowText = companyText.toLowerCase();
      const lowDesc = String(company.description || '').toLowerCase();
      const matched = [...crit.industries.filter((i) => companyIndustries.includes(i)), ...kw.filter((k) => lowText.includes(k))];
      const weak = [...crit.industries.filter((i) => descIndustries.includes(i)), ...kw.filter((k) => !lowText.includes(k) && lowDesc.includes(k))];
      s = matched.length ? 1 : weak.length ? 0.6 : 0;
      if (matched.length) hits.push(matched.join(' + '));
      else if (weak.length) hits.push(`${weak.join(' + ')} (from description)`);
      else misses.push(`industry (${company.industry || 'other'})`);
    }
    parts.push({ key: 'industry', score: s });
  }

  if (crit.employees) {
    const s = rangeScore(company?.employees, crit.employees);
    if (s === 1) hits.push(fmtEmployees(company.employees));
    else if (s === 0.5) hits.push(`${fmtEmployees(company.employees)} (near size range)`);
    else if (s === 0) misses.push(`size (${fmtEmployees(company.employees)})`);
    parts.push({ key: 'employees', score: s });
  }

  if (crit.revenue) {
    const s = rangeScore(company?.revenue, crit.revenue);
    if (s === 1) hits.push(`${fmtMoney(company.revenue)} revenue`);
    else if (s === 0) misses.push(`revenue ${fmtMoney(company.revenue)}`);
    parts.push({ key: 'revenue', score: s });
  }

  if (crit.geos.length) {
    const g = geoForCountry(company?.country);
    const s = g == null ? null : crit.geos.includes(g) ? 1 : 0;
    if (s === 1) hits.push(`HQ ${company.country}`);
    else if (s === 0) misses.push(`HQ in ${company.country}`);
    parts.push({ key: 'geo', score: s });
  }

  if (crit.seniority.length) {
    const idx = SENIORITY_ORDER.indexOf(role.seniority);
    const want = crit.seniority.map((x) => SENIORITY_ORDER.indexOf(x));
    let s = want.includes(idx) ? 1 : want.some((w) => Math.abs(w - idx) === 1) ? 0.5 : 0;
    if (s === 1) hits.push(role.seniority);
    else misses.push(`seniority (${role.seniority})`);
    parts.push({ key: 'seniority', score: s });
  }

  if (crit.functions.length) {
    const matched = crit.functions.filter((f) => role.functions.includes(f));
    let s = matched.length ? 1 : 0;
    // Founders/CEOs at small companies usually own the buying decision for every function.
    if (!s && role.functions.includes('Executive')) {
      s = company?.employees != null && company.employees <= 300 ? 0.75 : 0.35;
      if (s >= 0.75) founderCredit = true;
    }
    if (matched.length) hits.push(`${matched.join('/')} leader`);
    else if (s < 0.75) misses.push(`role (${role.functions.filter((f) => f !== 'Executive').join('/') || (role.functions.includes('Executive') ? 'general exec' : 'unclear')}, not ${crit.functions.join('/')})`);
    parts.push({ key: 'function', score: s });
  }

  // Weighted average over criteria the ICP specifies. Unknown data counts as 0.4 (slight penalty, not zero).
  let num = 0;
  let den = 0;
  for (const p of parts) {
    const w = WEIGHTS[p.key];
    den += w;
    num += w * (p.score == null ? 0.4 : p.score);
  }
  let score = den ? Math.round((num / den) * 100) : 50;
  if (excluded) score = Math.min(score, 10);
  // A company 10x outside the size range is a different kind of buyer: cap at Poor (49)
  let farOff = null;
  const emp = company?.employees;
  if (!excluded && crit.employees && emp != null) {
    const [lo, hi] = crit.employees;
    const range = `${fmtEmployees(lo).replace(' emp', '')}-${hi === Infinity || hi == null ? '∞' : fmtEmployees(hi).replace(' emp', '')}`;
    if (hi != null && hi !== Infinity && emp > hi * 10) farOff = `${fmtEmployees(emp).replace(' emp', '')} employees, far above your ${range} range`;
    else if (lo > 0 && emp < lo / 10) farOff = `${fmtEmployees(emp).replace(' emp', '')} employee${emp === 1 ? '' : 's'}, far below your ${range} range`;
    if (farOff) score = Math.min(score, 49);
  }

  const unknown = parts.filter((p) => p.score == null).map((p) => p.key);
  let reason;
  const titleParts = String(person.title || person.enrichedTitle || 'Attendee').split(/, | - /);
  const shortTitle = (titleParts[0].length < 20 && titleParts[1] ? `${titleParts[0]}, ${titleParts[1]}` : titleParts[0]).trim();
  const size = company?.employees != null ? `${Math.round(company.employees).toLocaleString('en-US')}-person ` : '';
  const ind = company?.industry ? String(company.industry).split(/[\/|;]/)[0].trim() : '';
  const where = company?.country ? ` (${company.country})` : '';
  const desc = `${size}${ind || 'company'}`;
  const art = /^(8|11[,-]|18[,-]|[aeiou])/i.test(desc) ? 'an' : 'a';
  const who = `${shortTitle} at ${company ? `${art} ${size}${ind || 'company'}${ind ? ' company' : ''}${where}` : person.company}`;
  if (excluded) reason = `${who}; excluded by your ICP (${excluded}).`;
  else if (farOff) reason = `${who}; capped at Poor: ${farOff}.`;
  else if (!misses.length && !unknown.length && founderCredit) reason = `${who}; founder who likely owns the buying decision, fits company criteria.`;
  else if (!misses.length && !unknown.length) reason = `${who}; hits every ICP criterion.`;
  else if (score >= 85) reason = `${who}; strong fit${founderCredit ? ', founder likely owns the decision' : ''}${misses.length ? `, but ${misses[0]}` : ''}.`;
  else if (misses.length) reason = `${who}; held back by ${misses.slice(0, 2).join(' and ')}.`;
  else reason = `${who}; partial fit, missing data on ${unknown.join(', ')}.`;
  return {
    score,
    reason,
    seniority: role.seniority,
    functions: role.functions,
    companyIndustries,
    breakdown: Object.fromEntries(parts.map((p) => [p.key, p.score])),
    unknown,
  };
}

function rankAttendees(people, companyMap, crit) {
  const scored = people.map((p) => {
    const company = companyMap.get(p.company) || null;
    const s = scoreAttendee(p, company, crit);
    return { ...p, company_data: company, ...s };
  });
  // Tie-break: higher seniority, then known data
  scored.sort((a, b) => b.score - a.score
    || SENIORITY_ORDER.indexOf(b.seniority) - SENIORITY_ORDER.indexOf(a.seniority)
    || a.unknown.length - b.unknown.length);
  scored.forEach((s, i) => { s.rank = i + 1; });
  return scored;
}

module.exports = { rankAttendees, scoreAttendee, fmtEmployees, fmtMoney, WEIGHTS };
