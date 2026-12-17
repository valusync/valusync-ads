// Team & access: approve sign-ins and decide what each person can see.
import { $, $$, esc, api, toast, fmtWhen, pageHead } from './ui.js';

let T = null; // { members, sections, roles, accounts }
let dirty = {}; // email -> edited copy
let me = '';

const ROLE_NOTE = {
  admin: 'Everything, every account. Can approve people and change rules.',
  buyer: 'Creatives, Action list, Bulk launcher and Launch history for their accounts.',
  creative: 'Creatives only: performance of the ads, nothing else.',
  client: 'Creatives for their own ad account only.'
};

function edited(m) { return dirty[m.email] || m; }

function accountsCell(m, disabled) {
  const e = edited(m);
  const all = e.accounts === '*';
  const chosen = all ? [] : e.accounts;
  const label = all ? 'All accounts' : chosen.length ? chosen.map((id) => (T.accounts.find((a) => a.id === id) || {}).name || id).join(', ') : 'No accounts';
  if (disabled) return `<span class="muted">${esc(label)}</span>`;
  return `<details class="pick"><summary class="btn sm">${esc(label.length > 34 ? label.slice(0, 32) + '…' : label)}</summary>
    <div class="pick-pop">
      <label class="ck"><input type="checkbox" data-acc-all="${esc(m.email)}" ${all ? 'checked' : ''}> All accounts, including ones added later</label>
      ${T.accounts.map((a) => `<label class="ck"><input type="checkbox" data-acc="${esc(m.email)}" value="${esc(a.id)}" ${all || chosen.includes(a.id) ? 'checked' : ''} ${all ? 'disabled' : ''}> ${esc(a.name || a.id)}</label>`).join('')}
    </div></details>`;
}

function row(m) {
  const e = edited(m);
  const isAdmin = e.role === 'admin';
  const locked = m.locked;
  const changed = !!dirty[m.email];
  const pending = m.status === 'pending';
  return `<tr class="${pending ? 'pend' : ''}">
    <td><b>${esc(m.name && m.name !== m.email ? m.name : m.email)}</b>${m.name && m.name !== m.email ? `<div class="muted" style="font-size:12px">${esc(m.email)}</div>` : ''}
      <div class="muted" style="font-size:11px;white-space:normal">${pending ? `Asked ${esc(fmtWhen(m.requested_at))}` : m.status === 'blocked' ? 'Blocked' : m.last_seen_at ? `Last seen ${esc(fmtWhen(m.last_seen_at))}` : 'Not signed in yet'}${locked ? ' · set in Cloudflare' : ''}</div></td>
    <td><select class="btn sm" data-role="${esc(m.email)}" ${locked ? 'disabled' : ''} aria-label="Role for ${esc(m.email)}">
      ${Object.entries(T.roles).map(([k, r]) => `<option value="${k}" ${e.role === k ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></td>
    ${T.sections.map(([id, label]) => `<td class="c"><input type="checkbox" data-sec="${esc(m.email)}" value="${id}" aria-label="${esc(label)} for ${esc(m.email)}"
      ${isAdmin || (e.sections || []).includes(id) ? 'checked' : ''} ${isAdmin || locked ? 'disabled' : ''}></td>`).join('')}
    <td>${accountsCell(m, isAdmin || locked)}</td>
    <td class="r">${locked ? '' : pending
      ? `<button class="btn sm dark" data-save="${esc(m.email)}">Approve</button> <button class="btn sm" data-remove="${esc(m.email)}">Decline</button>`
      : `${changed ? `<button class="btn sm dark" data-save="${esc(m.email)}">Save</button>` : ''}${m.status === 'blocked' ? `<button class="btn sm" data-save="${esc(m.email)}">Unblock</button>` : ''}${m.email === me ? '' : ` <button class="btn sm" data-remove="${esc(m.email)}" title="Remove access">Remove</button>`}`}</td>
  </tr>`;
}

function view(ctx) {
  const pending = T.members.filter((m) => m.status === 'pending');
  const others = T.members.filter((m) => m.status !== 'pending');
  const head = `<thead><tr><th scope="col">Person</th><th scope="col">Role</th>${T.sections.map(([, l]) => `<th scope="col" class="c">${esc(l)}</th>`).join('')}<th scope="col">Ad accounts</th><th scope="col"></th></tr></thead>`;
  return `${pageHead('Team & access', 'Only people you approve can sign in. Choose what each person sees, section by section and account by account.', { picker: false })}
    ${pending.length ? `<div class="panel warnbox"><h2>${pending.length} waiting for approval</h2>
      <div class="muted" style="font-size:13px">They signed in with a company email. Pick a role (you can fine-tune the boxes), then Approve. Until then they see nothing.</div>
      <div class="tablebox"><table class="t team">${head}<tbody>${pending.map(row).join('')}</tbody></table></div></div>` : ''}
    <div class="panel"><h2>People with access</h2>
      <div class="tablebox"><table class="t team">${head}<tbody>${others.map(row).join('') || `<tr><td colspan="${T.sections.length + 4}" class="muted">Nobody yet.</td></tr>`}</tbody></table></div>
      <form class="row" id="addMember" style="margin-top:4px">
        <input class="btn sm" id="newEmail" type="email" placeholder="name@company.com" aria-label="Email to add" style="width:260px" required>
        <select class="btn sm" id="newRole" aria-label="Role">${Object.entries(T.roles).map(([k, r]) => `<option value="${k}" ${k === 'creative' ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select>
        <button class="btn sm dark">Add person</button>
        <span class="muted" style="font-size:12px">Adds them ahead of time, so they get in on first sign-in. Use this for clients with other email domains.</span>
      </form>
    </div>
    <div class="roles">${Object.entries(T.roles).map(([k, r]) => `<div class="panel"><h2>${esc(r.label)}</h2><div class="muted" style="font-size:13px;line-height:1.5">${esc(ROLE_NOTE[k])}</div></div>`).join('')}</div>`;
}

function setDirty(email, patch) {
  const m = T.members.find((x) => x.email === email);
  dirty[email] = { ...edited(m), ...patch };
}

function wire(main, ctx) {
  $$('[data-role]', main).forEach((s) => s.onchange = () => {
    const role = s.value;
    setDirty(s.dataset.role, { role, sections: [...T.roles[role].sections], accounts: role === 'admin' ? '*' : edited(T.members.find((x) => x.email === s.dataset.role)).accounts });
    draw(main, ctx);
  });
  $$('[data-sec]', main).forEach((c) => c.onchange = () => {
    const e = edited(T.members.find((x) => x.email === c.dataset.sec));
    const set = new Set(e.sections || []);
    c.checked ? set.add(c.value) : set.delete(c.value);
    setDirty(c.dataset.sec, { sections: [...set] });
    draw(main, ctx);
  });
  $$('[data-acc-all]', main).forEach((c) => c.onchange = () => {
    setDirty(c.dataset.accAll, { accounts: c.checked ? '*' : [] });
    draw(main, ctx, c.dataset.accAll);
  });
  $$('[data-acc]', main).forEach((c) => c.onchange = () => {
    const e = edited(T.members.find((x) => x.email === c.dataset.acc));
    const set = new Set(e.accounts === '*' ? [] : e.accounts);
    c.checked ? set.add(c.value) : set.delete(c.value);
    setDirty(c.dataset.acc, { accounts: [...set] });
    draw(main, ctx, c.dataset.acc);
  });
  $$('[data-save]', main).forEach((b) => b.onclick = async () => {
    const m = T.members.find((x) => x.email === b.dataset.save);
    const e = edited(m);
    if (e.role !== 'admin' && !(e.sections || []).length) { toast('Tick at least one section, or use Decline/Remove.', true); return; }
    if (e.role !== 'admin' && e.accounts !== '*' && !e.accounts.length && (e.sections || []).some((x) => x !== 'team')) { toast('Choose at least one ad account for them.', true); return; }
    b.disabled = true;
    try {
      await api('/api/team', { method: 'POST', body: JSON.stringify({ action: 'save', email: m.email, name: m.name, role: e.role, sections: e.sections, accounts: e.accounts }) });
      delete dirty[m.email];
      toast(m.status === 'pending' ? `${m.email} approved` : 'Saved');
      await load(main, ctx);
    } catch (err) { toast(err.message, true); b.disabled = false; }
  });
  $$('[data-remove]', main).forEach((b) => b.onclick = async () => {
    const m = T.members.find((x) => x.email === b.dataset.remove);
    if (!confirm(`${m.status === 'pending' ? 'Decline' : 'Remove'} ${m.email}? They will lose access straight away.`)) return;
    try {
      await api('/api/team', { method: 'POST', body: JSON.stringify({ action: 'remove', email: m.email }) });
      delete dirty[m.email];
      await load(main, ctx);
    } catch (err) { toast(err.message, true); }
  });
  $('#addMember', main).onsubmit = async (ev) => {
    ev.preventDefault();
    const email = $('#newEmail', main).value.trim().toLowerCase();
    const role = $('#newRole', main).value;
    if (T.members.some((m) => m.email === email)) { toast('They are already on the list.', true); return; }
    try {
      await api('/api/team', { method: 'POST', body: JSON.stringify({ action: 'save', email, role, sections: T.roles[role].sections, accounts: role === 'admin' ? '*' : [] }) });
      await load(main, ctx);
      if (role !== 'admin') toast('Added. Now choose their ad accounts and press Save.');
      setDirty(email, {});
      draw(main, ctx, email);
    } catch (err) { toast(err.message, true); }
  };
}

function draw(main, ctx, openFor) {
  main.innerHTML = view(ctx);
  wire(main, ctx);
  if (openFor) {
    const d = $$('details.pick', main).find((x) => x.querySelector(`[data-acc-all="${CSS.escape(openFor)}"]`));
    if (d) d.open = true;
  }
}

async function load(main, ctx) {
  T = await api('/api/team');
  draw(main, ctx);
}

export async function mount(main, ctx) {
  me = ctx.S.user ? ctx.S.user.email : '';
  main.innerHTML = '<div class="empty">Loading…</div>';
  dirty = {};
  try { await load(main, ctx); } catch (e) { main.innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
}
