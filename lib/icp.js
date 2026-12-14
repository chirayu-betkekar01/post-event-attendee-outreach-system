// Turn a plain-English ICP into structured criteria, and classify job titles.

const INDUSTRIES = {
  'SaaS / Software': ['saas', 'software', 'b2b software', 'cloud software'],
  'AI / ML': ['ai', 'artificial intelligence', 'machine learning', 'ml', 'llm', 'genai', 'generative'],
  'Fintech / Payments': ['fintech', 'payments', 'payment', 'financial services', 'banking', 'finance software', 'spend management'],
  'Data / Analytics': ['data', 'analytics', 'database', 'data warehouse', 'bi'],
  'Developer tools / Infra': ['developer', 'devtools', 'dev tools', 'infrastructure', 'cloud infrastructure', 'devops', 'hosting'],
  'Security': ['security', 'cybersecurity', 'infosec', 'data protection'],
  'HR / People tech': ['hr tech', 'hcm', 'payroll', 'workforce'],
  'Marketing / Sales tech': ['martech', 'marketing tech', 'sales tech', 'salestech', 'revtech', 'crm', 'marketing software', 'sales software'],
  'E-commerce / Retail': ['ecommerce', 'e-commerce', 'retail', 'commerce', 'shopping'],
  'Healthcare': ['healthcare', 'health', 'medical', 'healthtech'],
  'Investors / VC': ['vc', 'venture', 'investor', 'investors', 'investment', 'private equity'],
  'Media / Events': ['media', 'publishing'],
  'Travel / Hospitality': ['travel', 'hospitality'],
  'Legal tech': ['legal', 'legaltech', 'law'],
};

// Terms used to match an industry label to enriched company text.
const INDUSTRY_MATCH_TERMS = {
  'SaaS / Software': ['software', 'saas', 'internet', 'computer'],
  'AI / ML': ['artificial intelligence', ' ai', 'ai ', 'machine learning', 'ai/'],
  'Fintech / Payments': ['financ', 'payment', 'bank', 'fintech', 'credit', 'spend'],
  'Data / Analytics': ['data', 'analytic', 'database', 'business intelligence'],
  'Developer tools / Infra': ['developer', 'infrastructure', 'cloud', 'hosting', 'devops', 'network'],
  'Security': ['security', 'backup', 'protection'],
  'HR / People tech': ['human resources', 'hr ', 'payroll', 'hcm', 'staffing', 'people'],
  'Marketing / Sales tech': ['marketing', 'sales', 'crm', 'advertising', 'customer relationship'],
  'E-commerce / Retail': ['commerce', 'retail', 'shopping'],
  'Healthcare': ['health', 'medical', 'hospital'],
  'Investors / VC': ['venture', 'investment', 'capital', 'private equity'],
  'Media / Events': ['media', 'event', 'publishing', 'conference', 'broadcast'],
  'Travel / Hospitality': ['travel', 'hospitality', 'hotel'],
  'Legal tech': ['legal', 'law'],
};

const FUNCTIONS = {
  Sales: ['sales', 'revenue leader', 'revenue leaders', 'revenue team', 'cro', 'gtm', 'go-to-market', 'business development', 'bd', 'account executive', 'partnerships', 'commercial'],
  Marketing: ['marketing', 'cmo', 'demand gen', 'growth marketing', 'brand', 'content'],
  'Revenue Ops': ['revops', 'revenue operations', 'sales ops', 'sales operations', 'gtm ops', 'operations'],
  Engineering: ['engineering', 'cto', 'technical', 'developer', 'technology'],
  Product: ['product', 'cpo'],
  Finance: ['finance', 'cfo', 'financial'],
  'HR / People': ['hr', 'people ops', 'people team', 'talent', 'chro', 'recruiting'],
  'Customer Success': ['customer success', 'support', 'customer experience', 'cx'],
  Data: ['data team', 'analytics', 'data leaders', 'head of data', 'heads of data', 'data science'],
  Executive: ['founder', 'ceo', 'executive', 'leadership', 'exec', 'president', 'owner'],
};

const SENIORITY_ORDER = ['IC', 'Manager', 'Director', 'VP', 'C-level'];

const GEOS = {
  'North America': ['north america', 'us', 'usa', 'u.s.', 'united states', 'america', 'canada', 'namer'],
  Europe: ['europe', 'emea', 'uk', 'united kingdom', 'eu', 'european', 'germany', 'france', 'dach'],
  APAC: ['apac', 'asia', 'australia', 'india', 'singapore', 'japan'],
  LATAM: ['latam', 'latin america', 'brazil', 'mexico'],
};

const GEO_COUNTRIES = {
  'North America': ['united states', 'usa', 'us', 'canada', 'america'],
  Europe: ['united kingdom', 'uk', 'england', 'ireland', 'germany', 'france', 'netherlands', 'spain', 'sweden', 'bulgaria', 'israel', 'denmark', 'switzerland', 'italy', 'poland', 'finland', 'norway', 'belgium', 'austria', 'portugal', 'estonia', 'lithuania'],
  APAC: ['australia', 'india', 'singapore', 'japan', 'china', 'new zealand', 'korea', 'hong kong'],
  LATAM: ['brazil', 'mexico', 'argentina', 'chile', 'colombia'],
};

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function hasTerm(text, term) {
  return new RegExp(`(^|[^a-z0-9])${escapeRe(term)}s?([^a-z0-9]|$)`, 'i').test(text);
}

function parseNum(s, unit) {
  let n = parseFloat(String(s).replace(/,/g, ''));
  const u = (unit || '').toLowerCase();
  if (u === 'k') n *= 1e3;
  if (u === 'm' || u === 'mm' || u === 'million') n *= 1e6;
  if (u === 'b' || u === 'billion') n *= 1e9;
  return n;
}

// Split text into positive and negative (excluded) parts.
function splitNegations(text) {
  const neg = [];
  // Markdown-style exclusion sections: a "Not a fit" / "Exclude" heading followed by bullet lines
  text = text.replace(/(not a fit|exclusions?|exclude|disqualif\w*|avoid|anti-?icp)[^\n]*\n((?:[ \t]*[-*•][^\n]*(?:\n|$))+)/gi, (m, h, bullets) => {
    neg.push(bullets);
    return ' ';
  });
  const pos = text.replace(/\b(?:exclude|excluding|not|no|avoid|except|skip|ignore|without)\b([^.;\n]*)/gi, (m, rest) => {
    neg.push(rest);
    return ' ';
  });
  return { pos, neg: neg.join(' ') };
}

function findCategories(text, dict) {
  const out = [];
  for (const [label, terms] of Object.entries(dict)) {
    if (terms.some((t) => hasTerm(text, t))) out.push(label);
  }
  return out;
}

function parseIcp(icpText) {
  let text = ` ${String(icpText || '').toLowerCase()} `;
  // "We sell <product> to <customers>": the product clause describes us, not the target, so drop it.
  const product = text.match(/\b(?:sell|selling|offer|provide|build|make|market)\b(.*?)\bto\b/);
  if (product) text = text.replace(product[0], ' ');
  const { pos, neg } = splitNegations(text);
  const crit = {
    industries: findCategories(pos, INDUSTRIES),
    excludeIndustries: findCategories(neg, INDUSTRIES),
    functions: findCategories(pos, FUNCTIONS).filter((f) => f !== 'Executive' || /founder|ceo|exec|leadership|president|owner/.test(pos)),
    seniority: [],
    geos: findCategories(pos, GEOS),
    employees: null, // [min, max]
    revenue: null, // [min, max]
    raw: icpText,
    product: product ? product[1].trim() : '',
  };
  // Seniority
  if (/c-level|c-suite|cxo|chief|\b(ceo|cro|cmo|cto|cfo|coo|cpo)s?\b|founder|exec/.test(pos)) crit.seniority.push('C-level');
  if (/\bvps?\b|vice president|svp|evp/.test(pos)) crit.seniority.push('VP');
  if (/director|head of|heads of/.test(pos)) crit.seniority.push('Director');
  if (/manager/.test(pos)) crit.seniority.push('Manager');
  if (/decision.?maker|senior leader|leadership/.test(pos) && !crit.seniority.length) crit.seniority.push('C-level', 'VP', 'Director');
  // C-level titles name a function too
  if (/\bcros?\b|chief revenue/.test(pos) && !crit.functions.includes('Sales')) crit.functions.push('Sales');
  if (/\bcmos?\b|chief marketing/.test(pos) && !crit.functions.includes('Marketing')) crit.functions.push('Marketing');

  // Employee size
  const empRange = pos.match(/(\d[\d,]*)\s*(k)?\s*(?:-|–|to)\s*(\d[\d,]*)\s*(k)?\s*(?:\+\s*)?(?:employees|emp|people|staff|headcount|fte)/);
  const empMin = pos.match(/(?:over|more than|at least|above|>|>=)\s*(\d[\d,]*)\s*(k)?\s*(?:employees|emp|people|staff)/) || pos.match(/(\d[\d,]*)\s*(k)?\s*\+\s*(?:employees|emp|people|staff)/);
  const empMax = pos.match(/(?:under|less than|fewer than|below|up to|<|<=)\s*(\d[\d,]*)\s*(k)?\s*(?:employees|emp|people|staff)/);
  if (empRange) crit.employees = [parseNum(empRange[1], empRange[2]), parseNum(empRange[3], empRange[4])];
  else if (empMin || empMax) crit.employees = [empMin ? parseNum(empMin[1], empMin[2]) : 0, empMax ? parseNum(empMax[1], empMax[2]) : Infinity];
  else if (/mid-?market/.test(pos)) crit.employees = [200, 2000];
  else if (/enterprise/.test(pos)) crit.employees = [1000, Infinity];
  else if (/\bsmb\b|small business|small and medium/.test(pos)) crit.employees = [1, 200];
  else if (/startup|early.?stage|seed|series a/.test(pos)) crit.employees = [1, 250];
  else if (/scale.?up|growth.?stage|series [b-d]/.test(pos)) crit.employees = [100, 1500];

  // Revenue / ARR
  const revRange = pos.match(/\$?\s*(\d[\d,.]*)\s*(k|m|mm|b|million|billion)?\s*(?:-|–|to)\s*\$?\s*(\d[\d,.]*)\s*(k|m|mm|b|million|billion)\s*(?:arr|revenue|in revenue)?/);
  const revMin = pos.match(/(?:over|more than|at least|above|>)\s*\$\s*(\d[\d,.]*)\s*(k|m|mm|b|million|billion)/);
  const revMax = pos.match(/(?:under|less than|below|up to|<)\s*\$\s*(\d[\d,.]*)\s*(k|m|mm|b|million|billion)/);
  if (revRange && /\$|arr|revenue/.test(revRange[0])) crit.revenue = [parseNum(revRange[1], revRange[2] || revRange[4]), parseNum(revRange[3], revRange[4])];
  else if (revMin || revMax) crit.revenue = [revMin ? parseNum(revMin[1], revMin[2]) : 0, revMax ? parseNum(revMax[1], revMax[2]) : Infinity];

  return crit;
}

function classifyTitle(title) {
  const t = ` ${String(title || '').toLowerCase()} `;
  let seniority = 'IC';
  if (/\b(ceo|cto|cfo|coo|cro|cmo|cpo|cio|ciso|chro|cco|chief)\b|founder|president|owner|managing partner|general partner/.test(t)) seniority = 'C-level';
  else if (/\b(vp|svp|evp|vice president)\b/.test(t)) seniority = 'VP';
  else if (/director|head of|\bhead\b|\bgm\b|general manager|managing director/.test(t)) seniority = 'Director';
  else if (/manager|\blead\b|principal/.test(t)) seniority = 'Manager';
  if (/vice president/.test(t)) seniority = 'VP';

  const functions = [];
  const add = (f) => { if (!functions.includes(f)) functions.push(f); };
  if (/\bcro\b|chief revenue|sales|revenue|\bgtm\b|go-to-market|business development|partnership|commercial|account exec/.test(t)) add('Sales');
  if (/\bcmo\b|marketing|growth|brand|demand|content|community|evangelis|developer relations/.test(t)) add('Marketing');
  if (/revops|revenue operations|sales operations|gtm operations|\bops\b/.test(t)) add('Revenue Ops');
  if (/\bcto\b|engineer|technolog|technical|\bit\b|architect/.test(t)) add('Engineering');
  if (/\bcpo\b|product/.test(t)) add('Product');
  if (/\bcfo\b|finance|financial/.test(t)) add('Finance');
  if (/people|\bhr\b|talent|recruit|chro/.test(t)) add('HR / People');
  if (/customer success|support|customer experience|\bcx\b|customer/.test(t)) add('Customer Success');
  if (/\bdata\b|analytics|(head|chief|vp|director|vice president) of (ai|ml)|chief ai|\bml\b|machine learning/.test(t)) add('Data');
  if (/\bceo\b|founder|president|owner|\bcoo\b|general manager|managing director|partner/.test(t)) add('Executive');
  return { seniority, functions };
}

const reCache = new Map();
function termRe(term) {
  if (!reCache.has(term)) {
    const esc = term.trim().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    // A trailing space means "word ends here" and keeps its old meaning ("grackerai " still counts as AI)
    reCache.set(term, / $/.test(term) && !/^ /.test(term) ? new RegExp(`${esc}(?![a-z])`) : new RegExp(`(^|[^a-z])${esc}`));
  }
  return reCache.get(term);
}

function industryLabelsForText(text) {
  const t = ` ${String(text || '').toLowerCase()} `;
  // Terms must start at a word boundary: "multimedia" is not "media", "prevention" is not "event"
  return Object.entries(INDUSTRY_MATCH_TERMS).filter(([, terms]) => terms.some((x) => termRe(x).test(t))).map(([l]) => l);
}

function geoForCountry(country) {
  const c = String(country || '').toLowerCase().trim();
  if (!c) return null;
  for (const [g, list] of Object.entries(GEO_COUNTRIES)) if (list.some((x) => c === x || c.includes(x))) return g;
  return null;
}

module.exports = { parseIcp, classifyTitle, industryLabelsForText, geoForCountry, SENIORITY_ORDER };
