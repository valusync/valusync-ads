// ValuSync Ads — creative analytics dashboard (front end).
// Plain JavaScript, no build step: edit and push, Cloudflare redeploys.

import { $, esc, store, api } from './ui.js';
import * as Team from './team.js';
import * as Launcher from './launcher.js';
import * as Rules from './rules.js';
import * as Reports from './reports.js';

const S = {
  user: null, accounts: [], account: store.get('account', null),
  preset: store.get('preset', 'l7'), custom: store.get('custom', null),
  status: store.get('status', 'all'), format: store.get('format', 'all'), minSpend: store.get('minSpend', 0),
  groupBy: store.get('groupBy', 'none'), sort: store.get('sort', 'spend'), q: '',
  data: null, loading: false, syncing: false, syncMsg: null, dpOpen: false
};
S.chart = { on: true, metrics: ['spend', 'roas'], n: 8, ...store.get('chart', {}) };
const can = (sec) => !!S.user && (S.user.admin || (sec === 'settings' ? ['team', 'accounts'].some((x) => (S.user.sections || []).includes(x)) : (S.user.sections || []).includes(sec)));

// ---------- numbers ----------
const acct = () => S.accounts.find((a) => a.id === S.account) || {};
function money(v, digits, compact = false) {
  const cur = acct().currency || 'USD';
  if (v == null || !isFinite(v)) return '—';
  const abs = Math.abs(v);
  const o = { style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol' };
  if (compact && abs >= 10000) Object.assign(o, { notation: 'compact', maximumFractionDigits: abs >= 100000 ? 1 : 1 });
  else { const d = digits ?? (abs >= 1000 || (compact && abs >= 100) ? 0 : 2); Object.assign(o, { maximumFractionDigits: d, minimumFractionDigits: d }); }
  try { return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', o).format(v); }
  catch { return Number(v).toFixed(digits ?? 2); }
}
const num = (v) => (v == null || !isFinite(v) ? '—' : new Intl.NumberFormat(acct().currency === 'INR' ? 'en-IN' : 'en-GB', { maximumFractionDigits: 0 }).format(v));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(d) + '%');
const ratio = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(2) + 'x');
const div = (a, b) => (b ? a / b : null);

function metrics(m, isVideo = true) {
  const spend = +m.spend || 0, imp = +m.impressions || 0, clicks = +m.link_clicks || 0;
  const purch = +m.purchases || 0, rev = +m.revenue || 0;
  return {
    spend, revenue: rev, purchases: purch, impressions: imp, clicks,
    roas: div(rev, spend), cpa: div(spend, purch), cpm: div(spend * 1000, imp), ctr: div(clicks, imp), cpc: div(spend, clicks),
    hook: isVideo ? div(+m.video_3s || 0, imp) : null,
    hold: isVideo ? div(+m.thruplays || 0, imp) : null,
    video3s: +m.video_3s || 0, thruplays: +m.thruplays || 0
  };
}
const isVid = (a) => a.format === 'video' || !!a.video_id;
// Green = 15%+ above the account's ROAS for the range, red = 15%+ below.
function roasClass(r) {
  const avg = S.data ? metrics(S.data.totals || {}).roas : null;
  if (r == null || !avg) return '';
  return r >= avg * 1.15 ? 'up' : r <= avg * 0.85 ? 'down' : '';
}

// ---------- naming convention → tags ----------
// Reads tags from ad names, tolerating mistakes: any order, any separator
// (_ - | space), any letter case, extra words like "Copy". The full ad name is
// always shown; tags are an extra layer on top.
const FORMAT_WORDS = {
  ugc: 'UGC', static: 'Static', image: 'Static', img: 'Static', carousel: 'Carousel', car: 'Carousel',
  reel: 'Reel', reels: 'Reel', video: 'Video', vid: 'Video', talkinghead: 'Talking head', th: 'Talking head',
  testimonial: 'Testimonial', review: 'Review', reviews: 'Review', founder: 'Founder', demo: 'Demo',
  gif: 'GIF', meme: 'Meme', unboxing: 'Unboxing', podcast: 'Podcast', greenscreen: 'Green screen',
  skit: 'Skit', vsl: 'VSL', story: 'Story', stories: 'Story', collage: 'Collage', comparison: 'Comparison', vs: 'Comparison'
};
const NOISE = /^(copy|dup|duplicate|new|final|ad|\d{1,8})$/i;
function nameTags(name) {
  const tokens = String(name || '').split(/[\s_|\-–—\/.,+()\[\]]+/).filter(Boolean);
  let hook = null, version = null, format = null;
  const rest = [];
  for (const t of tokens) {
    const l = t.toLowerCase();
    if (!hook && /^(h|hook)0*\d{1,2}$/.test(l)) { hook = 'Hook ' + Number(l.replace(/\D/g, '')); continue; }
    if (!version && /^v(er)?\d{1,3}$/.test(l)) { version = 'v' + l.replace(/\D/g, ''); continue; }
    if (!format && FORMAT_WORDS[l]) { format = FORMAT_WORDS[l]; continue; }
    if (!NOISE.test(t)) rest.push(t);
  }
  if (!hook && !version && !format) return null; // not following the convention at all
  const pretty = (s) => (/^[A-Z0-9]{2,3}$/.test(s) ? s : s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (c) => c.toUpperCase()));
  return { angle: rest.length ? pretty(rest[0]) : null, hook, format, version };
}

// ---------- dates (in the ad account's time zone) ----------
function todayIn(tz) { try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC' }).format(new Date()); } catch { return new Date().toISOString().slice(0, 10); } }
function addDays(ymd, n) { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const dow = (ymd) => (new Date(ymd + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
const PRESETS = [
  ['today', 'Today'], ['yday', 'Yesterday'], ['l7', 'Last 7 days'], ['l14', 'Last 14 days'], ['l28', 'Last 28 days'],
  ['l30', 'Last 30 days'], ['tw', 'This week'], ['lw', 'Last week'], ['tm', 'This month'], ['lm', 'Last month'],
  ['ty', 'This year'], ['ly', 'Last year'], ['max', 'Maximum'], ['custom', 'Custom range']
];
function rangeFor(p) {
  const t = todayIn(acct().timezone), y = addDays(t, -1);
  const [Y, M] = t.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  const monthStart = `${Y}-${pad(M)}-01`;
  switch (p) {
    case 'today': return [t, t];
    case 'yday': return [y, y];
    case 'l7': return [addDays(t, -7), y];
    case 'l14': return [addDays(t, -14), y];
    case 'l28': return [addDays(t, -28), y];
    case 'l30': return [addDays(t, -30), y];
    case 'tw': return [addDays(t, -dow(t)), t];
    case 'lw': { const s = addDays(t, -dow(t) - 7); return [s, addDays(s, 6)]; }
    case 'tm': return [monthStart, t];
    case 'lm': { const e = addDays(monthStart, -1); return [e.slice(0, 8) + '01', e]; }
    case 'ty': return [`${Y}-01-01`, t];
    case 'ly': return [`${Y - 1}-01-01`, `${Y - 1}-12-31`];
    case 'max': return [acct().first_date || addDays(t, -30), t];
    case 'custom': return S.custom && S.custom[0] && S.custom[1] ? S.custom : [addDays(t, -7), y];
  }
  return [addDays(t, -7), y];
}
function fmtDate(ymd, withYear = true) {
  const d = new Date(ymd + 'T00:00:00Z');
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: withYear ? 'numeric' : undefined, timeZone: 'UTC' });
}
function fmtRange([a, b]) {
  if (a === b) return fmtDate(a);
  return `${fmtDate(a, a.slice(0, 4) !== b.slice(0, 4))} – ${fmtDate(b)}`;
}

// ---------- icons ----------
const I = {
  cal: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5B616E" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  down: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5B616E" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  sync: (spin) => `<svg class="${spin ? 'spin' : ''}" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>`,
  play: (s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="#16181D" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>`,
  search: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#5B616E" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'
};

// ---------- routing ----------
const PAGES = { reports: 'reports', launch: 'launcher', history: 'history', templates: 'templates', rules: 'rules', actions: 'actions', settings: 'settings' };
function route() {
  const full = location.hash.replace(/^#\/?/, '');
  const [h, qs] = full.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  if (h.startsWith('ad/')) return { view: 'ad', id: h.slice(3), query };
  if (h === 'table') return { view: 'table', query };
  if (h === 'team' || h === 'accounts') return { view: 'settings', tab: h, query };
  if (h.startsWith('reports/')) return { view: 'reports', id: h.split('/')[1], query };
  if (h.startsWith('settings')) return { view: 'settings', tab: h.split('/')[1] || '', query };
  if (PAGES[h]) return { view: h, query };
  return { view: 'grid', query };
}
function firstAllowed() {
  const order = [['grid', 'creatives'], ['reports', 'reports'], ['actions', 'actions'], ['launch', 'launcher'], ['history', 'history'], ['rules', 'rules'], ['templates', 'templates'], ['settings', 'settings']];
  const hit = order.find(([, sec]) => can(sec));
  return hit ? hit[0] : null;
}

const NI = {
  chart: '<path d="M4 19V5M4 19h16M8 15v-4M12 15V8M16 15v-6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  rocket: '<path d="M5 15c-1 1-1.5 3.5-1.5 5.5 2 0 4.5-.5 5.5-1.5M14 4c3 0 6 3 6 6-1.5 4-6 7.5-9 8.5L5.5 13C6.5 10 10 5.5 14 4z"/><circle cx="14.5" cy="9.5" r="1.5"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  scale: '<path d="M12 4v16M5 8h14M7 8l-3 6a3 3 0 0 0 6 0zM17 8l-3 6a3 3 0 0 0 6 0z"/>',
  bolt: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  deck: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8M7 12l3-3 2 2 4-4"/>'
};
const ni = (k) => `<svg class="ni" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NI[k]}</svg>`;
const BUYING = [['actions', 'actions', 'Action list', 'list'], ['launch', 'launcher', 'Bulk launcher', 'rocket'], ['history', 'history', 'Launch history', 'clock'], ['templates', 'templates', 'Templates', 'copy'], ['rules', 'rules', 'Rules &amp; KPIs', 'scale']];
const TITLES = { reports: 'Reports', grid: 'Creative analytics', table: 'Creative analytics', ad: 'Creative', actions: 'Action list', launch: 'Bulk launcher', history: 'Launch history', templates: 'Templates', rules: 'Rules & KPIs', settings: 'Settings' };

function renderNav() {
  const r = route();
  const on = (v) => (r.view === v || (v === 'grid' && ['grid', 'table', 'ad'].includes(r.view)) ? 'on' : '');
  const buying = BUYING.filter(([, sec]) => can(sec));
  const inBuying = buying.some(([v]) => v === r.view);
  if (inBuying) store.set('navBuying', true);
  const open = inBuying || store.get('navBuying', true);
  $('#nav').innerHTML = `
    ${can('creatives') ? `<a href="#/grid" class="${on('grid')}">${ni('chart')}<span>Creative analytics</span></a>` : ''}
    ${can('reports') ? `<a href="#/reports" class="${on('reports')}">${ni('deck')}<span>Reports</span></a>` : ''}
    ${buying.length ? `<button class="navgroup ${open ? 'open' : ''}" id="grpBuying" aria-expanded="${open}">${ni('bolt')}<span>Media buying</span>${ni('chev')}</button>
      <div class="navsub" ${open ? '' : 'hidden'}>${buying.map(([v, , label, icon]) => `<a href="#/${v}" class="${on(v)}">${ni(icon)}<span>${label}</span></a>`).join('')}</div>` : ''}
    <div class="navspace"></div>
    ${can('settings') ? `<a href="#/settings" class="${on('settings')}">${ni('gear')}<span>Settings</span></a>` : ''}`;
  $('#grpBuying') && ($('#grpBuying').onclick = () => { store.set('navBuying', !open); renderNav(); });
  $('#mtitle').textContent = TITLES[r.view] || '';
  document.title = `${TITLES[r.view] || 'ValuSync'} · ValuSync Ads`;
  if (S.user) {
    const nm = S.user.name && S.user.name !== S.user.email ? S.user.name : S.user.email;
    const initials = nm.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('');
    $('#who').innerHTML = `<div class="avatar" aria-hidden="true">${esc(initials)}</div><div class="who-t"><b>${esc(nm)}</b><span>${esc(S.user.role === 'admin' ? 'Admin' : S.user.role === 'buyer' ? 'Media buyer' : S.user.role === 'client' ? 'Client' : 'Creative team')}</span></div><button id="logout" class="iconbtn" aria-label="Sign out" title="Sign out"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/></svg></button>`;
    $('#logout').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/login.html'; };
  }
}

function setDrawer(open) {
  document.body.classList.toggle('nav-open', open);
  $('#menuBtn').setAttribute('aria-expanded', String(open));
}
$('#menuBtn').onclick = () => setDrawer(!document.body.classList.contains('nav-open'));
$('#scrim').onclick = () => setDrawer(false);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawer(false); });

// ---------- top bar ----------
function topBar() {
  const a = acct();
  const rg = rangeFor(S.preset);
  const label = PRESETS.find((p) => p[0] === S.preset)?.[1] || 'Last 7 days';
  const synced = a.last_synced_at ? new Date(a.last_synced_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ', ' + new Date(a.last_synced_at).toLocaleDateString([], { day: 'numeric', month: 'short' }) : 'never';
  const st = String(a.last_sync_status || '');
  const isDetail = route().view === 'ad';
  return `
  <div class="topbar">
    <div class="tb-title"><h1>${isDetail ? 'Creative' : 'Creative analytics'}</h1>
      <div class="sub">${S.syncing ? 'Pulling the latest numbers from Meta…' : `Synced ${esc(synced)} · auto-sync every 3 hours`}</div></div>
    <div class="tb-ctrls">
      <label class="ctl acct"><span class="ctl-l">Account</span><select id="acct" aria-label="Ad account">
        ${S.accounts.filter((x) => x.enabled).map((x) => `<option value="${esc(x.id)}" ${x.id === S.account ? 'selected' : ''}>${esc(x.name || x.id)}</option>`).join('')}
      </select></label>
      <div class="dp">
        <button class="ctl" id="dpBtn" aria-expanded="${S.dpOpen}" aria-haspopup="dialog"><span class="ctl-l">Date range</span><span class="ctl-v">${I.cal}<b>${esc(label)}</b><span class="muted dp-range">${esc(fmtRange(rg))}</span></span></button>
        ${S.dpOpen ? datePop(rg) : ''}
      </div>
      <button class="btn dark syncbtn" id="syncBtn" ${S.syncing ? 'disabled' : ''} aria-label="Sync now">${I.sync(S.syncing)}<span>${S.syncing ? 'Syncing…' : 'Sync now'}</span></button>
    </div>
  </div>
  ${st.startsWith('error') && !S.syncing ? `<div class="note err">Last sync failed: ${esc(st.slice(8, 200))}</div>` : ''}
  ${S.preset === 'today' ? `<div class="note">Showing today since 00:00 in the account's time zone (${esc(a.timezone || 'UTC')}). Meta updates today's numbers with a short delay.</div>` : ''}
  ${S.syncMsg ? `<div class="note ${S.syncMsg.err ? 'err' : ''}">${esc(S.syncMsg.text)}</div>` : ''}`;
}

function datePop(rg) {
  return `<div class="dp-pop" role="dialog" aria-label="Choose dates">
    <div class="dp-list">${PRESETS.map(([k, l]) => `<button data-preset="${k}" class="${k === S.preset ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="dp-right">
      <b style="font-size:13px">Custom range</b>
      <label>From<input type="date" id="dpFrom" value="${rg[0]}"></label>
      <label>To<input type="date" id="dpTo" value="${rg[1]}"></label>
      <div class="row" style="justify-content:space-between">
        <span class="muted" style="font-size:12px">Compared with the period just before</span>
        <button class="btn dark sm" id="dpApply">Apply</button>
      </div>
    </div></div>`;
}

function wireTopBar() {
  $('#acct').onchange = (e) => { S.account = e.target.value; store.set('account', S.account); S.data = null; load(); };
  $('#dpBtn').onclick = () => { S.dpOpen = !S.dpOpen; render(); };
  document.querySelectorAll('[data-preset]').forEach((b) => b.onclick = () => {
    S.preset = b.dataset.preset; store.set('preset', S.preset);
    if (S.preset !== 'custom') { S.dpOpen = false; load(); } else render();
  });
  const apply = $('#dpApply');
  if (apply) apply.onclick = () => {
    const f = $('#dpFrom').value, t = $('#dpTo').value;
    if (f && t && f <= t) { S.custom = [f, t]; store.set('custom', S.custom); S.preset = 'custom'; store.set('preset', 'custom'); }
    S.dpOpen = false; load();
  };
  $('#syncBtn').onclick = doSync;
}

async function doSync() {
  if (S.syncing) return;
  S.syncing = true; S.syncMsg = null; render();
  try {
    const r = await api('/api/sync', { method: 'POST', body: JSON.stringify({ account: S.account }) });
    S.syncMsg = r.ok ? null : { err: true, text: `Sync failed: ${r.last_sync_status || r.status}` };
  } catch (e) { S.syncMsg = { err: true, text: 'Sync failed: ' + e.message }; }
  S.syncing = false;
  await loadAccounts();
  await load();
}

// ---------- KPI strip ----------
function kpis() {
  const c = metrics(S.data.totals || {}), p = metrics(S.data.previous || {});
  const delta = (a, b, kind, goodUp = true) => {
    if (a == null || b == null || !isFinite(a) || !isFinite(b) || b === 0) return '<span class="dl flat">—</span>';
    const d = kind === 'pts' ? (a - b) * 100 : (a - b) / Math.abs(b) * 100;
    const cls = goodUp === null || Math.abs(d) < 0.05 ? 'flat' : (d > 0) === goodUp ? 'up' : 'down';
    const arrow = d > 0 ? '↑' : d < 0 ? '↓' : '';
    const txt = arrow + ' ' + Math.abs(d).toFixed(kind === 'pts' ? 2 : 1) + (kind === 'pts' ? ' pts' : '%');
    return `<span class="dl ${cls}">${txt}</span>`;
  };
  const K = [
    ['Spend', money(c.spend, undefined, true), delta(c.spend, p.spend, '%', null)],
    ['Revenue', money(c.revenue, undefined, true), delta(c.revenue, p.revenue, '%')],
    ['ROAS', ratio(c.roas), delta(c.roas, p.roas, '%')],
    ['Purchases', num(c.purchases), delta(c.purchases, p.purchases, '%')],
    ['CPA', money(c.cpa), delta(c.cpa, p.cpa, '%', false)],
    ['CTR (link)', pct(c.ctr, 2), delta(c.ctr, p.ctr, 'pts')],
    ['Hook rate', pct(c.hook), delta(c.hook, p.hook, 'pts')],
    ['Hold rate', pct(c.hold), delta(c.hold, p.hold, 'pts')]
  ];
  const r = S.data.range || {};
  return `<section class="kpis" aria-label="Account totals">${K.map(([l, v, d]) => `<div class="kpi"><div class="l">${l}</div><div class="vrow"><div class="v" title="${esc(v)}">${v}</div>${d}</div></div>`).join('')}</section>
    <div class="foot">Arrows compare with ${r.prevSince ? esc(fmtRange([r.prevSince, r.prevUntil])) : 'the previous period of the same length'}.</div>`;
}

// ---------- filters / sorting / grouping ----------
const SORTS = { spend: 'Spend', revenue: 'Revenue', roas: 'ROAS', purchases: 'Purchases', cpa: 'CPA', ctr: 'CTR', hook: 'Hook rate', hold: 'Hold rate' };
function statusLabel(a) {
  const s = String(a.effective_status || a.status || '');
  if (s === 'ACTIVE') return ['Active', 'var(--good)'];
  if (s.includes('PAUSED')) return ['Paused', 'var(--warn)'];
  if (s === 'ARCHIVED' || s === 'DELETED') return ['Archived', 'var(--muted)'];
  return [s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : 'Unknown', 'var(--muted)'];
}
function visibleAds() {
  const q = S.q.trim().toLowerCase();
  let ads = (S.data?.ads || []).map((a) => ({ ...a, m: metrics(a, isVid(a)), nt: nameTags(a.name) }));
  ads = ads.filter((a) => {
    if (S.status === 'active' && a.effective_status !== 'ACTIVE') return false;
    if (S.status === 'paused' && !String(a.effective_status || '').includes('PAUSED')) return false;
    if (S.format !== 'all' && a.format !== S.format) return false;
    if (a.m.spend < (+S.minSpend || 0)) return false;
    if (q && !(`${a.name} ${a.campaign_name} ${a.adset_name} ${(a.tags || []).join(' ')}`.toLowerCase().includes(q))) return false;
    return true;
  });
  const key = S.sort, asc = key === 'cpa';
  ads.sort((x, y) => {
    const a = x.m[key], b = y.m[key];
    if (a == null && b == null) return 0; if (a == null) return 1; if (b == null) return -1;
    return asc ? a - b : b - a;
  });
  return ads;
}
function groups(ads) {
  if (S.groupBy === 'none') return [[null, ads]];
  const g = new Map();
  for (const a of ads) {
    let k;
    if (S.groupBy === 'campaign') k = a.campaign_name || 'No campaign';
    else if (S.groupBy === 'format') k = (a.nt && a.nt.format) || (a.format ? a.format.charAt(0).toUpperCase() + a.format.slice(1) : null);
    else k = a.nt ? a.nt[S.groupBy] : null;
    k = k || `No ${S.groupBy} in ad name`;
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(a);
  }
  return [...g.entries()].sort((x, y) => sum(y[1]) - sum(x[1]));
}
const sum = (ads) => ads.reduce((t, a) => t + a.m.spend, 0);
function groupTotals(ads) {
  const t = { spend: 0, impressions: 0, link_clicks: 0, purchases: 0, revenue: 0, video_3s: 0, thruplays: 0 };
  for (const a of ads) for (const k of Object.keys(t)) t[k] += +a[k] || 0;
  return metrics(t);
}

function toolbar(view) {
  const opt = (v, cur, l) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${l}</option>`;
  const fsel = (id, label, html) => `<label class="fsel"><span>${label}</span><select id="${id}">${html}</select></label>`;
  const n = visibleAds().length, total = (S.data?.ads || []).length;
  return `<div class="filters">
    <div class="f-top">
      <div class="seg" role="tablist" aria-label="View"><a href="#/grid" class="${view === 'grid' ? 'on' : ''}" aria-label="Grid view"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg>Grid</a><a href="#/table" class="${view === 'table' ? 'on' : ''}" aria-label="Table view"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>Table</a></div>
      <label class="search">${I.search}<input id="q" type="search" placeholder="Search ads, campaigns or tags" aria-label="Search" value="${esc(S.q)}"></label>
      <span class="count">${n === total ? `${total} creatives` : `${n} of ${total} creatives`}</span>
    </div>
    <div class="f-row">
      ${fsel('fStatus', 'Status', opt('all', S.status, 'All') + opt('active', S.status, 'Active') + opt('paused', S.status, 'Paused'))}
      ${fsel('fFormat', 'Format', opt('all', S.format, 'All') + opt('video', S.format, 'Video') + opt('image', S.format, 'Image') + opt('carousel', S.format, 'Carousel') + opt('flexible', S.format, 'Flexible'))}
      ${fsel('fMin', 'Spend', [0, 10, 50, 100, 500, 1000].map((v) => opt(v, S.minSpend, v ? `≥ ${money(v, 0)}` : 'Any')).join(''))}
      ${fsel('fGroup', 'Group', opt('none', S.groupBy, 'None') + opt('angle', S.groupBy, 'Angle') + opt('hook', S.groupBy, 'Hook') + opt('format', S.groupBy, 'Format') + opt('campaign', S.groupBy, 'Campaign'))}
      ${fsel('fSort', 'Sort', Object.entries(SORTS).map(([k, l]) => opt(k, S.sort, `${l} ${k === 'cpa' ? '↑' : '↓'}`)).join(''))}
    </div>
  </div>`;
}
function wireToolbar() {
  const set = (k, v) => { S[k] = v; store.set(k, v); render(); };
  $('#q').oninput = (e) => { S.q = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); };
  $('#fStatus').onchange = (e) => set('status', e.target.value);
  $('#fFormat').onchange = (e) => set('format', e.target.value);
  $('#fMin').onchange = (e) => set('minSpend', +e.target.value);
  $('#fGroup').onchange = (e) => set('groupBy', e.target.value);
  $('#fSort').onchange = (e) => set('sort', e.target.value);
}

// ---------- thumbnails, with the Facebook Page picture as the fallback ----------
function pageId(a) {
  const p = String((a && a.post_id) || '').split('_')[0];
  return /^\d{5,}$/.test(p) ? p : (S.data && S.data.default_page) || (detailCache && detailCache.default_page) || null;
}
const pagePic = (a) => { const id = pageId(a); return id ? `https://graph.facebook.com/${id}/picture?type=large` : null; };
function thumbImg(a, src) {
  const pp = pagePic(a);
  src = src || a.thumbnail_url;
  if (src) return `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="${pp ? `this.onerror=null;this.className='pp';this.src='${esc(pp)}'` : 'this.remove()'}">`;
  return pp ? `<img class="pp" src="${esc(pp)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
}

// ---------- comparison chart (Motion-style) ----------
const CHART_METRICS = {
  spend: ['Spend', (m) => m.spend, (v) => money(v, undefined, true)],
  revenue: ['Revenue', (m) => m.revenue, (v) => money(v, undefined, true)],
  roas: ['ROAS', (m) => m.roas, (v) => ratio(v)],
  purchases: ['Purchases', (m) => m.purchases, (v) => num(v)],
  cpa: ['CPA', (m) => m.cpa, (v) => money(v, undefined, true)],
  ctr: ['CTR (link)', (m) => m.ctr, (v) => pct(v, 2)],
  hook: ['Hook rate', (m) => m.hook, (v) => pct(v)],
  hold: ['Hold rate', (m) => m.hold, (v) => pct(v)],
  cpm: ['CPM', (m) => m.cpm, (v) => money(v, undefined, true)]
};
const CH_COLORS = ['#6A4CF0', '#D46BC5', '#13A08F'];
const GROUP_NAMES = { angle: 'angles', hook: 'hooks', format: 'formats', campaign: 'campaigns' };

function chartItems() {
  const ads = visibleAds();
  if (S.groupBy === 'none') {
    return ads.slice(0, S.chart.n).map((a) => ({ name: a.name, href: `#/ad/${encodeURIComponent(a.id)}`, m: a.m, ads: [a] }));
  }
  return groups(ads).slice(0, S.chart.n).map(([g, list]) => ({
    name: g, m: groupTotals(list), count: list.length,
    ads: (list.filter((a) => a.thumbnail_url).length ? list.filter((a) => a.thumbnail_url) : list).slice(0, 4)
  }));
}

function chartView() {
  const c = S.chart;
  const avail = Object.entries(CHART_METRICS).filter(([k]) => !c.metrics.includes(k));
  const head = `<div class="ch-head">
    <div class="ch-metrics">${c.metrics.map((k, i) => `<span class="mchip"><i style="background:${CH_COLORS[i]}">${i + 1}</i>${esc(CHART_METRICS[k][0])}<button data-chrm="${k}" aria-label="Remove ${esc(CHART_METRICS[k][0])}">×</button></span>`).join('')}
      ${c.on && c.metrics.length < 3 ? `<label class="addm"><span>+ Add metric</span><select id="chAdd" aria-label="Add metric"><option value=""></option>${avail.map(([k, [l]]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>` : ''}</div>
    <div class="ch-right">${c.on ? `<label class="fsel"><span>Show</span><select id="chN">${[5, 8, 12, 20].map((n) => `<option value="${n}" ${n === c.n ? 'selected' : ''}>Top ${n}</option>`).join('')}</select></label>` : ''}
      <button class="btn sm" id="chToggle" aria-expanded="${c.on}">${c.on ? 'Hide chart' : 'Show chart'}</button></div>
  </div>`;
  if (!c.on) return `<section class="panel chart off" aria-label="Comparison chart">${head}</section>`;
  const items = chartItems();
  if (!items.length || !c.metrics.length) return `<section class="panel chart">${head}<div class="muted" style="font-size:13px">${c.metrics.length ? 'Nothing to chart with these filters.' : 'Add a metric to see the chart.'}</div></section>`;
  const val = (k, it) => { const v = CHART_METRICS[k][1](it.m); return v != null && isFinite(v) ? v : null; };
  const maxes = c.metrics.map((k) => Math.max(0, ...items.map((it) => val(k, it) || 0)));
  const cols = items.map((it) => {
    const bars = c.metrics.map((k, i) => {
      const v = val(k, it);
      const h = v != null && maxes[i] ? Math.max(1.5, (v / maxes[i]) * 100) : 0;
      const txt = v == null ? '—' : CHART_METRICS[k][2](v);
      return `<div class="bar" style="--h:${h.toFixed(1)}%;--c:${CH_COLORS[i]}" title="${esc(CHART_METRICS[k][0])}: ${esc(txt)}"><span>${esc(txt)}</span></div>`;
    }).join('');
    const th = it.ads.length > 1 ? `<div class="cthumb q">${it.ads.map((a) => thumbImg(a)).join('')}</div>` : `<div class="cthumb">${thumbImg(it.ads[0])}</div>`;
    const inner = `<div class="cbars" style="--n:${c.metrics.length}">${bars}</div>${th}<div class="clabel" title="${esc(it.name)}">${esc(it.name)}</div>${it.count ? `<div class="csub">${it.count} ad${it.count > 1 ? 's' : ''}</div>` : ''}`;
    return it.href ? `<a class="ccol" href="${it.href}">${inner}</a>` : `<div class="ccol">${inner}</div>`;
  }).join('');
  const what = S.groupBy === 'none' ? `Top ${items.length} creatives, sorted by ${SORTS[S.sort] || 'spend'}` : `Top ${items.length} ${GROUP_NAMES[S.groupBy] || 'groups'} by spend`;
  return `<section class="panel chart" aria-label="Comparison chart">${head}
    <div class="ch-title">${esc(what)} · follows the filters below. Each metric has its own scale.</div>
    <div class="ch-plot"><div class="ch-cols">${cols}</div></div></section>`;
}

function wireChart() {
  const save = () => { store.set('chart', S.chart); render(); };
  document.querySelectorAll('[data-chrm]').forEach((b) => b.onclick = () => { S.chart.metrics = S.chart.metrics.filter((k) => k !== b.dataset.chrm); save(); });
  const add = $('#chAdd');
  if (add) add.onchange = () => { if (add.value && !S.chart.metrics.includes(add.value)) { S.chart.metrics.push(add.value); save(); } };
  const n = $('#chN');
  if (n) n.onchange = () => { S.chart.n = Number(n.value); save(); };
  $('#chToggle').onclick = () => { S.chart.on = !S.chart.on; save(); };
}

// ---------- grid ----------
function formatBadge(a) {
  const f = (a.format || 'other').toUpperCase();
  return f === 'OTHER' ? 'AD' : f;
}
function tagChips(a) {
  const out = [];
  if (a.nt) {
    if (a.nt.angle) out.push(`<span class="tag a">${esc(a.nt.angle)}</span>`);
    if (a.nt.hook) out.push(`<span class="tag">${esc(a.nt.hook)}</span>`);
    if (a.nt.format) out.push(`<span class="tag">${esc(a.nt.format)}</span>`);
  }
  for (const t of a.tags || []) out.push(`<span class="tag m">${esc(t)}</span>`);
  return out.length ? `<div class="tags">${out.join('')}</div>` : '';
}
function card(a) {
  const [sl, sc] = statusLabel(a), m = a.m, v = isVid(a);
  return `<a class="card" href="#/ad/${esc(a.id)}">
    <div class="thumb">
      ${thumbImg(a)}
      <span class="badge">${formatBadge(a)}</span>
      <span class="status"><i style="background:${sc}"></i>${sl}</span>
      ${v ? `<span class="play">${I.play()}</span>` : ''}
    </div>
    <div class="cbody">
      <div class="cname mono">${esc(a.name)}</div>
      ${tagChips(a)}
      <div class="mets">
        <div><div class="l">Spend</div><div class="v">${money(m.spend, undefined, true)}</div></div>
        <div><div class="l">ROAS</div><div class="v ${roasClass(m.roas)}">${ratio(m.roas)}</div></div>
        <div><div class="l">CPA</div><div class="v">${money(m.cpa, undefined, true)}</div></div>
        <div><div class="l">Hook rate</div><div class="v s">${pct(m.hook)}</div></div>
        <div><div class="l">Hold rate</div><div class="v s">${pct(m.hold)}</div></div>
        <div><div class="l">CTR</div><div class="v s">${pct(m.ctr, 2)}</div></div>
      </div>
    </div></a>`;
}
function groupHeader(name, ads) {
  if (name == null) return '';
  const t = groupTotals(ads);
  return `<div class="group-h"><h2>${esc(name)}</h2><span class="muted">${ads.length} creatives · ${money(t.spend)} spend · ${ratio(t.roas)} ROAS · ${money(t.cpa)} CPA</span></div>`;
}
function gridView() {
  const ads = visibleAds();
  if (!ads.length) return emptyState();
  return groups(ads).map(([g, list]) => `${groupHeader(g, list)}<div class="grid">${list.map(card).join('')}</div>`).join('');
}

// ---------- table ----------
const COLS = [
  ['spend', 'Spend', (m) => money(m.spend)], ['revenue', 'Revenue', (m) => money(m.revenue)], ['roas', 'ROAS', (m) => ratio(m.roas)],
  ['purchases', 'Purchases', (m) => num(m.purchases)], ['cpa', 'CPA', (m) => money(m.cpa)], ['cpm', 'CPM', (m) => money(m.cpm, 2)],
  ['ctr', 'CTR (link)', (m) => pct(m.ctr, 2)], ['cpc', 'CPC (link)', (m) => money(m.cpc, 2)], ['hook', 'Hook rate', (m) => pct(m.hook)],
  ['hold', 'Hold rate', (m) => pct(m.hold)], ['thruplays', 'ThruPlays', (m) => num(m.thruplays)]
];
function tableView() {
  const ads = visibleAds();
  if (!ads.length) return emptyState();
  return groups(ads).map(([g, list]) => {
    const t = groupTotals(list);
    return `${groupHeader(g, list)}<div class="tablebox"><table class="t">
      <thead><tr><th scope="col" style="width:24%">Creative</th><th scope="col" style="text-align:left">Status</th>
      ${COLS.map(([k, l]) => `<th scope="col" data-sort="${k}" class="${S.sort === k ? 'on' : ''}">${l}${S.sort === k ? (k === 'cpa' ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead>
      <tbody>${list.map((a) => {
        const [sl, sc] = statusLabel(a);
        return `<tr><td><a class="crow" href="#/ad/${esc(a.id)}">${thumbImg(a) || '<span class="ph"></span>'}<span class="mono" style="font-size:12px">${esc(a.name)}</span></a></td>
        <td class="st" style="color:${sc}">● ${sl}</td>
        ${COLS.map(([k, , f]) => `<td class="${k === 'roas' ? roasClass(a.m.roas) : ''}" ${k === 'spend' ? 'style="font-weight:600"' : ''}>${f(a.m)}</td>`).join('')}</tr>`;
      }).join('')}</tbody>
      <tfoot><tr><td>Total · ${list.length} creatives</td><td></td>${COLS.map(([, , f]) => `<td>${f(t)}</td>`).join('')}</tr></tfoot>
    </table></div>`;
  }).join('');
}
function wireTable() {
  document.querySelectorAll('[data-sort]').forEach((th) => th.onclick = () => {
    const k = th.dataset.sort;
    if (!SORTS[k]) SORTS[k] = th.textContent.replace(/[↑↓]/g, '').trim();
    S.sort = k; store.set('sort', k); render();
  });
}

function emptyState() {
  const hasData = (S.data?.ads || []).length > 0;
  if (hasData) return `<div class="empty">No creatives match these filters.</div>`;
  const a = acct();
  return `<div class="empty"><b>No delivery in this date range${a.last_synced_at ? '' : ' yet'}.</b><br>
    ${a.last_synced_at ? 'Try a wider date range.' : 'Press <b>Sync now</b> to pull the last 3 days from Meta. Older history imports automatically every 3 hours, a month at a time.'}</div>`;
}

// ---------- detail ----------
let detailCache = null;
async function loadDetail(id) {
  const [since, until] = rangeFor(S.preset);
  detailCache = { id, loading: true };
  render();
  try { detailCache = { id, ...(await api(`/api/creative/${encodeURIComponent(id)}?since=${since}&until=${until}`)) }; }
  catch (e) { detailCache = { id, error: e.message }; }
  render();
}
function detailView(id) {
  if (!detailCache || detailCache.id !== id) { loadDetail(id); return '<div class="empty">Loading creative…</div>'; }
  if (detailCache.loading) return '<div class="empty">Loading creative…</div>';
  if (detailCache.error) return `<div class="note err">${esc(detailCache.error)}</div>`;
  const { ad, totals, days, tags } = detailCache;
  const v = isVid(ad), m = metrics(totals || {}, v), [sl, sc] = statusLabel(ad), nt = nameTags(ad.name);
  const actNum = String(ad.account_id).replace('act_', '');
  const amLink = `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${actNum}&selected_ad_ids=${ad.id}`;
  const rg = rangeFor(S.preset);
  const imp = +totals?.impressions || 0;
  const ret = [['25%', totals?.p25], ['50%', totals?.p50], ['75%', totals?.p75], ['100%', totals?.p100]].map(([l, x]) => [l, div(+x || 0, imp)]);
  const maxSpend = Math.max(1, ...days.map((d) => +d.spend || 0));
  const mb = (l, val, cls = '') => `<div class="mbox"><div class="l">${l}</div><div class="v ${cls}">${val}</div></div>`;
  const chips = [];
  if (nt) chips.push(nt.angle ? `<span class="tag a">Angle: ${esc(nt.angle)}</span>` : '', nt.hook ? `<span class="tag">Hook: ${esc(nt.hook)}</span>` : '', nt.format ? `<span class="tag">Format: ${esc(nt.format)}</span>` : '', nt.version ? `<span class="tag">Version: ${esc(nt.version)}</span>` : '');
  for (const t of tags) chips.push(`<span class="tag m">${esc(t)} <button data-untag="${esc(t)}" aria-label="Remove tag ${esc(t)}" style="border:0;background:none;cursor:pointer;padding:0 0 0 4px">×</button></span>`);

  return `
  <div class="row">
    <a class="btn" href="#/${store.get('lastList', 'grid')}"><b>← All creatives</b></a>
    <span class="muted" style="font-size:13px">${esc(ad.account_name || ad.account_id)} · ${esc(PRESETS.find((p) => p[0] === S.preset)?.[1] || '')} (${esc(fmtRange(rg))})</span>
    <div class="row" style="margin-left:auto">
      ${ad.preview_link ? `<a class="btn" href="${esc(ad.preview_link)}" target="_blank" rel="noopener">Preview on Instagram / Facebook ↗</a>` : ''}
      <a class="btn dark" href="${esc(amLink)}" target="_blank" rel="noopener">Open in Ads Manager ↗</a>
    </div>
  </div>
  <div class="detail">
    <div class="player">
      <div class="frame" id="frame">
        ${thumbImg(ad, ad.image_url || ad.thumbnail_url)}
        <span class="badge">${formatBadge(ad)}</span>
        ${v ? `<button class="bigplay" id="playBtn" aria-label="Play video">${I.play(28)}</button>` : ''}
      </div>
      <div class="row" id="playerLinks">
        ${!v ? `<button class="btn sm" id="previewBtn">See ad preview</button>` : ''}
        ${!v && (ad.image_url || ad.thumbnail_url) ? `<a class="btn sm" href="${esc(ad.image_url || ad.thumbnail_url)}" target="_blank" rel="noopener">Open full image ↗</a>` : ''}
      </div>
      <div class="foot">${v ? 'Plays the video as Meta shows it in the ad. Switch placements below the player.' : 'Carousels and flexible ads show their first card here; the ad preview shows every card.'}</div>
    </div>
    <div class="info">
      <div class="panel">
        <div class="row"><h1 class="mono">${esc(ad.name)}</h1><span class="chip" style="color:${sc};font-weight:600">● ${sl}</span></div>
        <div class="muted" style="font-size:13px">${esc(ad.campaign_name || '')} › ${esc(ad.adset_name || '')} · Ad ID ${esc(ad.id)}${ad.created_time ? ' · Created ' + esc(fmtDate(ad.created_time.slice(0, 10))) : ''}</div>
        <div class="row" style="gap:8px;font-size:13px">
          <span class="muted">Post ID</span>
          ${ad.post_id ? `<b class="mono" style="font-size:13px">${esc(ad.post_id)}</b>
            <button class="btn sm" id="copyPost" style="height:32px">Copy</button>
            <a class="btn sm" style="height:32px" href="https://www.facebook.com/${esc(ad.post_id)}" target="_blank" rel="noopener">Facebook post ↗</a>
            ${can('launcher') ? `<a class="btn sm dark" style="height:32px" href="#/launch?post=${encodeURIComponent(ad.post_id)}&name=${encodeURIComponent(ad.name || '')}">Launch in Scaling</a>` : ''}` : '<span class="muted">Not loaded yet. Press Sync now.</span>'}
          ${ad.ig_permalink ? `<a class="btn sm" style="height:32px" href="${esc(ad.ig_permalink)}" target="_blank" rel="noopener">Instagram post ↗</a>` : ''}
        </div>
        <div class="tags" style="align-items:center">${chips.join('')}
          <form class="addtag" id="tagForm"><input id="tagIn" placeholder="+ Add tag" aria-label="Add tag" maxlength="60"></form></div>
      </div>
      <div class="mgrid">
        ${mb('Spend', money(m.spend))}${mb('Revenue', money(m.revenue))}${mb('ROAS', ratio(m.roas), roasClass(m.roas))}
        ${mb('Purchases', num(m.purchases))}${mb('CPA', money(m.cpa))}${mb('CPM', money(m.cpm, 2))}
        ${mb('CTR (link)', pct(m.ctr, 2))}${mb('CPC (link)', money(m.cpc, 2))}${mb('Hook rate', pct(m.hook))}
        ${mb('Hold rate', pct(m.hold))}${mb('ThruPlays', v ? num(m.thruplays) : '—')}${mb('3-sec plays', v ? num(m.video3s) : '—')}
      </div>
      <div class="row" style="align-items:stretch;gap:16px">
        ${v ? `<div class="panel" style="flex:1 1 280px"><h2>Video drop-off</h2><div class="muted" style="font-size:12px">Share of impressions that watched to each point of the video</div>
          <div class="bars">${ret.map(([l, r]) => `<div class="r"><span>${l}</span><div class="track"><div class="fill" style="width:${Math.min(100, (r || 0) * 100).toFixed(1)}%"></div></div><span>${pct(r)}</span></div>`).join('')}</div>
          <div class="muted" style="font-size:12px;line-height:1.5">Hook rate (3-sec plays) is ${pct(m.hook)}. On videos shorter than about 12 seconds, the 25% point comes before 3 seconds, so it can be higher than the hook rate.</div></div>` : ''}
        <div class="panel" style="flex:1 1 300px;min-width:0"><h2>Daily spend and ROAS</h2><div class="muted" style="font-size:12px">Bars = spend · labels = ROAS · hover for details</div>
          ${days.length ? `<div class="daily">${days.map((d) => { const dm = metrics(d); return `<div class="c" title="${esc(fmtDate(d.date))}: ${esc(money(dm.spend))} spend, ${esc(ratio(dm.roas))} ROAS"><span style="font-weight:600">${days.length <= 14 ? ratio(dm.roas).replace('—', '') : ''}</span><div class="b" style="height:${Math.max(2, (dm.spend / maxSpend) * 110)}px"></div><span class="muted">${days.length <= 31 ? d.date.slice(8) : ''}</span></div>`; }).join('')}</div>` : '<div class="muted">No delivery in this range.</div>'}
        </div>
      </div>
      <div class="panel"><h2>Ad copy</h2>
        <div class="muted" style="font-size:12px">Primary text</div>
        <div class="copy">${esc(ad.body || 'No primary text found on this ad.')}</div>
        <div class="tri"><div><div class="l">Headline</div><b>${esc(ad.title || '—')}</b></div>
          <div><div class="l">Call to action</div><b>${esc((ad.cta || '—').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()))}</b></div>
          <div><div class="l">Landing page</div><b>${ad.link_url ? `<a href="${esc(ad.link_url)}" target="_blank" rel="noopener">${esc(ad.link_url)}</a>` : '—'}</b></div></div>
      </div>
    </div>
  </div>`;
}
function wireDetail() {
  const pb = $('#playBtn');
  const showPreview = async (fmt) => {
    const box = $('#playerLinks');
    box.innerHTML = '<span class="muted" style="font-size:12px">Loading Meta preview…</span>';
    const r = await api(`/api/preview/${encodeURIComponent(detailCache.ad.id)}?format=${fmt}`);
    const tabs = [['MOBILE_FEED_STANDARD', 'Facebook feed'], ['INSTAGRAM_STANDARD', 'Instagram feed'], ['INSTAGRAM_REELS', 'Instagram Reels'], ['INSTAGRAM_STORY', 'Stories']]
      .map(([k, l]) => `<button class="btn sm" data-pv="${k}" style="${k === fmt ? 'background:var(--ink);color:#fff' : ''}">${l}</button>`).join('');
    if (r.src) {
      $('#frame').innerHTML = `<iframe src="${esc(r.src)}" title="Ad preview" style="width:100%;height:100%;border:0;background:#fff" scrolling="yes" allow="autoplay; encrypted-media"></iframe>`;
      box.innerHTML = tabs;
    } else {
      box.innerHTML = `${tabs}<span class="note err" style="font-size:12px">${esc(r.error || 'No preview for this placement')}. Try another placement or "Open in Ads Manager".</span>`;
    }
    document.querySelectorAll('[data-pv]').forEach((b) => b.onclick = () => showPreview(b.dataset.pv));
  };
  if (pb) pb.onclick = async () => {
    pb.disabled = true;
    try {
      const r = detailCache.ad.video_id ? await api(`/api/video/${encodeURIComponent(detailCache.ad.video_id)}`) : {};
      if (r.source) {
        $('#frame').innerHTML = `<video src="${esc(r.source)}" controls autoplay playsinline poster="${esc(detailCache.ad.image_url || '')}"></video>`;
        $('#playerLinks').innerHTML = `<a class="btn sm" href="${esc(r.source)}" target="_blank" rel="noopener">Download video ↗</a>`;
      } else {
        await showPreview('MOBILE_FEED_STANDARD');
      }
    } catch (e) { pb.disabled = false; $('#playerLinks').innerHTML = `<span class="note err">${esc(e.message)}</span>`; }
  };
  const pvb = $('#previewBtn');
  if (pvb) pvb.onclick = () => showPreview('MOBILE_FEED_STANDARD');
  const cp = $('#copyPost');
  if (cp) cp.onclick = async () => {
    try { await navigator.clipboard.writeText(detailCache.ad.post_id); cp.textContent = 'Copied'; }
    catch { cp.textContent = 'Select and copy'; }
    setTimeout(() => { cp.textContent = 'Copy'; }, 1500);
  };
  const tf = $('#tagForm');
  if (tf) tf.onsubmit = async (e) => {
    e.preventDefault();
    const tag = $('#tagIn').value.trim();
    if (!tag) return;
    await api(`/api/creative/${detailCache.ad.id}`, { method: 'POST', body: JSON.stringify({ tag }) });
    detailCache.tags = [...new Set([...detailCache.tags, tag])]; render();
  };
  document.querySelectorAll('[data-untag]').forEach((b) => b.onclick = async () => {
    const tag = b.dataset.untag;
    await api(`/api/creative/${detailCache.ad.id}`, { method: 'POST', body: JSON.stringify({ tag, remove: true }) });
    detailCache.tags = detailCache.tags.filter((t) => t !== tag); render();
  });
}

// ---------- accounts page ----------
function accountsView() {
  const admin = S.user?.admin;
  return `<div class="panel"><h2>Ad accounts</h2>
    <div class="muted" style="font-size:13px;line-height:1.5">Accounts must first be shared with ValuSync's business manager and assigned to the system user in Meta. Older history imports automatically every 3 hours, a month at a time.</div>
    <div class="tablebox"><table class="t" style="min-width:760px"><thead><tr><th scope="col">Account</th><th scope="col">Currency · time zone</th><th scope="col">Last sync</th><th scope="col">History from</th><th scope="col">Status</th>${admin ? '<th scope="col"></th>' : ''}</tr></thead>
    <tbody>${S.accounts.map((a) => `<tr><td><b>${esc(a.name || '(name loads on first sync)')}</b><div class="muted mono" style="font-size:11px">${esc(a.id)}</div></td>
      <td>${esc(a.currency || '—')} · ${esc(a.timezone || '—')}</td>
      <td>${a.last_synced_at ? esc(new Date(a.last_synced_at).toLocaleString()) : 'Never'}<div class="muted" style="font-size:11px;white-space:normal;max-width:260px;margin-left:auto">${esc(a.last_sync_status || '')}</div></td>
      <td>${a.first_date ? esc(fmtDate(a.first_date)) : '—'}${a.backfill_done ? ' (complete)' : a.backfilled_until ? ' (importing…)' : ''}</td>
      <td>${a.enabled ? '<b class="up">On</b>' : '<span class="muted">Off</span>'}</td>
      ${admin ? `<td style="display:flex;gap:6px;justify-content:flex-end">${a.enabled && !a.backfill_done ? `<button class="btn sm" data-backfill="${esc(a.id)}">Import history now</button>` : ''}<button class="btn sm" data-toggle="${esc(a.id)}" data-on="${a.enabled ? 1 : 0}">${a.enabled ? 'Turn off' : 'Turn on'}</button></td>` : ''}</tr>`).join('')}</tbody></table></div>
    ${admin ? `<form class="row" id="addAcct"><input class="btn" id="newAcct" placeholder="act_1234567890" aria-label="New ad account ID" style="width:260px"><button class="btn dark">Add account</button></form>` : '<div class="muted">Only admins can add accounts.</div>'}
  </div>`;
}
function wireAccounts() {
  const f = $('#addAcct');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/accounts', { method: 'POST', body: JSON.stringify({ id: $('#newAcct').value }) }); await loadAccounts(); render(); }
    catch (err) { alert(err.message); }
  };
  document.querySelectorAll('[data-backfill]').forEach((b) => b.onclick = async () => {
    b.disabled = true; b.textContent = 'Importing… (up to a minute)';
    try { const r = await api('/api/backfill', { method: 'POST', body: JSON.stringify({ account: b.dataset.backfill }) }); if (r.error) alert(r.error); }
    catch (err) { alert(err.message); }
    await loadAccounts(); render();
  });
  document.querySelectorAll('[data-toggle]').forEach((b) => b.onclick = async () => {
    await api('/api/accounts', { method: 'POST', body: JSON.stringify({ id: b.dataset.toggle, enabled: b.dataset.on !== '1' }) });
    await loadAccounts(); render();
  });
}

// ---------- main render ----------
const ctx = {
  get S() { return S; }, can,
  setAccount(id) { S.account = id; store.set('account', id); S.data = null; },
  reload: () => render(), loadAccounts: () => loadAccounts(), route, nameTags
};
const MODULES = { reports: Reports, launch: Launcher, history: Launcher, templates: Launcher, rules: Rules, actions: Rules };

function settingsView(main, r) {
  const tabs = [['accounts', 'Ad accounts'], ['team', 'Team & access']].filter(([k]) => can(k));
  const tab = tabs.find(([k]) => k === r.tab) ? r.tab : tabs[0][0];
  main.innerHTML = `<div class="topbar"><div class="tb-title"><h1>Settings</h1><div class="sub">${S.user?.admin ? 'Ad accounts and who can see what.' : 'Your access.'}</div></div></div>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<a role="tab" href="#/settings/${k}" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}">${esc(l)}</a>`).join('')}</div>
    <div id="setBody" class="setbody"></div>`;
  const body = $('#setBody');
  if (tab === 'team') Team.mount(body, ctx);
  else { body.innerHTML = accountsView(); wireAccounts(); }
}

function render() {
  renderNav();
  const r = route();
  const main = $('#main');
  const need = r.view === 'grid' || r.view === 'table' || r.view === 'ad' ? 'creatives' : PAGES[r.view];
  if (!can(need)) {
    const first = firstAllowed();
    if (first && first !== r.view) { location.hash = '#/' + first; return; }
    main.innerHTML = '<div class="empty">You don\'t have access to any section yet. Ask an admin.</div>';
    return;
  }
  if (r.view === 'settings') { settingsView(main, r); return; }
  if (!S.accounts.length) { main.innerHTML = `<div class="empty">No ad accounts yet. ${S.user?.admin ? 'Add one under <a href="#/settings/accounts">Settings → Ad accounts</a>.' : 'Ask an admin to give you access to one.'}</div>`; return; }
  if (MODULES[r.view]) { MODULES[r.view].mount(main, ctx, r); return; }
  if (!S.account) { main.innerHTML = '<div class="empty">All ad accounts are switched off. Turn one on under Ad accounts.</div>'; return; }
  let body;
  if (r.view === 'ad') body = detailView(r.id);
  else {
    store.set('lastList', r.view);
    if (!S.data && !S.loading) { load(); return; }
    body = !S.data ? '<div class="empty">Loading…</div>' : `${kpis()}${(S.data.ads || []).length ? chartView() : ''}${toolbar(r.view)}${r.view === 'table' ? tableView() : gridView()}
      <div class="foot">Hook rate = 3-sec video plays ÷ impressions. Hold rate = ThruPlays (15-sec, or the full video if shorter) ÷ impressions. Data from Meta, last synced ${acct().last_synced_at ? esc(new Date(acct().last_synced_at).toLocaleString()) : 'never'}.</div>`;
  }
  main.innerHTML = topBar() + body;
  wireTopBar();
  if (r.view === 'ad') wireDetail();
  else if (S.data) { wireToolbar(); if ($('.chart')) wireChart(); if (r.view === 'table') wireTable(); }
}

async function loadAccounts() {
  const r = await api('/api/accounts');
  S.accounts = r.accounts;
  const enabled = S.accounts.filter((a) => a.enabled);
  if (!enabled.find((a) => a.id === S.account)) S.account = enabled[0]?.id || null;
}

let loadSeq = 0;
async function load() {
  const r = route();
  if (!S.account || !can('creatives') || !['grid', 'table', 'ad'].includes(r.view)) return render();
  const seq = ++loadSeq;
  const [since, until] = rangeFor(S.preset);
  S.data = null; S.loading = true; detailCache = null; render();
  try {
    const d = await api(`/api/creatives?account=${encodeURIComponent(S.account)}&since=${since}&until=${until}`);
    if (seq !== loadSeq) return;
    S.data = d;
  } catch (e) { S.data = { ads: [], totals: {}, previous: {} }; S.syncMsg = { err: true, text: e.message }; }
  S.loading = false;
  render();
}

document.addEventListener('click', (e) => {
  if (S.dpOpen && !e.target.closest('.dp')) { S.dpOpen = false; render(); }
});
window.addEventListener('hashchange', () => { setDrawer(false); if (!route().view.startsWith('ad')) detailCache = null; render(); window.scrollTo(0, 0); });

(async function start() {
  try {
    S.user = (await api('/api/me')).user;
    await loadAccounts();
    await load();
  } catch (e) { if (e.message !== 'signed out') $('#main').innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
})();
