// Reports: weekly slide decks the team fills with commentary and presents.
// Numbers come from a snapshot taken when the report is made (or refreshed).
import { $, $$, esc, api, toast, fmtWhen, pageHead } from './ui.js';

let L = null;          // list page data
let R = null;          // open report
let idx = 0;           // current slide
let saveTimer = null;
let ctxRef = null, mainEl = null;

// ---------- numbers ----------
const cur = () => (R && R.snapshot.account.currency) || 'USD';
function money(v, compact = true) {
  if (v == null || !isFinite(v)) return '—';
  const abs = Math.abs(v);
  const o = { style: 'currency', currency: cur(), currencyDisplay: 'narrowSymbol' };
  if (compact && abs >= 10000) Object.assign(o, { notation: 'compact', maximumFractionDigits: 1 });
  else { const d = abs >= 100 ? 0 : 2; Object.assign(o, { maximumFractionDigits: d, minimumFractionDigits: d }); }
  try { return new Intl.NumberFormat(cur() === 'INR' ? 'en-IN' : 'en-US', o).format(v); } catch { return Number(v).toFixed(2); }
}
const num = (v) => (v == null || !isFinite(v) ? '—' : new Intl.NumberFormat(cur() === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 0 }).format(v));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(d) + '%');
const ratio = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(2) + 'x');
const div = (a, b) => (b ? a / b : null);
function M(t, video = true) {
  const s = +t.spend || 0, imp = +t.impressions || 0, p = +t.purchases || 0, r = +t.revenue || 0;
  return { spend: s, revenue: r, purchases: p, impressions: imp, roas: div(r, s), cpa: div(s, p), ctr: div(+t.link_clicks || 0, imp),
    hook: video ? div(+t.video_3s || 0, imp) : null, hold: video ? div(+t.thruplays || 0, imp) : null };
}
function delta(a, b, kind = '%', goodUp = true) {
  if (a == null || b == null || !isFinite(a) || !isFinite(b) || b === 0) return { txt: 'no comparison', tone: 'flat' };
  const d = kind === 'pts' ? (a - b) * 100 : ((a - b) / Math.abs(b)) * 100;
  const tone = goodUp === null || Math.abs(d) < 0.05 ? 'flat' : (d > 0) === goodUp ? 'up' : 'down';
  return { txt: `${d > 0 ? '↑' : d < 0 ? '↓' : ''} ${Math.abs(d).toFixed(kind === 'pts' ? 2 : 1)}${kind === 'pts' ? ' pts' : '%'} vs previous`, tone };
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtD(ymd, year = true) { const [y, m, d] = ymd.split('-'); return `${Number(d)} ${MON[Number(m) - 1]}${year ? ' ' + y : ''}`; }
function fmtRange(a, b) { return a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))} – ${fmtD(b)}` : `${fmtD(a, a.slice(0, 4) !== b.slice(0, 4))} – ${fmtD(b)}`; }

const pageId = (a) => { const p = String((a && a.post_id) || '').split('_')[0]; return /^\d{5,}$/.test(p) ? p : R.snapshot.default_page; };
const pagePic = (a) => (pageId(a) ? `https://graph.facebook.com/${pageId(a)}/picture?type=large` : null);
function thumb(a) {
  const pp = pagePic(a);
  if (a.thumb) return `<img src="${esc(a.thumb)}" alt="" referrerpolicy="no-referrer" onerror="${pp ? `this.onerror=null;this.className='pp';this.src='${esc(pp)}'` : "this.style.visibility='hidden'"}">`;
  return pp ? `<img class="pp" src="${esc(pp)}" alt="" referrerpolicy="no-referrer">` : '';
}

// ---------- what goes on each slide ----------
const SLIDES = [
  { id: 'cover', title: 'Cover', hint: 'Optional: a short subtitle for the cover, e.g. "Scaling week: 2 new winners".' },
  { id: 'glance', title: 'The week in one look', hint: 'One-line verdict: was this a good week, and why? e.g. "ROAS held at 2.3x while spend grew 40%: the Love angle carried it."' },
  { id: 'trend', title: 'Last 4 weeks', hint: 'What changed in the trend, and what caused it?' },
  { id: 'top', title: 'Top 5 creatives', hint: 'What do the winners have in common? Hook, format, offer, creator…' },
  { id: 'off', title: 'What we switched off, and why', hint: 'Anything to add on the ads that were turned off or kept running against the rules.' },
  { id: 'angles', title: "What's working by angle", hint: 'Which angles to double down on, and which to drop.' },
  { id: 'launched', title: 'Launched this week', hint: 'What was tested and what you expect from it.' },
  { id: 'plan', title: "Next week's plan", hint: 'One point per line: what you will launch, scale, cut or test next week.' }
];

function foot(n) {
  const s = R.snapshot;
  return `<div class="s-foot"><img src="/logo-black.png" alt="ValuSync Media"><span>${esc(s.account.name || s.account.id)} · ${esc(fmtRange(R.since, R.until))}</span><span>${n} / ${SLIDES.length}</span></div>`;
}
function noteBox(id, cls = '') {
  const t = (R.notes[id] || '').trim();
  if (!t) return `<div class="s-note empty ${cls}" data-forexport="hide">Team notes go here (type them below the slide).</div>`;
  return `<div class="s-note ${cls}"><b>Team notes</b>${esc(t).replace(/\n/g, '<br>')}</div>`;
}
const head = (title, sub) => `<div class="s-head"><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div>`;

function sCover() {
  const s = R.snapshot;
  const sub = (R.notes.cover || '').trim();
  return `<div class="slide s-cover">
    <img class="s-logo" src="/logo-white-stacked.png" alt="ValuSync Media">
    <div class="s-cover-t"><div class="kicker">Weekly performance report</div>
      <h1>${esc(s.account.name || s.account.id)}</h1>
      <div class="period">${esc(fmtRange(R.since, R.until))}</div>
      ${sub ? `<div class="subt">${esc(sub)}</div>` : ''}</div>
    <div class="s-cover-f">Prepared by ${esc(R.created_by_name || R.created_by || 'the ValuSync team')} · ${esc(fmtD(String(R.created_at || '').slice(0, 10) || R.until))} · Meta Ads, ${esc(s.account.currency || '')}</div>
  </div>`;
}

function sGlance() {
  const s = R.snapshot, c = M(s.totals), p = M(s.previous);
  const K = [
    ['Spend', money(c.spend), delta(c.spend, p.spend, '%', null)],
    ['Revenue', money(c.revenue), delta(c.revenue, p.revenue)],
    ['ROAS', ratio(c.roas), delta(c.roas, p.roas)],
    ['Purchases', num(c.purchases), delta(c.purchases, p.purchases)],
    ['CPA', money(c.cpa), delta(c.cpa, p.cpa, '%', false)],
    ['Link CTR', pct(c.ctr, 2), delta(c.ctr, p.ctr, 'pts')]
  ];
  const t = s.targets || {};
  const vs = [t.target_roas ? `Target ROAS ${t.target_roas}x` : null, t.target_cpa ? `target CPA ${money(t.target_cpa)}` : null].filter(Boolean).join(' · ');
  return `<div class="slide">${head('The week in one look', `${esc(fmtRange(R.since, R.until))} compared with ${esc(fmtRange(s.range.prevSince, s.range.prevUntil))}${vs ? ' · ' + esc(vs) : ''}`)}
    <div class="s-kpis">${K.map(([l, v, d]) => `<div class="s-kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="d ${d.tone}">${esc(d.txt)}</div></div>`).join('')}</div>
    ${noteBox('glance', 'verdict')}${foot(2)}</div>`;
}

function trendSvg() {
  const s = R.snapshot;
  const days = [];
  for (let d = s.range.trendSince; d <= R.until; d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)) days.push(d);
  const by = Object.fromEntries(s.daily.map((r) => [r.date, r]));
  const rows = days.map((d) => { const r = by[d] || {}; const sp = +r.spend || 0; return { d, spend: sp, roas: sp ? (+r.revenue || 0) / sp : null }; });
  const W = 1180, H = 380, L = 70, Rr = 60, T = 20, B = 40, cw = (W - L - Rr) / rows.length;
  const maxS = Math.max(1, ...rows.map((r) => r.spend)), maxR = Math.max(1, ...rows.map((r) => r.roas || 0)) * 1.1;
  const y = (v, max) => T + (H - T - B) * (1 - v / max);
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => `<line x1="${L}" x2="${W - Rr}" y1="${y(maxS * f, maxS)}" y2="${y(maxS * f, maxS)}" stroke="#ECEEF2"/><text x="${L - 10}" y="${y(maxS * f, maxS) + 4}" text-anchor="end" font-size="13" fill="#7A808C">${esc(money(maxS * f))}</text><text x="${W - Rr + 10}" y="${y(maxR * f, maxR) + 4}" font-size="13" fill="#B4549F">${(maxR * f).toFixed(1)}x</text>`).join('');
  const bars = rows.map((r, i) => `<rect x="${L + i * cw + cw * 0.18}" y="${y(r.spend, maxS)}" width="${cw * 0.64}" height="${Math.max(0, H - B - y(r.spend, maxS))}" rx="3" fill="${r.d >= R.since ? '#6A4CF0' : '#CFC7FB'}"><title>${esc(fmtD(r.d))}: ${esc(money(r.spend))}</title></rect>`).join('');
  const pts = rows.map((r, i) => (r.roas == null ? null : `${L + i * cw + cw / 2},${y(r.roas, maxR)}`)).filter(Boolean);
  const labels = rows.map((r, i) => (i % 7 === 0 || i === rows.length - 1 ? `<text x="${L + i * cw + cw / 2}" y="${H - 14}" text-anchor="middle" font-size="13" fill="#7A808C">${esc(fmtD(r.d, false))}</text>` : '')).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Daily spend and ROAS">${grid}${bars}
    <polyline points="${pts.join(' ')}" fill="none" stroke="#D46BC5" stroke-width="3" stroke-linejoin="round"/>
    ${pts.map((p) => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="3.5" fill="#D46BC5"/>`).join('')}${labels}</svg>`;
}
function sTrend() {
  return `<div class="slide">${head('Last 4 weeks', `Daily spend (bars, this week in dark) and ROAS (line) · ${esc(fmtRange(R.snapshot.range.trendSince, R.until))}`)}
    <div class="s-legend"><span><i style="background:#6A4CF0"></i>Spend this week</span><span><i style="background:#CFC7FB"></i>Spend, earlier weeks</span><span><i style="background:#D46BC5;height:3px"></i>ROAS</span></div>
    <div class="s-chart">${trendSvg()}</div>${noteBox('trend', 'side')}${foot(3)}</div>`;
}

const topAds = () => R.snapshot.ads.slice().sort((a, b) => b.spend - a.spend).slice(0, 5);
function sTop() {
  const ads = topAds();
  return `<div class="slide">${head('Top 5 creatives', 'By spend this week')}
    <div class="s-top">${ads.map((a, i) => {
      const m = M(a, a.video);
      return `<div class="s-card"><div class="s-th">${thumb(a)}<span>#${i + 1}</span></div>
        <div class="s-cn">${esc(a.name)}</div>
        <div class="s-cm"><div><span>Spend</span><b>${money(m.spend)}</b></div><div><span>ROAS</span><b>${ratio(m.roas)}</b></div><div><span>CPA</span><b>${money(m.cpa)}</b></div>
        ${a.video ? `<div><span>Hook</span><b>${pct(m.hook)}</b></div><div><span>Hold</span><b>${pct(m.hold)}</b></div>` : `<div><span>CTR</span><b>${pct(m.ctr, 2)}</b></div><div><span>Revenue</span><b>${money(m.revenue)}</b></div>`}<div><span>Purch.</span><b>${num(m.purchases)}</b></div></div></div>`;
    }).join('') || '<div class="s-empty">No delivery this week.</div>'}</div>
    ${noteBox('top')}${foot(4)}</div>`;
}

function sOff() {
  const s = R.snapshot;
  const done = s.flags.filter((f) => f.status === 'done'), ign = s.flags.filter((f) => f.status === 'ignored');
  const open = Object.values(s.open_flags || {}).reduce((a, b) => a + b, 0);
  const rows = s.flags.slice(0, 7);
  return `<div class="slide">${head('What we switched off, and why', `${done.length} actioned · ${ign.length} kept running with a reason · ${open} flag${open === 1 ? '' : 's'} still open`)}
    ${rows.length ? `<table class="s-table"><thead><tr><th>Ad or campaign</th><th>Rule said</th><th>The numbers</th><th>What we did</th></tr></thead><tbody>
      ${rows.map((f) => `<tr><td class="mono">${esc(f.object_name || f.object_id)}</td><td>${esc(f.label)}</td><td>${esc(f.reason || '')}</td>
        <td>${f.status === 'done' ? '<b class="ok">Done</b>' : `<b class="warn">Kept running</b><br><span>${esc(f.note || '')}</span>`}</td></tr>`).join('')}
    </tbody></table>${s.flags.length > rows.length ? `<div class="s-more">+ ${s.flags.length - rows.length} more in the Action list</div>` : ''}`
    : '<div class="s-empty">No rule flags were actioned this week.</div>'}
    ${noteBox('off')}${foot(5)}</div>`;
}

function angleRows() {
  const nt = ctxRef.nameTags;
  const g = new Map();
  for (const a of R.snapshot.ads) {
    const k = (nt(a.name) || {}).angle || 'Not named by convention';
    const t = g.get(k) || { name: k, spend: 0, revenue: 0, purchases: 0, ads: 0 };
    t.spend += +a.spend || 0; t.revenue += +a.revenue || 0; t.purchases += +a.purchases || 0; t.ads++;
    g.set(k, t);
  }
  return [...g.values()].sort((a, b) => b.spend - a.spend).slice(0, 6);
}
function sAngles() {
  const rows = angleRows();
  const max = Math.max(1, ...rows.map((r) => r.spend));
  return `<div class="slide">${head("What's working by angle", 'Angles read from the ad names (ANGLE_HOOK_FORMAT_vN)')}
    ${rows.length ? `<div class="s-angles">${rows.map((r) => `<div class="s-ang"><div class="n">${esc(r.name)}<span>${r.ads} ad${r.ads > 1 ? 's' : ''}</span></div>
      <div class="bar"><i style="width:${((r.spend / max) * 100).toFixed(1)}%"></i><b>${money(r.spend)}</b></div>
      <div class="m"><span>ROAS</span><b>${ratio(div(r.revenue, r.spend))}</b></div><div class="m"><span>Purchases</span><b>${num(r.purchases)}</b></div><div class="m"><span>CPA</span><b>${money(div(r.spend, r.purchases))}</b></div></div>`).join('')}</div>`
    : '<div class="s-empty">No delivery this week.</div>'}
    ${noteBox('angles')}${foot(6)}</div>`;
}

function sLaunched() {
  const ls = R.snapshot.launches;
  const items = ls.flatMap((l) => l.items.filter((x) => x.ok).map((x) => ({ ...x, campaign: l.campaign })));
  const shown = items.slice(0, 8);
  return `<div class="slide">${head('Launched this week', items.length ? `${items.length} new ad${items.length > 1 ? 's' : ''} from ${ls.length} bulk launch${ls.length > 1 ? 'es' : ''}` : 'From the bulk launcher')}
    ${shown.length ? `<table class="s-table"><thead><tr><th>Ad</th><th>Campaign</th><th>Spend so far</th><th>ROAS so far</th><th>Purchases</th></tr></thead><tbody>
      ${shown.map((x) => `<tr><td class="mono">${esc(x.name)}</td><td>${esc(x.campaign || '—')}</td><td>${money(x.spend)}</td><td>${ratio(div(x.revenue, x.spend))}</td><td>${num(x.purchases)}</td></tr>`).join('')}
    </tbody></table>${items.length > shown.length ? `<div class="s-more">+ ${items.length - shown.length} more</div>` : ''}`
    : '<div class="s-empty">No ads were launched from the bulk launcher this week.</div>'}
    ${noteBox('launched')}${foot(7)}</div>`;
}

function sPlan() {
  const lines = (R.notes.plan || '').split('\n').map((x) => x.replace(/^[-•*\d.)\s]+/, '').trim()).filter(Boolean);
  return `<div class="slide">${head("Next week's plan", 'What we will launch, scale, cut and test')}
    ${lines.length ? `<ol class="s-plan">${lines.slice(0, 8).map((l) => `<li>${esc(l)}</li>`).join('')}</ol>` : '<div class="s-note empty big" data-forexport="hide">Type next week\'s plan below the slide, one point per line.</div>'}
    ${foot(8)}</div>`;
}
const RENDER = { cover: sCover, glance: sGlance, trend: sTrend, top: sTop, off: sOff, angles: sAngles, launched: sLaunched, plan: sPlan };
const slideHtml = (i) => RENDER[SLIDES[i].id]();

// ---------- scaling slides to fit ----------
let ro = null;
function fit(root = document) {
  $$('.sframe', root).forEach((f) => f.style.setProperty('--s', f.clientWidth / 1280));
}
function watch() {
  if (ro) ro.disconnect();
  ro = new ResizeObserver(() => fit());
  $$('.sframe').forEach((f) => ro.observe(f));
  fit();
}

// ---------- list page ----------
function listView(ctx) {
  const s = L.suggested;
  return `${pageHead('Reports', 'Weekly slide decks: the numbers fill in by themselves, the team adds what they mean. Present here, or export to PowerPoint, Google Slides or PDF.', { accounts: ctx.S.accounts, account: ctx.S.account })}
  <div class="panel"><h2>New report</h2>
    <form class="row" id="newRep" style="align-items:flex-end">
      <label class="f">From<input class="in" type="date" id="rSince" value="${esc(s.since)}" required></label>
      <label class="f">To<input class="in" type="date" id="rUntil" value="${esc(s.until)}" required></label>
      <label class="f" style="flex:1 1 260px">Title<input class="in" id="rTitle" placeholder="Weekly report · ${esc((ctx.S.accounts.find((a) => a.id === ctx.S.account) || {}).name || '')}"></label>
      <button class="btn dark">Create report</button>
    </form>
    <div class="muted" style="font-size:12px">Dates default to last week, Monday to Sunday, in the ad account's time zone.</div>
  </div>
  ${L.reports.length ? `<div class="tablebox"><table class="t reps" style="min-width:760px"><thead><tr><th scope="col">Report</th><th scope="col">Week</th><th scope="col">Spend</th><th scope="col">ROAS</th><th scope="col">Status</th><th scope="col">Last edit</th></tr></thead><tbody>
    ${L.reports.map((r) => `<tr><td><a href="#/reports/${r.id}"><b>${esc(r.title)}</b></a></td><td>${esc(fmtRange(r.since, r.until))}</td>
      <td>${r.spend != null ? esc(new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(r.spend)) : '—'}</td><td>${r.spend ? (r.revenue / r.spend).toFixed(2) + 'x' : '—'}</td>
      <td>${r.status === 'ready' ? '<span class="pill good">Ready</span>' : '<span class="pill warn">Draft</span>'}</td><td>${esc(fmtWhen(r.updated_at))}<div class="muted" style="font-size:11px">${esc(r.updated_by || '')}</div></td></tr>`).join('')}
  </tbody></table></div>` : '<div class="empty">No reports yet for this account. Create the first one above.</div>'}`;
}

function wireList(ctx) {
  const s = $('#phAcct', mainEl);
  if (s) s.onchange = () => { ctx.setAccount(s.value); ctx.reload(); };
  $('#newRep', mainEl).onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter || $('#newRep button', mainEl);
    b.disabled = true; b.textContent = 'Pulling the numbers…';
    try {
      const r = await api('/api/reports', { method: 'POST', body: JSON.stringify({ account: ctx.S.account, since: $('#rSince', mainEl).value, until: $('#rUntil', mainEl).value, title: $('#rTitle', mainEl).value }) });
      location.hash = `#/reports/${r.id}`;
    } catch (err) { toast(err.message, true); b.disabled = false; b.textContent = 'Create report'; }
  };
}

// ---------- editor ----------
function editorView() {
  const sl = SLIDES[idx];
  return `<div class="topbar rep-top">
      <div class="tb-title" style="flex:1 1 320px"><a href="#/reports" class="back">← All reports</a>
        <input class="rep-title" id="repTitle" value="${esc(R.title)}" aria-label="Report title">
        <div class="sub">${esc(R.snapshot.account.name || '')} · ${esc(fmtRange(R.since, R.until))} · numbers as of ${esc(fmtWhen(R.snapshot.built_at))} · <span id="saveState">${R.status === 'ready' ? 'Ready' : 'Draft'}</span></div></div>
      <div class="tb-right rep-actions">
        <button class="btn sm" id="refresh" title="Pull the latest numbers for these dates">Refresh numbers</button>
        <div class="dropdown"><button class="btn sm" id="expBtn" aria-haspopup="menu" aria-expanded="false">Export &amp; more ▾</button>
          <div class="menu" id="expMenu" role="menu" hidden>
            <button role="menuitem" data-exp="pptx">PowerPoint (.pptx)<span>Opens in Google Slides and Keynote too</span></button>
            <button role="menuitem" data-exp="pdf">PDF<span>Choose "Save as PDF" in the print window</span></button>
            <button role="menuitem" data-exp="delete" style="color:var(--bad)">Delete report<span>Removes it for everyone</span></button>
          </div></div>
        <button class="btn sm" id="ready">${R.status === 'ready' ? 'Back to draft' : 'Mark ready'}</button>
        <button class="btn sm dark" id="present">▶ Present</button>
      </div></div>
    <div class="rep-body">
      <nav class="rail" aria-label="Slides">${SLIDES.map((s, i) => `<button class="rthumb ${i === idx ? 'on' : ''}" data-go="${i}" aria-label="Slide ${i + 1}: ${esc(s.title)}"><span class="rn">${i + 1}</span><div class="sframe sm">${slideHtml(i)}</div></button>`).join('')}</nav>
      <div class="stage">
        <div class="sframe main" id="mainSlide">${slideHtml(idx)}</div>
        <div class="stage-nav"><button class="btn sm" id="prev" ${idx === 0 ? 'disabled' : ''}>← Previous</button><span>${idx + 1} / ${SLIDES.length} · ${esc(sl.title)}</span><button class="btn sm" id="next" ${idx === SLIDES.length - 1 ? 'disabled' : ''}>Next →</button></div>
        <label class="f notes">${sl.id === 'plan' ? "Next week's plan (one point per line)" : sl.id === 'cover' ? 'Cover subtitle' : 'Team notes for this slide'}
          <textarea class="in" id="note" rows="${sl.id === 'plan' ? 7 : 4}" placeholder="${esc(sl.hint)}">${esc(R.notes[sl.id] || '')}</textarea></label>
        <div class="muted" style="font-size:12px">Saved automatically. Notes appear on the slide, in present mode and in the exports (and as speaker notes in PowerPoint).</div>
      </div>
    </div>`;
}

function drawEditor() {
  mainEl.innerHTML = editorView();
  wireEditor();
  watch();
}
function go(i) {
  idx = Math.max(0, Math.min(SLIDES.length - 1, i));
  drawEditor();
}

async function saveNotes() {
  const st = $('#saveState');
  if (st) st.textContent = 'Saving…';
  try {
    await api(`/api/reports/${R.id}`, { method: 'POST', body: JSON.stringify({ notes: R.notes }) });
    if ($('#saveState')) $('#saveState').textContent = `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (e) { if ($('#saveState')) $('#saveState').textContent = 'Not saved: ' + e.message; }
}

function wireEditor() {
  $$('[data-go]').forEach((b) => b.onclick = () => go(Number(b.dataset.go)));
  $('#prev').onclick = () => go(idx - 1);
  $('#next').onclick = () => go(idx + 1);
  const note = $('#note');
  note.oninput = () => {
    R.notes[SLIDES[idx].id] = note.value;
    // live preview on the slide and its thumbnail
    $('#mainSlide').innerHTML = slideHtml(idx);
    const th = $$('.rthumb .sframe')[idx];
    if (th) th.innerHTML = slideHtml(idx);
    clearTimeout(saveTimer);
    $('#saveState').textContent = 'Editing…';
    saveTimer = setTimeout(saveNotes, 700);
  };
  $('#repTitle').onchange = async (e) => {
    try { await api(`/api/reports/${R.id}`, { method: 'POST', body: JSON.stringify({ title: e.target.value }) }); R.title = e.target.value; toast('Renamed'); } catch (err) { toast(err.message, true); }
  };
  $('#refresh').onclick = async (e) => {
    if (!confirm('Replace the numbers in this report with the latest from the dashboard? Your notes stay.')) return;
    e.target.disabled = true; e.target.textContent = 'Refreshing…';
    try { const r = await api(`/api/reports/${R.id}`, { method: 'POST', body: JSON.stringify({ refresh: true }) }); R = { ...R, ...r.report }; toast('Numbers refreshed'); drawEditor(); }
    catch (err) { toast(err.message, true); e.target.disabled = false; e.target.textContent = 'Refresh numbers'; }
  };
  $('#ready').onclick = async () => {
    const status = R.status === 'ready' ? 'draft' : 'ready';
    try { await api(`/api/reports/${R.id}`, { method: 'POST', body: JSON.stringify({ status }) }); R.status = status; toast(status === 'ready' ? 'Marked ready to present' : 'Back to draft'); drawEditor(); } catch (err) { toast(err.message, true); }
  };
  $('#present').onclick = present;
  const eb = $('#expBtn'), em = $('#expMenu');
  eb.onclick = (e) => { e.stopPropagation(); em.hidden = !em.hidden; eb.setAttribute('aria-expanded', String(!em.hidden)); };
  document.addEventListener('click', () => { if (em && !em.hidden) { em.hidden = true; eb.setAttribute('aria-expanded', 'false'); } }, { once: true });
  $$('[data-exp]').forEach((b) => b.onclick = async () => {
    em.hidden = true;
    if (b.dataset.exp === 'pdf') return exportPdf();
    if (b.dataset.exp === 'pptx') return exportPptx();
    if (!confirm(`Delete "${R.title}"? This can't be undone.`)) return;
    try { await api(`/api/reports/${R.id}`, { method: 'POST', body: JSON.stringify({ delete: true }) }); R = null; toast('Report deleted'); location.hash = '#/reports'; }
    catch (err) { toast(err.message, true); }
  });
}

// ---------- present mode ----------
function present() {
  let i = idx;
  const ov = document.createElement('div');
  ov.className = 'present';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-label', 'Presenting report');
  ov.innerHTML = `<div class="sframe pres" id="presSlide"></div><div class="pres-bar"><button id="pPrev" aria-label="Previous slide">←</button><span id="pNum"></span><button id="pNext" aria-label="Next slide">→</button><button id="pExit">Exit</button></div>`;
  document.body.appendChild(ov);
  const fr = $('#presSlide', ov);
  const sizeIt = () => {
    const s = Math.min(window.innerWidth / 1280, (window.innerHeight - 56) / 720);
    fr.style.width = 1280 * s + 'px'; fr.style.height = 720 * s + 'px'; fr.style.setProperty('--s', s);
  };
  const show = () => { fr.innerHTML = slideHtml(i); $('#pNum', ov).textContent = `${i + 1} / ${SLIDES.length}`; sizeIt(); };
  const close = () => { document.removeEventListener('keydown', key); window.removeEventListener('resize', sizeIt); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); ov.remove(); go(i); };
  const key = (e) => {
    if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); if (i < SLIDES.length - 1) { i++; show(); } }
    else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); if (i > 0) { i--; show(); } }
    else if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', key);
  window.addEventListener('resize', sizeIt);
  $('#pPrev', ov).onclick = () => { if (i > 0) { i--; show(); } };
  $('#pNext', ov).onclick = () => { if (i < SLIDES.length - 1) { i++; show(); } };
  $('#pExit', ov).onclick = close;
  let sx = null;
  ov.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  ov.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) { if (dx < 0 && i < SLIDES.length - 1) i++; else if (dx > 0 && i > 0) i--; show(); } sx = null; });
  if (ov.requestFullscreen) ov.requestFullscreen().catch(() => {});
  show();
}

// ---------- PDF (via the browser's print window) ----------
async function exportPdf() {
  const box = document.createElement('div');
  box.id = 'printDeck';
  box.innerHTML = SLIDES.map((s, i) => `<div class="pslide">${slideHtml(i)}</div>`).join('');
  $$('[data-forexport="hide"]', box).forEach((n) => n.remove());
  document.body.appendChild(box);
  document.body.classList.add('printing');
  await Promise.race([Promise.all($$('img', box).map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; })))), new Promise((r) => setTimeout(r, 5000))]);
  const done = () => { document.body.classList.remove('printing'); box.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(() => { if (document.body.classList.contains('printing') && !matchMedia('print').matches) done(); }, 60000);
}

// ---------- PowerPoint (also opens in Google Slides) ----------
function loadPptx() {
  if (window.PptxGenJS) return Promise.resolve();
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/vendor/pptxgen.bundle.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the PowerPoint exporter')); document.head.appendChild(s); });
}
async function dataUrl(url, viaProxy = true) {
  try {
    const res = await fetch(viaProxy ? `/api/img?u=${encodeURIComponent(url)}` : url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(null); fr.readAsDataURL(blob); });
  } catch { return null; }
}

async function exportPptx() {
  toast('Building the PowerPoint…');
  try { await loadPptx(); } catch (e) { toast(e.message, true); return; }
  const s = R.snapshot;
  const P = 1 / 96; // pixels to inches (slides are 1280 x 720 px = 13.33 x 7.5 in)
  const px = (v) => +(v * P).toFixed(3);
  const pptx = new window.PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = R.title;
  pptx.company = 'ValuSync Media';
  const INK = '0F1115', MUTED = '5F6673', LINE = 'E3E5EA', PURPLE = '6A4CF0', PINK = 'D46BC5', GOOD = '0E7A3E', BAD = 'B4381F';
  const font = 'Arial';
  const [logoBlack, logoWhite] = await Promise.all([dataUrl('/logo-black.png', false), dataUrl('/logo-white-stacked.png', false)]);
  const note = (id) => (R.notes[id] || '').trim();
  const txt = (sl, t, x, y, w, h, o = {}) => sl.addText(t, { x: px(x), y: px(y), w: px(w), h: px(h), fontFace: font, fontSize: 14, color: INK, valign: 'top', margin: 0, ...o });
  const header = (sl, title, sub) => { txt(sl, title, 64, 44, 1150, 48, { fontSize: 30, bold: true }); if (sub) txt(sl, sub, 64, 96, 1150, 28, { fontSize: 14, color: MUTED }); };
  const footer = (sl, n) => {
    if (logoBlack) sl.addImage({ data: logoBlack, x: px(64), y: px(672), w: px(78), h: px(26) });
    txt(sl, `${s.account.name || s.account.id} · ${fmtRange(R.since, R.until)}`, 340, 676, 600, 20, { fontSize: 11, color: MUTED, align: 'center' });
    txt(sl, `${n} / ${SLIDES.length}`, 1060, 676, 156, 20, { fontSize: 11, color: MUTED, align: 'right' });
  };
  const notesBox = (sl, id, x, y, w, h) => {
    const t = note(id);
    if (!t) return;
    sl.addShape(pptx.ShapeType.roundRect, { x: px(x), y: px(y), w: px(w), h: px(h), fill: { color: 'F4F2FF' }, line: { color: 'DCD5FD' }, rectRadius: 0.08 });
    sl.addText([{ text: 'Team notes\n', options: { bold: true, color: PURPLE, fontSize: 12 } }, { text: t, options: { fontSize: 14, color: INK } }],
      { x: px(x + 16), y: px(y + 12), w: px(w - 32), h: px(h - 24), fontFace: font, valign: 'top', margin: 0, fit: 'shrink' });
  };
  const speaker = (sl, id) => { if (note(id)) sl.addNotes(note(id)); };

  // 1. Cover
  let sl = pptx.addSlide();
  sl.background = { color: INK };
  if (logoWhite) sl.addImage({ data: logoWhite, x: px(64), y: px(56), w: px(150), h: px(124) });
  txt(sl, 'WEEKLY PERFORMANCE REPORT', 64, 300, 1100, 24, { fontSize: 14, color: '9DB2FF', bold: true, charSpacing: 2 });
  txt(sl, s.account.name || s.account.id, 64, 332, 1100, 80, { fontSize: 48, bold: true, color: 'FFFFFF' });
  txt(sl, fmtRange(R.since, R.until), 64, 420, 1100, 36, { fontSize: 24, color: 'C5CAD4' });
  if (note('cover')) txt(sl, note('cover'), 64, 468, 1100, 34, { fontSize: 18, color: 'FFFFFF' });
  txt(sl, `Prepared by ${R.created_by_name || R.created_by || 'the ValuSync team'} · Meta Ads · ${s.account.currency || ''}`, 64, 640, 1100, 24, { fontSize: 12, color: '8D93A0' });

  // 2. The week in one look
  sl = pptx.addSlide();
  const c = M(s.totals), p = M(s.previous);
  header(sl, 'The week in one look', `${fmtRange(R.since, R.until)} compared with ${fmtRange(s.range.prevSince, s.range.prevUntil)}`);
  const K = [['Spend', money(c.spend), delta(c.spend, p.spend, '%', null)], ['Revenue', money(c.revenue), delta(c.revenue, p.revenue)], ['ROAS', ratio(c.roas), delta(c.roas, p.roas)],
    ['Purchases', num(c.purchases), delta(c.purchases, p.purchases)], ['CPA', money(c.cpa), delta(c.cpa, p.cpa, '%', false)], ['Link CTR', pct(c.ctr, 2), delta(c.ctr, p.ctr, 'pts')]];
  K.forEach(([l, v, d], i) => {
    const x = 64 + (i % 3) * 388, y = 150 + Math.floor(i / 3) * 170;
    sl.addShape(pptx.ShapeType.roundRect, { x: px(x), y: px(y), w: px(364), h: px(150), fill: { color: 'FFFFFF' }, line: { color: LINE }, rectRadius: 0.1 });
    txt(sl, l, x + 22, y + 20, 320, 22, { fontSize: 14, color: MUTED });
    txt(sl, v, x + 22, y + 48, 320, 56, { fontSize: 38, bold: true });
    txt(sl, d.txt, x + 22, y + 110, 320, 22, { fontSize: 13, bold: true, color: d.tone === 'up' ? GOOD : d.tone === 'down' ? BAD : MUTED });
  });
  notesBox(sl, 'glance', 64, 500, 1152, 150); speaker(sl, 'glance'); footer(sl, 2);

  // 3. Trend (native chart, editable)
  sl = pptx.addSlide();
  header(sl, 'Last 4 weeks', `Daily spend (bars) and ROAS (line) · ${fmtRange(s.range.trendSince, R.until)}`);
  const days = [];
  for (let d = s.range.trendSince; d <= R.until; d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)) days.push(d);
  const by = Object.fromEntries(s.daily.map((r) => [r.date, r]));
  const labels = days.map((d) => fmtD(d, false));
  const spendS = days.map((d) => +((by[d] || {}).spend || 0));
  const roasS = days.map((d) => { const r = by[d] || {}; return +r.spend ? +(((+r.revenue || 0) / +r.spend).toFixed(2)) : 0; });
  const hasNote = !!note('trend');
  const cw = hasNote ? 820 : 1152;
  try {
    sl.addChart([
      { type: pptx.ChartType.bar, data: [{ name: 'Spend', labels, values: spendS }], options: { chartColors: [PURPLE], barGapWidthPct: 40 } },
      { type: pptx.ChartType.line, data: [{ name: 'ROAS', labels, values: roasS }], options: { chartColors: [PINK], lineSize: 2, secondaryValAxis: true, secondaryCatAxis: true } }
    ], { x: px(64), y: px(140), w: px(cw), h: px(500), showLegend: true, legendPos: 'b', legendFontSize: 11, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10,
      valAxes: [{ showValAxisTitle: true, valAxisTitle: 'Spend', valGridLine: { color: 'E3E5EA', size: 0.5 } }, { showValAxisTitle: true, valAxisTitle: 'ROAS', valGridLine: { style: 'none' } }],
      catAxes: [{ catAxisTitle: '' }, { catAxisHidden: true }] });
  } catch {
    sl.addChart(pptx.ChartType.bar, [{ name: 'Spend', labels, values: spendS }], { x: px(64), y: px(140), w: px(cw), h: px(500), chartColors: [PURPLE] });
  }
  if (hasNote) notesBox(sl, 'trend', 908, 140, 308, 500);
  speaker(sl, 'trend'); footer(sl, 3);

  // 4. Top 5 creatives
  sl = pptx.addSlide();
  header(sl, 'Top 5 creatives', 'By spend this week');
  const ads = topAds();
  const imgs = await Promise.all(ads.map(async (a) => (a.thumb && await dataUrl(a.thumb)) || (pagePic(a) && await dataUrl(pagePic(a))) || null));
  ads.forEach((a, i) => {
    const m = M(a, a.video), x = 64 + i * 232;
    sl.addShape(pptx.ShapeType.roundRect, { x: px(x), y: px(140), w: px(216), h: px(note('top') ? 400 : 500), fill: { color: 'FFFFFF' }, line: { color: LINE }, rectRadius: 0.08 });
    if (imgs[i]) sl.addImage({ data: imgs[i], x: px(x + 10), y: px(150), w: px(196), h: px(196), sizing: { type: 'cover', w: px(196), h: px(196) } });
    txt(sl, `#${i + 1}  ${a.name}`, x + 12, 354, 192, 40, { fontSize: 10, fontFace: 'Courier New', fit: 'shrink' });
    const rows = [['Spend', money(m.spend)], ['ROAS', ratio(m.roas)], ['CPA', money(m.cpa)], a.video ? ['Hook', pct(m.hook)] : ['CTR', pct(m.ctr, 2)], a.video ? ['Hold', pct(m.hold)] : ['Purchases', num(m.purchases)]];
    rows.forEach(([l, v], j) => { txt(sl, l, x + 12, 400 + j * 26, 90, 22, { fontSize: 11, color: MUTED }); txt(sl, v, x + 100, 400 + j * 26, 104, 22, { fontSize: 13, bold: true, align: 'right' }); });
  });
  notesBox(sl, 'top', 64, 556, 1152, 100); speaker(sl, 'top'); footer(sl, 4);

  // 5. Switched off
  sl = pptx.addSlide();
  const done = s.flags.filter((f) => f.status === 'done').length, ign = s.flags.filter((f) => f.status === 'ignored').length;
  const open = Object.values(s.open_flags || {}).reduce((a, b) => a + b, 0);
  header(sl, 'What we switched off, and why', `${done} actioned · ${ign} kept running with a reason · ${open} still open`);
  const th = (t) => ({ text: t, options: { bold: true, color: MUTED, fontSize: 11, fill: { color: 'F6F7F9' } } });
  if (s.flags.length) {
    sl.addTable([[th('Ad or campaign'), th('Rule said'), th('The numbers'), th('What we did')],
      ...s.flags.slice(0, 7).map((f) => [f.object_name || f.object_id, f.label || '', f.reason || '', f.status === 'done' ? 'Done' : `Kept running: ${f.note || ''}`])],
    { x: px(64), y: px(140), w: px(1152), colW: [px(300), px(220), px(352), px(280)], fontFace: font, fontSize: 11, color: INK, border: { type: 'solid', color: LINE, pt: 0.75 }, valign: 'middle', autoPage: false });
  } else txt(sl, 'No rule flags were actioned this week.', 64, 160, 1152, 40, { fontSize: 18, color: MUTED });
  notesBox(sl, 'off', 64, 540, 1152, 110); speaker(sl, 'off'); footer(sl, 5);

  // 6. Angles
  sl = pptx.addSlide();
  header(sl, "What's working by angle", 'Angles read from the ad names');
  const ar = angleRows();
  if (ar.length) {
    sl.addChart(pptx.ChartType.bar, [{ name: 'Spend', labels: ar.map((r) => r.name), values: ar.map((r) => +r.spend.toFixed(2)) }],
      { x: px(64), y: px(140), w: px(560), h: px(380), barDir: 'bar', chartColors: [PURPLE], showValue: true, dataLabelFontSize: 10, catAxisLabelFontSize: 11, valAxisHidden: true, valGridLine: { style: 'none' } });
    sl.addTable([[th('Angle'), th('ROAS'), th('Purchases'), th('CPA'), th('Ads')], ...ar.map((r) => [r.name, ratio(div(r.revenue, r.spend)), num(r.purchases), money(div(r.spend, r.purchases)), String(r.ads)])],
      { x: px(660), y: px(150), w: px(556), colW: [px(196), px(90), px(100), px(100), px(70)], fontFace: font, fontSize: 12, color: INK, border: { type: 'solid', color: LINE, pt: 0.75 } });
  } else txt(sl, 'No delivery this week.', 64, 160, 1152, 40, { fontSize: 18, color: MUTED });
  notesBox(sl, 'angles', 64, 540, 1152, 110); speaker(sl, 'angles'); footer(sl, 6);

  // 7. Launched
  sl = pptx.addSlide();
  const items = s.launches.flatMap((l) => l.items.filter((x) => x.ok).map((x) => ({ ...x, campaign: l.campaign })));
  header(sl, 'Launched this week', items.length ? `${items.length} new ads from ${s.launches.length} bulk launch${s.launches.length > 1 ? 'es' : ''}` : 'From the bulk launcher');
  if (items.length) {
    sl.addTable([[th('Ad'), th('Campaign'), th('Spend so far'), th('ROAS so far'), th('Purchases')], ...items.slice(0, 8).map((x) => [x.name, x.campaign || '—', money(x.spend), ratio(div(x.revenue, x.spend)), num(x.purchases)])],
      { x: px(64), y: px(140), w: px(1152), colW: [px(360), px(352), px(150), px(150), px(140)], fontFace: font, fontSize: 12, color: INK, border: { type: 'solid', color: LINE, pt: 0.75 } });
  } else txt(sl, 'No ads were launched from the bulk launcher this week.', 64, 160, 1152, 40, { fontSize: 18, color: MUTED });
  notesBox(sl, 'launched', 64, 540, 1152, 110); speaker(sl, 'launched'); footer(sl, 7);

  // 8. Plan
  sl = pptx.addSlide();
  header(sl, "Next week's plan", 'What we will launch, scale, cut and test');
  const lines = (R.notes.plan || '').split('\n').map((x) => x.replace(/^[-•*\d.)\s]+/, '').trim()).filter(Boolean);
  if (lines.length) sl.addText(lines.map((l) => ({ text: l, options: { bullet: { type: 'number' }, paraSpaceAfter: 10 } })), { x: px(64), y: px(150), w: px(1152), h: px(480), fontFace: font, fontSize: 22, color: INK, valign: 'top', fit: 'shrink' });
  else txt(sl, '(No plan written yet.)', 64, 160, 1152, 40, { fontSize: 18, color: MUTED });
  footer(sl, 8);

  const file = `${R.title.replace(/\s*·\s*/g, ' - ').replace(/[^\p{L}\p{N} _.-]+/gu, '').replace(/\s+/g, ' ').trim() || 'Report'} ${R.since} to ${R.until}.pptx`;
  await pptx.writeFile({ fileName: file });
  toast('PowerPoint downloaded. To open it in Google Slides, upload it to Google Drive.');
}

// ---------- entry ----------
export async function mount(main, ctx, r) {
  mainEl = main; ctxRef = ctx;
  if (!ctx.S.account) { main.innerHTML = '<div class="empty">No ad account available.</div>'; return; }
  main.innerHTML = '<div class="empty">Loading…</div>';
  try {
    if (r.id) {
      if (!R || R.id !== Number(r.id)) { R = (await api(`/api/reports/${Number(r.id)}`)).report; idx = 0; }
      drawEditor();
    } else {
      L = await api(`/api/reports?account=${encodeURIComponent(ctx.S.account)}`);
      main.innerHTML = listView(ctx); wireList(ctx);
    }
  } catch (e) { main.innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
}
