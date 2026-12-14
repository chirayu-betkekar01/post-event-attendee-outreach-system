// Meeting notes: saved globally, matched to attendees by person, then by company.
// A match adds a modest score boost (never lifts a poor fit out of poor) and feeds the outreach text.

function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(inc|llc|ltd|corp|corporation|company|gmbh)$/, ''); }
function lower(s) { return ` ${String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `; }

const BOOST = { person: 8, company: 4 };

function matchNote(note, person) {
  const text = lower(note.text);
  const pName = norm(person.name);
  const pWords = lower(person.name).trim();
  const people = note.people || [];
  if (pName && (people.some((x) => norm(x.name) === pName) || (pWords.includes(' ') && text.includes(` ${pWords} `)))) return 'person';
  const cName = norm(person.company);
  const cWords = lower(person.company).trim();
  if (cName && cName.length >= 3 && (
    people.some((x) => norm(x.company) === cName) || (note.companies || []).some((c) => norm(c) === cName)
    // Text search only when the LLM extracted nothing; otherwise tools mentioned in a note
    // ("they use HubSpot") would tag HubSpot attendees as colleagues.
    || (!people.length && !(note.companies || []).length && cWords.length >= 4 && text.includes(` ${cWords} `)))) return 'company';
  return '';
}

function noteLine(note) {
  const ns = note.chips || [];
  const get = (l) => ns.filter((c) => c.label === l).map((c) => c.value).join('; ');
  const bits = [note.date && `on ${note.date}`, note.summary, get('Pain') && `pain: ${get('Pain')}`, get('Interest') && `interest: ${get('Interest')}`,
    get('Objection') && `objection: ${get('Objection')}`, get('Next step') && `next step: ${get('Next step')}`].filter(Boolean);
  return bits.join(' | ') || String(note.text).replace(/\s+/g, ' ').slice(0, 300);
}

// Mutates ranked rows: adds metBefore, meetingNote, noteBoost; re-sorts and re-ranks.
function applyNotes(ranked, notes) {
  if (!notes || !notes.length) return { ranked, matched: 0 };
  let matched = 0;
  for (const r of ranked) {
    let best = '', hits = [];
    for (const n of notes) {
      const m = matchNote(n, r);
      if (!m) continue;
      hits.push({ m, n });
      if (m === 'person') best = 'person'; else if (!best) best = 'company';
    }
    if (!best) continue;
    matched++;
    hits.sort((a, b) => (a.m === 'person' ? 0 : 1) - (b.m === 'person' ? 0 : 1));
    r.metBefore = best;
    r.meetingNote = hits.slice(0, 2).map(({ m, n }) => `${m === 'company' ? `[colleague at ${r.company}${(n.people || [])[0]?.name ? `: ${n.people[0].name}` : ''}] ` : ''}${noteLine(n)}`).join(' || ').slice(0, 600);
    const boost = BOOST[best];
    const before = r.score;
    r.score = before < 50 ? Math.min(49, before + boost) : Math.min(100, before + boost);
    r.noteBoost = r.score - before;
  }
  ranked.sort((a, b) => b.score - a.score || (a.rank || 0) - (b.rank || 0));
  ranked.forEach((r, i) => { r.rank = i + 1; });
  return { ranked, matched };
}

module.exports = { applyNotes, matchNote, noteLine };
