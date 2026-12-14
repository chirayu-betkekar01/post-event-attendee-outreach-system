// Mock enrichment used when ZoomInfo credentials are missing or the MCP is down.
// Values are rough, illustrative public-knowledge approximations, NOT ZoomInfo data.
// Unknown companies get a deterministic placeholder profile.

const KNOWN = {
  // name: [industry, employees, revenueUSD, country, domain]
  Alloy: ['Fintech / Identity Software', 300, 60e6, 'United States', 'alloy.com'],
  Anthropic: ['Artificial Intelligence Software', 2500, 5e9, 'United States', 'anthropic.com'],
  Artisan: ['Artificial Intelligence / Sales Software', 60, 10e6, 'United States', 'artisan.co'],
  AssemblyAI: ['Artificial Intelligence / Speech Software', 150, 30e6, 'United States', 'assemblyai.com'],
  'Assistant-UI': ['Developer Tools Software', 10, 1e6, 'United States', 'assistant-ui.com'],
  Atlassian: ['Collaboration Software', 12000, 5e9, 'Australia', 'atlassian.com'],
  Attention: ['Artificial Intelligence / Sales Software', 80, 15e6, 'United States', 'attention.tech'],
  'Aurasell AI': ['Artificial Intelligence / CRM Software', 40, 3e6, 'United States', 'aurasell.ai'],
  'Ayudo.ai': ['Artificial Intelligence Software', 15, 1e6, 'United States', 'ayudo.ai'],
  Backstory: ['Sales Software / Revenue Intelligence', 50, 8e6, 'United States', 'backstory.ai'],
  'Booking.com for Business': ['Travel / Business Software', 500, 200e6, 'Netherlands', 'booking.com'],
  Canva: ['Design Software', 5000, 3e9, 'Australia', 'canva.com'],
  Cardinal: ['Marketing Software', 40, 5e6, 'United States', 'cardinal.com'],
  Carta: ['Fintech / Equity Management Software', 1800, 400e6, 'United States', 'carta.com'],
  Cloudflare: ['Cloud Infrastructure / Security', 4500, 1.8e9, 'United States', 'cloudflare.com'],
  Contentsquare: ['Digital Analytics Software', 1800, 350e6, 'France', 'contentsquare.com'],
  CoreWeave: ['Cloud Infrastructure / AI Compute', 1200, 4e9, 'United States', 'coreweave.com'],
  Databricks: ['Data & AI Software', 8000, 3e9, 'United States', 'databricks.com'],
  DuploCloud: ['DevOps / Cloud Infrastructure Software', 120, 15e6, 'United States', 'duplocloud.com'],
  Exosphere: ['Artificial Intelligence Software', 15, 1e6, 'United States', 'exosphere.host'],
  Firebolt: ['Data Warehouse / Database Software', 200, 20e6, 'Israel', 'firebolt.io'],
  Fisent: ['Artificial Intelligence / Process Automation Software', 40, 5e6, 'United States', 'fisent.com'],
  G2: ['Software Reviews / Marketing Software', 900, 200e6, 'United States', 'g2.com'],
  'GC AI': ['Legal Tech / Artificial Intelligence', 50, 10e6, 'United States', 'getgc.ai'],
  Gamma: ['Artificial Intelligence / Presentation Software', 60, 50e6, 'United States', 'gamma.app'],
  Glean: ['Artificial Intelligence / Enterprise Search Software', 1000, 150e6, 'United States', 'glean.com'],
  Glyphic: ['Artificial Intelligence / Sales Software', 30, 3e6, 'United Kingdom', 'glyphic.ai'],
  Google: ['Internet / Software', 180000, 350e9, 'United States', 'google.com'],
  'Google Cloud & Google Workspace': ['Cloud Infrastructure / Software', 40000, 45e9, 'United States', 'cloud.google.com'],
  'Google DeepMind': ['Artificial Intelligence Research', 6000, null, 'United Kingdom', 'deepmind.google'],
  GrackerAI: ['Artificial Intelligence / Marketing Software', 10, 1e6, 'United States', 'gracker.ai'],
  HData: ['Data / Energy Regulatory Software', 60, 10e6, 'United States', 'hdata.com'],
  HappyFox: ['Customer Support Software', 300, 30e6, 'United States', 'happyfox.com'],
  Harvey: ['Legal Tech / Artificial Intelligence', 500, 100e6, 'United States', 'harvey.ai'],
  Higgsfield: ['Artificial Intelligence / Video Software', 80, 50e6, 'United States', 'higgsfield.ai'],
  Inspiren: ['Healthcare Technology', 120, 15e6, 'United States', 'inspiren.com'],
  Klaviyo: ['Marketing Automation Software', 2200, 1e9, 'United States', 'klaviyo.com'],
  Larridin: ['Artificial Intelligence / Analytics Software', 20, 2e6, 'United States', 'larridin.com'],
  'Launchpad.io': ['Sales Software', 15, 1e6, 'United States', 'launchpad.io'],
  Lightfield: ['Artificial Intelligence / CRM Software', 25, 2e6, 'United States', 'lightfield.app'],
  LinkedIn: ['Internet / Social Network', 20000, 16e9, 'United States', 'linkedin.com'],
  Lovable: ['Artificial Intelligence / Developer Tools Software', 150, 200e6, 'Sweden', 'lovable.dev'],
  Mobly: ['Artificial Intelligence / Sales Software', 15, 1e6, 'United States', 'mobly.ai'],
  Monaco: ['Artificial Intelligence / Sales Software', 40, 3e6, 'United States', 'monaco.com'],
  'Nue.io': ['Revenue Management / Billing Software', 70, 8e6, 'United States', 'nue.io'],
  OpenRouter: ['Artificial Intelligence / Developer Tools Software', 30, 20e6, 'United States', 'openrouter.ai'],
  Opsin: ['Security Software', 30, 3e6, 'United States', 'opsinsecurity.com'],
  Owner: ['Restaurant Marketing Software', 400, 50e6, 'United States', 'owner.com'],
  'Papaya Global': ['HR Tech / Payroll Software', 800, 100e6, 'Israel', 'papayaglobal.com'],
  PayPal: ['Financial Services / Payments', 25000, 30e9, 'United States', 'paypal.com'],
  Payhawk: ['Fintech / Spend Management Software', 650, 80e6, 'United Kingdom', 'payhawk.com'],
  Pebble: ['Software', 20, 2e6, 'United Kingdom', 'pebble.com'],
  'Personal AI': ['Artificial Intelligence Software', 40, 3e6, 'United States', 'personal.ai'],
  Personio: ['HR Tech / HR Software', 1900, 300e6, 'Germany', 'personio.com'],
  'Phinite AI': ['Artificial Intelligence / Financial Software', 15, 1e6, 'United States', 'phinite.ai'],
  'Plexe AI': ['Artificial Intelligence / Machine Learning Software', 10, 1e6, 'United Kingdom', 'plexe.ai'],
  Qodex: ['Developer Tools / API Testing Software', 20, 1e6, 'United States', 'qodex.ai'],
  Qualified: ['Marketing Software / Conversational Marketing', 300, 50e6, 'United States', 'qualified.com'],
  Redpanda: ['Data Streaming / Infrastructure Software', 200, 30e6, 'United States', 'redpanda.com'],
  Reevo: ['Artificial Intelligence / CRM Software', 40, 3e6, 'United States', 'reevo.ai'],
  'Relevance AI': ['Artificial Intelligence / Agent Platform Software', 150, 20e6, 'Australia', 'relevanceai.com'],
  Replit: ['Developer Tools / Artificial Intelligence Software', 200, 150e6, 'United States', 'replit.com'],
  'Retention Intelligence': ['Customer Success Software', 15, 1e6, 'United States', 'retentionintelligence.com'],
  Rippling: ['HR Tech / Workforce Management Software', 4500, 500e6, 'United States', 'rippling.com'],
  Rubrik: ['Security / Data Protection Software', 3000, 900e6, 'United States', 'rubrik.com'],
  SaaStr: ['Media / Events', 30, 15e6, 'United States', 'saastr.com'],
  Salesforce: ['CRM Software', 75000, 37e9, 'United States', 'salesforce.com'],
  'Scale Venture Partners': ['Venture Capital / Investment', 40, null, 'United States', 'scalevp.com'],
  Scalestack: ['Artificial Intelligence / Sales Software', 20, 2e6, 'United States', 'scalestack.com'],
  Shoplazza: ['E-commerce Software', 500, 50e6, 'China', 'shoplazza.com'],
  Snowflake: ['Data Cloud Software', 7800, 3.6e9, 'United States', 'snowflake.com'],
  'Spear by Samplead': ['Artificial Intelligence / Sales Software', 20, 2e6, 'Israel', 'samplead.co'],
  Stripe: ['Financial Services / Payments Software', 8500, 5e9, 'United States', 'stripe.com'],
  SuccessVP: ['Sales Consulting Services', 15, 2e6, 'United States', 'successvp.com'],
  Sunflower: ['Software', 20, 2e6, 'United States', 'sunflower.ai'],
  'Trissino Inc': ['Software', 20, 2e6, 'United States', 'trissino.com'],
  'Turgo AI': ['Artificial Intelligence / Sales Software', 10, 1e6, 'United States', 'turgo.ai'],
  Vercel: ['Cloud Infrastructure / Developer Tools Software', 700, 200e6, 'United States', 'vercel.com'],
  Vivun: ['Sales Software / Presales', 200, 30e6, 'United States', 'vivun.com'],
  Weaver: ['Artificial Intelligence Software', 15, 1e6, 'United States', 'weaver.ai'],
  Webflow: ['Website Builder Software', 900, 200e6, 'United States', 'webflow.com'],
  'Worldpay for Platforms': ['Financial Services / Payments', 1000, 500e6, 'United States', 'worldpay.com'],
  Yolk: ['Software', 15, 1e6, 'United States', 'yolk.ai'],
  'Zime AI': ['Artificial Intelligence / Sales Software', 30, 2e6, 'India', 'zime.ai'],
};

function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }

function mockCompany(name) {
  const k = KNOWN[name] || KNOWN[Object.keys(KNOWN).find((x) => x.toLowerCase() === String(name).toLowerCase())];
  if (k) {
    return { name, domain: k[4], industry: k[0], employees: k[1], revenue: k[2], country: k[3], mock: true };
  }
  const h = hash(String(name));
  const sizes = [12, 35, 80, 150, 400, 1200];
  const inds = ['Software', 'Artificial Intelligence Software', 'Financial Services', 'Marketing Software', 'IT Services'];
  const emp = sizes[h % sizes.length];
  return { name, domain: '', industry: inds[h % inds.length], employees: emp, revenue: emp * 150000, country: 'United States', mock: true };
}

function mockEnrich(companies) {
  const m = new Map();
  for (const c of companies) m.set(c.name, mockCompany(c.name));
  return m;
}

module.exports = { mockEnrich };
