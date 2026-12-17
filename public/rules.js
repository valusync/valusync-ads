// Rules & KPIs (what counts as a problem) and the Action list (what to do today).
import { $, $$, esc, api, toast, fmtWhen, pageHead, askText, moneyIn } from './ui.js';

let R = null;      // rules page data
let A = null;      // action list data
let tab = 'testing';
let editing = null; // rule being edited: { id?, kind, enabled, rule }
let aTab = 'open';

const METRIC_UNITS = {
  spend: ['x_cpa', 'abs'], cpa: ['x_cpa', 'abs'], roas: ['x_roas', 'x_be', 'abs'], purchases: ['abs'],
  impressions: ['abs'], ctr: ['pct'], hook: ['pct'], hold: ['pct']
};
const UNIT_LABEL = { abs: '', x_cpa: '× target CPA', x_roas: '× target ROAS', x_be: '× break-even ROAS', pct: '%' };
const WINDOW_LABEL = { lifetime: 'since launch', '3d': 'last 3 days', '7d': 'last 7 days', '14d': 'last 14 days' };
const TONE = (a) => ((A || R) && (A || R).actions && (A || R).actions[a] ? (A || R).actions[a].tone : 'warn');

const acctOf = (ctx) => ctx.S.accounts.find((a) => a.id === ctx.S.account) || {};
const money = (ctx, v) => moneyIn(acctOf(ctx).currency, v);

function thr(c, s) {
  const v = Number(c.v);
  if (c.u === 'x_cpa') return v * s.target_cpa;
  if (c.u === 'x_roas') return v * s.target_roas;
  if (c.u === 'x_be') return v * s.breakeven_roas;
  return null;
}
function condText(c, ctx) {
  const m = R.metrics[c.m] || { label: c.m };
  const op = { '>=': '≥', '<=': '≤', '>': '>', '<': '<', '=': '=' }[c.op] || c.op;
  const t = thr(c, R.settings);
  const extra = t == null ? '' : c.m === 'roas' ? ` (${t.toFixed(2)}x)` : ` (${money(ctx, t)})`;
  return `${m.label} ${op} ${c.v}${c.u === 'pct' ? '%' : UNIT_LABEL[c.u] ? ' ' + UNIT_LABEL[c.u] : ''}${extra}`;
}
const pill = (action, label) => `<span class="pill ${TONE(action)}">${esc(label || action)}</span>`;

// ---------- Rules & KPIs ----------
function ruleRow(r, ctx) {
  const rule = r.rule;
  const act = R.actions[rule.action] || { label: rule.action };
  return `<div class="rule ${r.enabled ? '' : 'off'}">
    <input type="checkbox" data-ren="${r.id}" ${r.enabled ? 'checked' : ''} aria-label="Rule on or off">
    <span class="if">IF</span>
    <span class="cond">${rule.conds.map((c) => esc(condText(c, ctx))).join(' <b>and</b> ')}
      <span class="muted"> · ${rule.level === 'campaign' ? 'per campaign' : 'per ad'}, ${esc(WINDOW_LABEL[rule.window] || rule.window)}${rule.hold_hours ? `, then wait ${rule.hold_hours}h` : ''}</span></span>
    <span class="if" style="margin-left:auto">THEN</span>${pill(rule.action, act.label)}
    <button class="btn sm" data-redit="${r.id}">Edit</button>
  </div>`;
}

function editor(ctx) {
  const e = editing;
  const r = e.rule;
  const metricOpts = (sel) => Object.entries(R.metrics).map(([k, m]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
  return `<div class="panel editor"><h2>${e.id ? 'Edit rule' : 'New rule'} · ${e.kind === 'testing' ? 'Testing' : 'Scaling'}</h2>
    <div class="row">
      <label class="f">Check<select class="in" id="eLevel"><option value="ad" ${r.level !== 'campaign' ? 'selected' : ''}>Each ad</option><option value="campaign" ${r.level === 'campaign' ? 'selected' : ''}>Each campaign</option></select></label>
      <label class="f">Using<select class="in" id="eWin">${Object.entries(WINDOW_LABEL).map(([k, l]) => `<option value="${k}" ${r.window === k ? 'selected' : ''}>Numbers ${l}</option>`).join('')}</select></label>
    </div>
    <div class="conds">${r.conds.map((c, i) => `<div class="row cond-row">
      <span class="if">${i ? 'AND' : 'IF'}</span>
      <select class="in" data-cm="${i}" aria-label="Metric">${metricOpts(c.m)}</select>
      <select class="in" data-co="${i}" aria-label="Comparison">${['>=', '>', '<=', '<', '='].map((o) => `<option ${o === c.op ? 'selected' : ''} value="${o}">${{ '>=': '≥', '<=': '≤' }[o] || o}</option>`).join('')}</select>
      <input class="in" data-cv="${i}" type="number" step="any" value="${esc(c.v)}" style="width:100px" aria-label="Value">
      <select class="in" data-cu="${i}" aria-label="Unit">${(METRIC_UNITS[c.m] || ['abs']).map((u) => `<option value="${u}" ${u === c.u ? 'selected' : ''}>${u === 'abs' ? (R.metrics[c.m] && R.metrics[c.m].money ? acctOf(ctx).currency || 'amount' : 'number') : UNIT_LABEL[u]}</option>`).join('')}</select>
      ${r.conds.length > 1 ? `<button class="btn sm" data-cdel="${i}" aria-label="Remove condition">✕</button>` : ''}
    </div>`).join('')}
    <button class="btn sm" id="eAddCond" style="align-self:flex-start">+ Add condition</button></div>
    <div class="row">
      <label class="f">Then flag<select class="in" id="eAct">${Object.entries(R.actions).map(([k, a]) => `<option value="${k}" ${r.action === k ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select></label>
      <label class="f">Wait before flagging again (hours, budget rules)<input class="in" id="eHold" type="number" min="0" max="168" value="${esc(r.hold_hours || 0)}" style="width:120px"></label>
      <label class="ck" style="margin-top:22px"><input type="checkbox" id="eOn" ${e.enabled !== false ? 'checked' : ''}> Rule is on</label>
    </div>
    <div class="row">${e.id ? '<button class="btn sm" id="eDel" style="color:var(--bad)">Delete rule</button>' : ''}<span style="margin-left:auto"></span>
      <button class="btn sm" id="eCancel">Cancel</button><button class="btn sm dark" id="eSave">Save rule</button></div>
  </div>`;
}

function rulesView(ctx) {
  const s = R.settings;
  const cur = acctOf(ctx).currency || '';
  const list = R.rules.filter((r) => r.kind === tab);
  const kinds = s.campaign_kinds || {};
  const autoKind = (c) => {
    const n = String(c.name || '').toUpperCase();
    if (s.test_prefix && n.startsWith(String(s.test_prefix).toUpperCase())) return 'testing';
    if (s.scale_prefix && n.startsWith(String(s.scale_prefix).toUpperCase())) return 'scaling';
    return null;
  };
  const camps = R.campaigns.filter((c) => c.live).slice(0, 40);
  return `${pageHead('Rules & KPIs', 'Every live ad is checked after each sync. Matches go to the Action list. Nothing is switched off automatically.', { accounts: ctx.S.accounts, account: ctx.S.account })}
  <div class="panel">
    <div class="row" style="align-items:flex-end">
      <label class="f">Target CPA (${esc(cur)})<input class="in" id="sCpa" type="number" step="any" min="0" value="${esc(s.target_cpa)}" style="width:130px"></label>
      <label class="f">Break-even ROAS<input class="in" id="sBe" type="number" step="any" min="0" value="${esc(s.breakeven_roas)}" style="width:130px"></label>
      <label class="f">Target ROAS<input class="in" id="sRoas" type="number" step="any" min="0" value="${esc(s.target_roas)}" style="width:130px"></label>
      <label class="f">Proven copy: min spend (${esc(cur)})<input class="in" id="sProven" type="number" step="any" min="0" value="${esc(s.proven_min_spend)}" style="width:150px"></label>
      <label class="f">Testing campaigns start with<input class="in mono" id="sTest" value="${esc(s.test_prefix)}" style="width:120px"></label>
      <label class="f">Scaling campaigns start with<input class="in mono" id="sScale" value="${esc(s.scale_prefix)}" style="width:120px"></label>
      <button class="btn sm dark" id="sSave">Save targets</button>
    </div>
    ${camps.length ? `<details><summary class="muted" style="cursor:pointer;font-size:13px">Live campaigns and their type (${camps.filter((c) => (kinds[c.id] || autoKind(c))).length} of ${camps.length} assigned) · campaigns without a type are not checked</summary>
      <div class="tablebox" style="margin-top:10px"><table class="t" style="min-width:600px"><tbody>${camps.map((c) => `<tr><td>${esc(c.name)}</td><td>
        <select class="btn sm" data-ckind="${esc(c.id)}" aria-label="Type for ${esc(c.name)}">
          <option value="">${autoKind(c) ? `From name: ${autoKind(c) === 'testing' ? 'Testing' : 'Scaling'}` : 'Not checked'}</option>
          <option value="testing" ${kinds[c.id] === 'testing' ? 'selected' : ''}>Testing</option>
          <option value="scaling" ${kinds[c.id] === 'scaling' ? 'selected' : ''}>Scaling</option>
        </select></td></tr>`).join('')}</tbody></table></div></details>` : ''}
  </div>
  <div class="row"><div class="seg"><a href="javascript:void 0" data-tab="testing" class="${tab === 'testing' ? 'on' : ''}">Testing rules</a><a href="javascript:void 0" data-tab="scaling" class="${tab === 'scaling' ? 'on' : ''}">Scaling rules</a></div>
    <span class="muted" style="font-size:12px">${tab === 'testing' ? 'Numbers since each ad launched. Hook and hold rules apply to videos only.' : 'Budget rules look at whole campaigns over recent days.'}</span></div>
  <div class="rules">${list.map((r) => (editing && editing.id === r.id ? editor(ctx) : ruleRow(r, ctx))).join('') || '<div class="empty">No rules yet.</div>'}</div>
  ${editing && !editing.id ? editor(ctx) : `<button class="btn sm" id="addRule" style="align-self:flex-start;border-style:dashed">+ Add rule</button>`}
  <div class="panel"><h2>How the team works with flags</h2><div class="tri">
    <div><b>1. Checked after every sync</b><div class="muted">Every 3 hours and on each Sync, each live ad is checked against the rules for its campaign type.</div></div>
    <div><b>2. Flag goes to the Action list</b><div class="muted">With the numbers that triggered it, and who should act on it.</div></div>
    <div><b>3. Done, or ignored with a reason</b><div class="muted">Ignoring needs a written reason, so every exception is on record.</div></div>
  </div></div>`;
}

function readEditor(main) {
  const r = editing.rule;
  r.level = $('#eLevel', main).value;
  r.window = $('#eWin', main).value;
  r.action = $('#eAct', main).value;
  r.hold_hours = Number($('#eHold', main).value) || 0;
  editing.enabled = $('#eOn', main).checked;
  r.conds.forEach((c, i) => {
    c.m = $(`[data-cm="${i}"]`, main).value;
    c.op = $(`[data-co="${i}"]`, main).value;
    c.v = $(`[data-cv="${i}"]`, main).value;
    const units = METRIC_UNITS[c.m] || ['abs'];
    const u = $(`[data-cu="${i}"]`, main).value;
    c.u = units.includes(u) ? u : units[0];
  });
}

async function postRules(ctx, body) {
  R = await api('/api/rules', { method: 'POST', body: JSON.stringify({ account: ctx.S.account, ...body }) });
}

function wireRules(main, ctx) {
  const redraw = () => { main.innerHTML = rulesView(ctx); wireRules(main, ctx); };
  wireAccount(main, ctx);
  $$('[data-tab]', main).forEach((a) => a.onclick = () => { tab = a.dataset.tab; editing = null; redraw(); });
  $('#sSave', main).onclick = async () => {
    try {
      await postRules(ctx, { settings: { target_cpa: $('#sCpa', main).value, breakeven_roas: $('#sBe', main).value, target_roas: $('#sRoas', main).value, proven_min_spend: $('#sProven', main).value, test_prefix: $('#sTest', main).value, scale_prefix: $('#sScale', main).value } });
      toast('Targets saved and rules re-checked'); redraw();
    } catch (e) { toast(e.message, true); }
  };
  $$('[data-ckind]', main).forEach((s) => s.onchange = async () => {
    const kinds = { ...(R.settings.campaign_kinds || {}) };
    if (s.value) kinds[s.dataset.ckind] = s.value; else delete kinds[s.dataset.ckind];
    try { await postRules(ctx, { settings: { campaign_kinds: kinds } }); toast('Saved'); redraw(); $('details', main).open = true; } catch (e) { toast(e.message, true); }
  });
  $$('[data-ren]', main).forEach((c) => c.onchange = async () => {
    const r = R.rules.find((x) => x.id === Number(c.dataset.ren));
    try { await postRules(ctx, { rule: { id: r.id, kind: r.kind, enabled: c.checked, rule: r.rule } }); redraw(); } catch (e) { toast(e.message, true); }
  });
  $$('[data-redit]', main).forEach((b) => b.onclick = () => {
    const r = R.rules.find((x) => x.id === Number(b.dataset.redit));
    editing = { id: r.id, kind: r.kind, enabled: !!r.enabled, rule: JSON.parse(JSON.stringify(r.rule)) };
    redraw();
  });
  const add = $('#addRule', main);
  if (add) add.onclick = () => { editing = { kind: tab, enabled: true, rule: { level: 'ad', window: tab === 'testing' ? 'lifetime' : '7d', conds: [{ m: 'spend', op: '>=', v: 2, u: 'x_cpa' }], action: 'review' } }; redraw(); };
  if (!editing) return;
  const ed = $('.editor', main);
  $$('select, input', ed).forEach((el) => el.addEventListener('change', () => { readEditor(main); redraw(); }));
  $('#eAddCond', main).onclick = () => { readEditor(main); editing.rule.conds.push({ m: 'purchases', op: '>=', v: 1, u: 'abs' }); redraw(); };
  $$('[data-cdel]', main).forEach((b) => b.onclick = () => { readEditor(main); editing.rule.conds.splice(Number(b.dataset.cdel), 1); redraw(); });
  $('#eCancel', main).onclick = () => { editing = null; redraw(); };
  $('#eSave', main).onclick = async () => {
    readEditor(main);
    try { await postRules(ctx, { rule: { id: editing.id, kind: editing.kind, enabled: editing.enabled, rule: editing.rule } }); editing = null; toast('Rule saved and checked'); redraw(); }
    catch (e) { toast(e.message, true); }
  };
  const del = $('#eDel', main);
  if (del) del.onclick = async () => {
    if (!confirm('Delete this rule? Its open flags will clear at the next check.')) return;
    try { await postRules(ctx, { rule: { id: editing.id, kind: editing.kind, delete: true } }); editing = null; redraw(); } catch (e) { toast(e.message, true); }
  };
}

// ---------- Action list ----------
function amLink(ctx, f) {
  const num = String(ctx.S.account).replace('act_', '');
  const p = f.object_type === 'campaign' ? `campaigns?act=${num}&selected_campaign_ids=${f.object_id}` : `ads?act=${num}&selected_ad_ids=${f.object_id}`;
  return `https://adsmanager.facebook.com/adsmanager/manage/${p}`;
}

function actionsView(ctx) {
  const c = A.counts || {};
  const n = (v) => Number(v) || 0;
  const rows = A.flags;
  const tabs = [['open', `To do · ${n(c.open)}`], ['done', `Done today · ${n(c.done_today)}`], ['ignored', `Ignored · ${n(c.ignored)}`], ['cleared', 'Cleared']];
  return `${pageHead('Action list', 'What the rules say to do now. Turning ads off or changing budgets is still done by a person in Ads Manager.', {
    accounts: ctx.S.accounts, account: ctx.S.account,
    right: `<div class="seg">${tabs.map(([k, l]) => `<a href="javascript:void 0" data-atab="${k}" class="${aTab === k ? 'on' : ''}">${l}</a>`).join('')}</div>`
  })}
  <div class="kpis">
    <div class="kpi"><span class="l">Turn off</span><span class="v down">${n(c.turn_off)}</span></div>
    <div class="kpi"><span class="l">Budget changes</span><span class="v">${n(c.budget)}</span></div>
    <div class="kpi"><span class="l">Winners to scale</span><span class="v up">${n(c.winners)}</span></div>
    <div class="kpi"><span class="l">Waiting 24h+</span><span class="v" style="color:var(--warn)">${n(c.overdue)}</span></div>
  </div>
  ${rows.length ? `<div class="tablebox"><table class="t acts"><thead><tr><th scope="col">Ad or campaign</th><th scope="col">Campaign</th><th scope="col">Why it was flagged</th><th scope="col">Do this</th><th scope="col">Who</th><th scope="col">${aTab === 'open' ? 'Flagged' : 'Result'}</th><th scope="col"></th></tr></thead><tbody>
    ${rows.map((f) => {
      const who = (A.actions[f.action] || {}).who || 'Media buyer';
      const overdue = aTab === 'open' && Date.now() - Date.parse(f.created_at) > 86400e3;
      return `<tr>
        <td><a class="mono" href="${f.object_type === 'ad' ? `#/ad/${esc(f.object_id)}` : esc(amLink(ctx, f))}" ${f.object_type === 'ad' ? '' : 'target="_blank" rel="noopener"'} style="font-size:12px;color:var(--ink)">${esc(f.object_name || f.object_id)}</a></td>
        <td>${esc(f.campaign_kind === 'testing' ? 'Testing' : 'Scaling')}<div class="muted" style="font-size:11px;max-width:220px;overflow:hidden;text-overflow:ellipsis">${esc(f.campaign_name || '')}</div></td>
        <td class="why">${esc(f.reason || '')}</td>
        <td>${pill(f.action, f.label)}</td>
        <td>${esc(who)}</td>
        <td class="${overdue ? 'warn' : ''}">${aTab === 'open' ? esc(fmtWhen(f.created_at)) + (overdue ? '<br><b>over 24h</b>' : '') : `<span class="muted" style="white-space:normal;display:block;max-width:260px">${esc(f.note || '')}${f.resolved_by && f.resolved_by !== 'system' ? ` — ${esc(f.resolved_by)}` : ''}</span>`}</td>
        <td class="r">${aTab === 'open' ? `
          ${f.action === 'winner' && f.post_id && ctx.can('launcher') ? `<a class="btn sm dark" href="#/launch?post=${encodeURIComponent(f.post_id)}&name=${encodeURIComponent(f.object_name || '')}&flag=${f.id}">Launch in Scaling</a>` : ''}
          <a class="btn sm" href="${esc(amLink(ctx, f))}" target="_blank" rel="noopener">Ads Manager ↗</a>
          <button class="btn sm dark" data-done="${f.id}">Mark done</button>
          <button class="btn sm" data-ignore="${f.id}">Ignore…</button>` : aTab !== 'cleared' ? `<button class="btn sm" data-reopen="${f.id}">Reopen</button>` : ''}</td>
      </tr>`;
    }).join('')}</tbody></table></div>` : `<div class="empty">${aTab === 'open' ? 'Nothing to do right now. Flags appear here after each sync when an ad matches a rule.' : 'Nothing here.'}</div>`}
  <div class="foot">"Launch in Scaling" opens the launcher with the winning ad's post ID filled in, so it keeps its likes and comments. Flags clear by themselves when the ad is paused in Meta.</div>`;
}

function wireActions(main, ctx) {
  wireAccount(main, ctx);
  const redo = async () => { await loadActions(ctx); main.innerHTML = actionsView(ctx); wireActions(main, ctx); };
  $$('[data-atab]', main).forEach((a) => a.onclick = async () => { aTab = a.dataset.atab; await redo(); });
  $$('[data-done]', main).forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try { await api('/api/actions', { method: 'POST', body: JSON.stringify({ account: ctx.S.account, id: Number(b.dataset.done), action: 'done' }) }); toast('Marked done'); await redo(); }
    catch (e) { toast(e.message, true); b.disabled = false; }
  });
  $$('[data-ignore]', main).forEach((b) => b.onclick = async () => {
    const note = await askText({ title: 'Ignore this flag', label: 'Why? This is kept on record.', placeholder: 'e.g. New hook already in production, launching tomorrow', ok: 'Ignore with reason', min: 5 });
    if (!note) return;
    try { await api('/api/actions', { method: 'POST', body: JSON.stringify({ account: ctx.S.account, id: Number(b.dataset.ignore), action: 'ignore', note }) }); toast('Ignored, reason saved'); await redo(); }
    catch (e) { toast(e.message, true); }
  });
  $$('[data-reopen]', main).forEach((b) => b.onclick = async () => {
    try { await api('/api/actions', { method: 'POST', body: JSON.stringify({ account: ctx.S.account, id: Number(b.dataset.reopen), action: 'reopen' }) }); await redo(); }
    catch (e) { toast(e.message, true); }
  });
}

async function loadActions(ctx) {
  A = await api(`/api/actions?account=${encodeURIComponent(ctx.S.account)}&status=${aTab}`);
}

function wireAccount(main, ctx) {
  const s = $('#phAcct', main);
  if (s) s.onchange = () => { ctx.setAccount(s.value); editing = null; ctx.reload(); };
}

export async function mount(main, ctx, r) {
  if (!ctx.S.account) { main.innerHTML = '<div class="empty">No ad account available.</div>'; return; }
  main.innerHTML = '<div class="empty">Loading…</div>';
  try {
    if (r.view === 'rules') {
      R = await api(`/api/rules?account=${encodeURIComponent(ctx.S.account)}`);
      main.innerHTML = rulesView(ctx); wireRules(main, ctx);
    } else {
      await loadActions(ctx);
      main.innerHTML = actionsView(ctx); wireActions(main, ctx);
    }
  } catch (e) { main.innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
}
