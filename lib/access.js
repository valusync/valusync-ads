// Who can see what. Every person who signs in needs an admin's approval first,
// then gets a role, a set of sections and a set of ad accounts.

export const SECTIONS = [
  ['creatives', 'Creatives'],
  ['reports', 'Reports'],
  ['actions', 'Action list'],
  ['launcher', 'Bulk launcher'],
  ['history', 'Launch history'],
  ['templates', 'Templates'],
  ['rules', 'Rules & KPIs'],
  ['team', 'Team & access'],
  ['accounts', 'Accounts']
];
const SECTION_IDS = SECTIONS.map((s) => s[0]);

export const ROLES = {
  admin: { label: 'Admin', sections: SECTION_IDS },
  buyer: { label: 'Media buyer', sections: ['creatives', 'reports', 'actions', 'launcher', 'history'] },
  creative: { label: 'Creative team', sections: ['creatives'] },
  client: { label: 'Client', sections: ['creatives'] }
};

const lower = (s) => String(s || '').trim().toLowerCase();
const listEnv = (v) => String(v || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);

export function isEnvAdmin(env, email) { return listEnv(env.ADMIN_EMAILS).includes(lower(email)); }

function parseList(v, fallback) {
  if (v === '*') return '*';
  try { const a = JSON.parse(v); return Array.isArray(a) ? a : fallback; } catch { return fallback; }
}

export function cleanSections(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter((s) => SECTION_IDS.includes(s)))];
}

export async function getMember(env, email) {
  return env.DB.prepare('SELECT * FROM members WHERE email = ?').bind(lower(email)).first();
}

// Turns a session plus the members table into the user object every request sees.
export async function resolveUser(env, session) {
  const email = lower(session.email);
  if (email === 'dev@localhost' || isEnvAdmin(env, email)) {
    // Admins named in Cloudflare's ADMIN_EMAILS setting can never lock themselves out.
    await env.DB.prepare(`INSERT INTO members (email, name, role, sections, accounts, status, requested_at, approved_at, approved_by)
      VALUES (?, ?, 'admin', ?, '*', 'active', ?, ?, 'setup') ON CONFLICT(email) DO UPDATE SET role='admin', status='active', accounts='*', sections=excluded.sections`)
      .bind(email, session.name || email, JSON.stringify(SECTION_IDS), new Date().toISOString(), new Date().toISOString()).run();
    return { email, name: session.name || email, role: 'admin', sections: SECTION_IDS, accounts: '*', status: 'active', admin: true };
  }
  const m = await getMember(env, email);
  if (!m) return { email, name: session.name || email, status: 'none', sections: [], accounts: [], admin: false };
  const now = Date.now();
  if (!m.last_seen_at || now - Date.parse(m.last_seen_at) > 3600e3) {
    await env.DB.prepare('UPDATE members SET last_seen_at = ? WHERE email = ?').bind(new Date(now).toISOString(), email).run();
  }
  const sections = m.role === 'admin' ? SECTION_IDS : cleanSections(parseList(m.sections, []));
  return {
    email, name: m.name || session.name || email, role: m.role, status: m.status,
    sections, accounts: m.role === 'admin' ? '*' : parseList(m.accounts, []), admin: m.role === 'admin'
  };
}

export const can = (user, section) => !!user && (user.admin || (user.sections || []).includes(section));
export const canAccount = (user, id) => !!user && (user.admin || user.accounts === '*' || (user.accounts || []).includes(id));

// Records a sign-in request from someone not yet approved.
export async function requestAccess(env, email, name) {
  await env.DB.prepare(`INSERT OR IGNORE INTO members (email, name, role, sections, accounts, status, requested_at)
    VALUES (?, ?, 'creative', '[]', '[]', 'pending', ?)`).bind(lower(email), name || email, new Date().toISOString()).run();
}

// Which section each API path needs. Paths not listed only need an approved account.
const GUARDS = [
  ['/api/team', ['team']],
  ['/api/debug', ['admin']],
  ['/api/backfill', ['admin']],
  ['/api/creatives', ['creatives']],
  ['/api/creative/', ['creatives']],
  ['/api/video/', ['creatives']],
  ['/api/preview/', ['creatives']],
  ['/api/launches', ['history', 'launcher']],
  ['/api/launch', ['launcher']],
  ['/api/drive', ['launcher']],
  ['/api/upload', ['launcher']],
  ['/api/meta-options', ['launcher', 'templates']],
  ['/api/geo', ['launcher', 'templates']],
  ['/api/proven-copy', ['launcher']],
  ['/api/templates', ['launcher', 'templates']],
  ['/api/rules', ['rules']],
  ['/api/reports', ['reports']],
  ['/api/actions', ['actions']]
];

export function guardFor(pathname) {
  const hit = GUARDS.find(([p]) => pathname === p || pathname.startsWith(p.endsWith('/') ? p : p + '/') || pathname.startsWith(p + '?'));
  return hit ? hit[1] : null;
}

export function allowedBy(user, needs) {
  if (!needs) return true;
  if (needs.includes('admin')) return user.admin;
  return needs.some((s) => can(user, s));
}
