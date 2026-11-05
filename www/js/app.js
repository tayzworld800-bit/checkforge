import { S, subscribe, emit, API, restoreRemote, restoreNative, serialize, applyWorkspace, getAccount, getTemplate, activePrinter, FORMATS, makeBusinessTemplate, makePersonalTemplate } from './state.js';
import { injectFontFaces } from './fonts.js';
import { renderCheck, buildContext } from './render.js';
import { esc, money, uid, clone, validRouting, fmtDate, downloadBlob, readFileAsDataURL, parseInches, fmtInches } from './util.js';
import { icons, ic, toast, modal, confirmDialog, opt, bindInputs } from './ui.js';
import { logoDialog, signatureDialog } from './imagetools.js';
import { calibrationPDF, checksPDF } from './pdf.js';
import { yearSummary, taxEstimate, monthly, arSummary, vendors1099, EST_DUE, NEC_DUE } from './ledger.js';
import { renderWrite } from './write.js';
import { renderDesigner } from './designer.js';
import { renderScan } from './scan.js';
import { renderTransactions, renderInvoices, renderContacts, renderReports } from './books.js';
import { renderTax, renderAssistant } from './tax.js';

API.base = (window.CF_API || '').replace(/\/$/, '');

const NAV = [
  ['', [['dashboard', 'layout-dashboard', 'Dashboard']]],
  ['Checks', [['write', 'pen-line', 'Write a check'], ['register', 'list-checks', 'Check register'], ['templates', 'layout-template', 'Check designs'], ['scan', 'scan-line', 'Scan a check']]],
  ['Books', [['transactions', 'arrow-left-right', 'Transactions'], ['invoices', 'file-text', 'Invoices'], ['contacts', 'users', 'Vendors & customers'], ['reports', 'chart-column', 'Reports']]],
  ['Taxes', [['tax', 'landmark', 'Tax center'], ['assistant', 'sparkles', 'AI tax assistant']]],
  ['Setup', [['accounts', 'building-2', 'Bank accounts'], ['printer', 'printer', 'Printer setup'], ['data', 'hard-drive', 'Data & backup']]],
];

let route = 'dashboard', param = null, cleanup = null;
export function go(r, p = null) { route = r; param = p; try { location.hash = p ? `${r}/${p}` : r; } catch (e) {} draw(); }
window.cfGo = go;
window.addEventListener('hashchange', () => { const [r, p] = (location.hash || '').slice(1).split('/'); if (r && (r !== route || (p || null) !== param)) { route = r; param = p || null; draw(); } });

function drawNav() {
  document.getElementById('nav').innerHTML = NAV.map(([g, items]) => `${g ? `<div class="nav-group">${g}</div>` : ''}${items.map(([r, i, l]) => `<a href="#${r}" data-r="${r}" class="${route === r || (route === 'designer' && r === 'templates') ? 'active' : ''}">${ic(i)}<span>${l}</span></a>`).join('')}`).join('');
  document.querySelectorAll('#nav a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); document.getElementById('side').classList.remove('open'); go(a.dataset.r); }));
}
function drawSave() {
  const el = document.getElementById('saveState');
  const remote = API.base && API.base.indexOf('__PORT') !== 0;
  el.innerHTML = remote ? `<span class="save-dot ${S.dirty ? 'pending' : ''}"></span>${S.dirty ? 'Saving…' : 'All changes saved'}` : `<span class="save-dot pending"></span>Local session — back up from Data & backup`;
}

function draw() {
  cleanup?.(); cleanup = null;
  drawNav();
  const v = document.getElementById('view');
  const views = { dashboard: renderDashboard, write: renderWrite, register: renderRegister, templates: renderTemplates, designer: renderDesigner, scan: renderScan,
    transactions: renderTransactions, invoices: renderInvoices, contacts: renderContacts, reports: renderReports, tax: renderTax, assistant: renderAssistant,
    accounts: renderAccounts, printer: renderPrinter, data: renderData };
  const fn = views[route] || renderDashboard;
  v.innerHTML = '';
  cleanup = fn(v, param) || null;
  icons(); drawSave();
  v.scrollTop = 0; window.scrollTo(0, 0);
}
subscribe((reason) => { drawSave(); if (reason === 'import') draw(); });

// ---------- shared bits ----------
export function header(title, sub, actions = '') {
  return `<div class="topbar"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="actions">${actions}</div></div>`;
}
export function checkThumb(tpl, account, data = {}) {
  const ctx = buildContext(account || S.accounts[0], { number: account?.nextCheck || 1001, date: new Date().toISOString().slice(0, 10), payee: 'Sample Payee Inc.', amount: 1250.0, memo: 'Invoice 1024', ...data });
  const { svg } = renderCheck(tpl, ctx, {});
  return `<div style="aspect-ratio:${tpl.w}/${tpl.h};background:#fff">${svg.replace(/width="[^"]+in" height="[^"]+in"/, 'width="100%" height="100%"')}</div>`;
}

// ---------- Dashboard ----------
function renderDashboard(v) {
  const sum = yearSummary(); const est = taxEstimate(sum); const ar = arSummary(); const m = monthly(); const max = Math.max(1, ...m.flatMap((x) => [x.inc, x.exp]));
  const mon = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
  const recent = [...S.checks].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
  const today = new Date().toISOString().slice(0, 10);
  const dl = [...EST_DUE(S.tax.year).map((d, i) => ({ d, t: `Q${i + 1} estimated tax (1040-ES)` })), { d: NEC_DUE(S.tax.year), t: '1099-NEC to contractors & IRS' }].filter((x) => x.d >= today).slice(0, 3);
  const need1099 = vendors1099().filter((x) => x.needs).length;
  const pr = activePrinter();
  v.innerHTML = header('Dashboard', `${esc(S.tax.businessName || 'Your business')} · ${S.tax.year} year to date`,
    `<button class="btn" data-go="invoices">${ic('file-plus')} New invoice</button><button class="btn primary" data-go="write">${ic('pen-line')} Write a check</button>`) + `
  <div class="grid g4" style="margin-bottom:16px">
    <div class="card kpi"><div class="label">Net profit</div><div class="value">$${money(sum.net)}</div><div class="delta">${(()=>{const mi=sum.mileageDed||0;const oth=sum.income-sum.expenses-mi-sum.net;const parts=[];if(mi>=0.005)parts.push(`− $${money(mi)} mileage`);if(Math.abs(oth)>=0.005)parts.push(`${oth>0?'−':'+'} $${money(Math.abs(oth))} tax adj. (meals 50%, etc.)`);return parts.length?`Income − expenses ${parts.join(' ')}`:'Income − expenses (Sch. C line 31)';})()}</div></div>
    <div class="card kpi"><div class="label">Income</div><div class="value">$${money(sum.income)}</div><div class="delta">${sum.tx.filter((t) => t.type === 'income').length} deposits</div></div>
    <div class="card kpi"><div class="label">Expenses</div><div class="value">$${money(sum.expenses)}</div><div class="delta">${sum.uncategorized ? `<span style="color:var(--warn)">${sum.uncategorized} uncategorized</span>` : 'All categorized'}</div></div>
    <div class="card kpi"><div class="label">Est. federal tax left</div><div class="value">$${money(est.remaining)}</div><div class="delta">SE tax + income tax at ${S.tax.incomeRate}%</div></div>
  </div>
  <div class="split">
    <div class="stack">
      <div class="card"><div class="card-h"><h3>Income vs. expenses</h3><div class="legend"><span><i style="background:var(--accent)"></i>Income</span><span><i style="background:#c9a35f"></i>Expenses</span></div></div>
        <div class="card-b"><div class="bars">${m.map((x, i) => `<div class="bar-col" title="${mon[i]}: in $${money(x.inc)} / out $${money(x.exp)}"><div class="bar-pair"><div class="bar inc" style="height:${(x.inc / max) * 100}%"></div><div class="bar exp" style="height:${(x.exp / max) * 100}%"></div></div><span class="m">${mon[i]}</span></div>`).join('')}</div></div></div>
      <div class="card"><div class="card-h"><h3>Recent checks</h3><button class="btn sm ghost" data-go="register">View register ${ic('arrow-right')}</button></div>
        <div class="table-wrap"><table class="t"><thead><tr><th>No.</th><th>Date</th><th>Payee</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>
        ${recent.map((c) => `<tr><td class="num" style="text-align:left">${c.number}</td><td>${fmtDate(c.date)}</td><td>${esc(c.payee)}</td><td class="num">$${money(c.amount)}</td><td>${statusPill(c.status)}</td></tr>`).join('') || `<tr><td colspan="5" class="empty">No checks yet.</td></tr>`}
        </tbody></table></div></div>
    </div>
    <div class="stack">
      <div class="card"><div class="card-h"><h3>Coming up</h3></div><div class="card-b stack" style="gap:10px">
        ${dl.map((x) => `<div class="hstack" style="justify-content:space-between"><span class="small">${x.t}</span><span class="pill ${daysTo(x.d) < 30 ? 'amber' : ''}">${fmtDate(x.d, 'long')}</span></div>`).join('')}
        <div class="hstack" style="justify-content:space-between"><span class="small">Open invoices (${ar.count})</span><span class="pill blue">$${money(ar.open)}</span></div>
        <div class="hstack" style="justify-content:space-between"><span class="small">Contractors needing a 1099-NEC</span><span class="pill ${need1099 ? 'amber' : 'green'}">${need1099}</span></div>
      </div></div>
      <div class="card"><div class="card-h"><h3>${ic('sparkles')} Ask the tax assistant</h3></div><div class="card-b stack" style="gap:8px">
        ${['How much should I pay for my next estimated tax payment?', 'Which of my vendors need a 1099 this year?', 'What deductions am I probably missing?'].map((q) => `<button class="chip" style="text-align:left" data-ask="${esc(q)}">${esc(q)}</button>`).join('')}
      </div></div>
      <div class="card"><div class="card-h"><h3>Printer</h3><button class="btn sm ghost" data-go="printer">Setup</button></div><div class="card-b small">
        <div style="font-weight:600">${esc(pr.name)}${pr.model ? ` · ${esc(pr.model)}` : ''}</div>
        <div class="muted" style="margin-top:4px">${pr.calibrated ? `Calibrated · offset ${fmtInches(pr.offsetX)}" × ${fmtInches(pr.offsetY)}"` : 'Not calibrated yet — print the alignment sheet before using check stock.'}</div>
      </div></div>
    </div>
  </div>`;
  v.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
  v.querySelectorAll('[data-ask]').forEach((b) => (b.onclick = () => go('assistant', encodeURIComponent(b.dataset.ask))));
}
const daysTo = (iso) => Math.round((new Date(iso) - new Date()) / 864e5);
export const statusPill = (s) => `<span class="pill ${s === 'printed' ? 'green' : s === 'void' ? 'red' : s === 'cleared' ? 'blue' : 'amber'}">${s}</span>`;

// ---------- Register ----------
function renderRegister(v) {
  let q = '', acct = 'all';
  const drawList = () => {
    const rows = S.checks.filter((c) => (acct === 'all' || c.accountId === acct) && (!q || `${c.payee} ${c.memo} ${c.number}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => b.number - a.number);
    v.querySelector('#regBody').innerHTML = rows.map((c) => `<tr>
      <td class="num" style="text-align:left">${c.number}</td><td>${fmtDate(c.date)}</td><td>${esc(c.payee)}<div class="xs muted">${esc(c.memo || '')}</div></td>
      <td class="small muted">${esc(getAccount(c.accountId)?.label || '')}</td><td class="num">$${money(c.amount)}</td><td>${statusPill(c.status)}</td>
      <td class="num"><div class="hstack" style="justify-content:flex-end">
        <button class="btn sm" data-reprint="${c.id}" ${c.status === 'void' ? 'disabled' : ''}>${ic('printer')} Reprint</button>
        <button class="btn sm" data-clear="${c.id}" ${c.status !== 'printed' ? 'disabled' : ''}>Cleared</button>
        <button class="btn sm danger" data-void="${c.id}" ${c.status === 'void' ? 'disabled' : ''}>Void</button></div></td></tr>`).join('') || `<tr><td colspan="7" class="empty">No checks match.</td></tr>`;
    const total = rows.filter((r) => r.status !== 'void').reduce((s, r) => s + Number(r.amount), 0);
    v.querySelector('#regTotal').textContent = `${rows.length} checks · $${money(total)} outstanding + cleared`;
    v.querySelectorAll('[data-void]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog('Void this check?', 'The check stays in the register marked VOID and its expense is removed from your books.', 'Void check', true))) return;
      const c = S.checks.find((x) => x.id === b.dataset.void); c.status = 'void';
      S.transactions = S.transactions.filter((t) => t.checkId !== c.id); emit(); drawList(); icons(); toast(`Check ${c.number} voided`);
    }));
    v.querySelectorAll('[data-clear]').forEach((b) => (b.onclick = () => { const c = S.checks.find((x) => x.id === b.dataset.clear); c.status = 'cleared'; emit(); drawList(); icons(); }));
    v.querySelectorAll('[data-reprint]').forEach((b) => (b.onclick = async () => {
      const c = S.checks.find((x) => x.id === b.dataset.reprint); const a = getAccount(c.accountId); const t = getTemplate(c.templateId) || getTemplate(a?.defaultTemplate) || S.templates[0];
      toast('Building PDF…'); await checksPDF([{ tpl: t, ctx: buildContext(a, c), check: c, slot: c.slot || 0 }], { printer: activePrinter(), name: `check-${c.number}.pdf` });
    }));
    icons();
  };
  v.innerHTML = header('Check register', 'Every check you write, void or reprint.', `<button class="btn" id="regCsv">${ic('download')} Export CSV</button><button class="btn primary" onclick="cfGo('write')">${ic('pen-line')} Write a check</button>`) + `
  <div class="card"><div class="card-h"><div class="hstack"><input class="input" id="regQ" placeholder="Search payee, memo or number" style="width:260px"><select class="input" id="regA" style="width:180px">${opt('all', 'All accounts', 'all')}${S.accounts.map((a) => opt(a.id, a.label, '')).join('')}</select></div><span class="small muted" id="regTotal"></span></div>
  <div class="table-wrap"><table class="t"><thead><tr><th>No.</th><th>Date</th><th>Payee / memo</th><th>Account</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead><tbody id="regBody"></tbody></table></div></div>`;
  v.querySelector('#regQ').oninput = (e) => { q = e.target.value; drawList(); };
  v.querySelector('#regA').onchange = (e) => { acct = e.target.value; drawList(); };
  v.querySelector('#regCsv').onclick = () => {
    const rows = [['Number', 'Date', 'Payee', 'Memo', 'Account', 'Amount', 'Status'], ...S.checks.map((c) => [c.number, c.date, c.payee, c.memo, getAccount(c.accountId)?.label, c.amount, c.status])];
    downloadBlob(new Blob([rows.map((r) => r.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' }), 'check-register.csv');
  };
  drawList();
}

// ---------- Templates ----------
function renderTemplates(v) {
  const acct = S.accounts[0];
  v.innerHTML = header('Check designs', 'Business and personal layouts. Every element is editable.', `<button class="btn" onclick="cfGo('scan')">${ic('scan-line')} From a scanned check</button><button class="btn primary" id="tNew">${ic('plus')} New design</button>`) + `
  <div class="grid g3" id="tGrid">${S.templates.map((t) => `<div class="card tpl-card"><div class="thumb" data-edit="${t.id}">${checkThumb(t, S.accounts.find((a) => a.defaultTemplate === t.id) || (t.format === 'personal-3up' ? S.accounts[1] : acct))}</div>
    <div class="meta"><div><div style="font-weight:600">${esc(t.name)}</div><div class="xs muted">${FORMATS[t.format]?.label || 'Custom'} · ${t.w}" × ${t.h}"${t.preprinted ? ' · pre-printed stock' : ''}</div></div>
    <div class="hstack"><button class="btn sm icon" data-dup="${t.id}" aria-label="Duplicate">${ic('copy')}</button><button class="btn sm icon danger" data-del="${t.id}" aria-label="Delete">${ic('trash-2')}</button><button class="btn sm" data-edit="${t.id}">Edit</button></div></div></div>`).join('')}</div>`;
  v.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => go('designer', b.dataset.edit)));
  v.querySelectorAll('[data-dup]').forEach((b) => (b.onclick = () => { const t = clone(getTemplate(b.dataset.dup)); t.id = uid('tpl'); t.name += ' (copy)'; t.elements.forEach((e) => (e.id = uid('el'))); S.templates.push(t); emit(); renderTemplates(v); icons(); }));
  v.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { if (S.templates.length < 2) return toast('Keep at least one design'); if (!(await confirmDialog('Delete design?', 'This cannot be undone.', 'Delete', true))) return; S.templates = S.templates.filter((t) => t.id !== b.dataset.del); emit(); renderTemplates(v); icons(); }));
  v.querySelector('#tNew').onclick = () => modal({ title: 'New check design', body: `<div class="stack"><label class="field"><span>Name</span><input class="input" id="nName" value="My check"></label>
    <label class="field"><span>Starting layout</span><select class="input" id="nKind">${opt('biz', 'Business voucher (8.5" × 3.5")')}${opt('biz3', 'Business 3-per-page')}${opt('per', 'Personal wallet (6" × 2.75")')}${opt('blank', 'Blank canvas (custom size)')}</select></label></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="nOk">Create</button>`,
    onMount: (m, close) => { m.querySelector('#nOk').onclick = () => {
      const k = m.querySelector('#nKind').value, n = m.querySelector('#nName').value || 'My check';
      let t = k === 'per' ? makePersonalTemplate(n) : makeBusinessTemplate(n);
      if (k === 'biz3') { t.format = 'biz-3up'; t.stub.enabled = false; }
      if (k === 'blank') { t.format = 'custom'; t.elements = t.elements.filter((e) => e.kind === 'micr'); t.background.pattern = 'none'; t.border.style = 'none'; t.slots = clone(FORMATS.custom.slots); }
      S.templates.push(t); emit(); close(); go('designer', t.id);
    }; } });
}

// ---------- Accounts ----------
function renderAccounts(v) {
  v.innerHTML = header('Bank accounts', 'Business and personal accounts, with logo, signature and MICR details.', `<button class="btn primary" id="aNew">${ic('plus')} Add account</button>`) + `
  <div class="grid g2">${S.accounts.map((a) => `<div class="card"><div class="card-h"><div class="hstack">${a.logo ? `<img src="${a.logo}" alt="" style="height:30px;max-width:60px;object-fit:contain">` : ''}<div><div style="font-weight:600">${esc(a.label)} <span class="pill ${a.type === 'business' ? 'green' : 'blue'}">${a.type}</span></div><div class="xs muted">${esc(a.ownerName)}</div></div></div><button class="btn sm" data-ed="${a.id}">Edit</button></div>
   <div class="card-b small stack" style="gap:6px"><div class="hstack" style="justify-content:space-between"><span class="muted">Bank</span><span>${esc(a.bankName)}</span></div>
   <div class="hstack" style="justify-content:space-between"><span class="muted">Routing</span><span class="tabular">${esc(a.routing)} ${validRouting(a.routing) ? '<span class="pill green">valid</span>' : '<span class="pill red">check digit fails</span>'}</span></div>
   <div class="hstack" style="justify-content:space-between"><span class="muted">Account</span><span class="tabular">····${esc(String(a.account).slice(-4))}</span></div>
   <div class="hstack" style="justify-content:space-between"><span class="muted">Next check #</span><span class="tabular">${a.nextCheck}</span></div>
   <div class="hstack" style="justify-content:space-between"><span class="muted">Signature</span><span>${a.signature?.mode === 'none' ? 'None' : a.signature?.mode === 'typed' ? `<span style="font-family:'${a.signature.font}';font-size:20px">${esc(a.signature.text)}</span>` : 'Image on file'}</span></div></div></div>`).join('')}</div>`;
  v.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => accountDialog(getAccount(b.dataset.ed), () => { renderAccounts(v); icons(); })));
  v.querySelector('#aNew').onclick = () => accountDialog(null, () => { renderAccounts(v); icons(); });
}
export function accountDialog(existing, after) {
  const a = existing ? clone(existing) : { id: uid('acct'), type: 'business', label: 'New account', ownerName: '', address1: '', address2: '', phone: '', bankName: '', bankAddress: '', routing: '', account: '', fractional: '', nextCheck: 1001, logo: '', signature: { mode: 'none' }, defaultTemplate: S.templates[0].id };
  modal({ title: existing ? 'Edit account' : 'Add account', wide: true,
    body: `<div class="grid g2"><div class="stack">
      <div class="row2"><label class="field"><span>Nickname</span><input class="input" data-k="label"></label><label class="field"><span>Type</span><select class="input" data-k="type">${opt('business', 'Business')}${opt('personal', 'Personal')}</select></label></div>
      <label class="field"><span>Name printed on check</span><input class="input" data-k="ownerName"></label>
      <label class="field"><span>Address line 1</span><input class="input" data-k="address1"></label>
      <div class="row2"><label class="field"><span>City, state ZIP</span><input class="input" data-k="address2"></label><label class="field"><span>Phone</span><input class="input" data-k="phone"></label></div>
      <div class="row2"><label class="field"><span>Default design</span><select class="input" data-k="defaultTemplate">${S.templates.map((t) => opt(t.id, t.name, a.defaultTemplate)).join('')}</select></label><label class="field"><span>Next check number</span><input class="input" data-k="nextCheck" data-type="num" type="number"></label></div>
    </div><div class="stack">
      <label class="field"><span>Bank name</span><input class="input" data-k="bankName"></label>
      <label class="field"><span>Bank city / branch</span><input class="input" data-k="bankAddress"></label>
      <div class="row2"><label class="field"><span>Routing number (9 digits)</span><input class="input mono" data-k="routing" id="aRt" inputmode="numeric" maxlength="9"></label><label class="field"><span>Account number</span><input class="input mono" data-k="account" inputmode="numeric"></label></div>
      <div class="hint" id="aRtMsg"></div>
      <label class="field"><span>Fractional routing (top-right of check, optional)</span><input class="input mono" data-k="fractional" placeholder="e.g. 90-4024/1220"></label>
      <div class="hstack"><button class="btn" id="aLogo">${ic('image')} ${a.logo ? 'Replace logo' : 'Upload logo'}</button><button class="btn" id="aSig">${ic('signature')} Signature</button>${a.logo ? `<img src="${a.logo}" alt="" style="height:32px;max-width:80px;object-fit:contain">` : ''}</div>
    </div></div>`,
    foot: `${existing ? '<button class="btn danger" id="aDel" style="margin-right:auto">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="aSave">Save account</button>`,
    onMount: (m, close) => {
      const chk = () => { const ok = validRouting(a.routing); m.querySelector('#aRt').classList.toggle('bad', !!a.routing && !ok); m.querySelector('#aRtMsg').innerHTML = !a.routing ? 'The routing number is printed between the ⑆ symbols on an existing check.' : ok ? '<span style="color:var(--accent)">Routing number passes the ABA check-digit test.</span>' : '<span style="color:var(--danger)">This routing number fails the ABA check-digit test — double-check it.</span>'; };
      bindInputs(m, a, (k) => { if (k === 'routing') chk(); }); chk();
      m.querySelector('#aLogo').onclick = () => logoDialog((src) => { a.logo = src; toast('Logo added'); }, a.logo);
      m.querySelector('#aSig').onclick = () => signatureDialog(a, (sig) => { a.signature = sig; toast('Signature saved'); });
      m.querySelector('#aSave').onclick = () => { const i = S.accounts.findIndex((x) => x.id === a.id); if (i >= 0) S.accounts[i] = a; else S.accounts.push(a); emit(); close(); after?.(); toast('Account saved'); };
      m.querySelector('#aDel')?.addEventListener('click', async () => { if (S.accounts.length < 2) return toast('Keep at least one account'); if (!(await confirmDialog('Delete account?', 'Checks already written stay in the register.', 'Delete', true))) return; S.accounts = S.accounts.filter((x) => x.id !== a.id); emit(); close(); after?.(); });
    } });
}

// ---------- Printer ----------
const PRINTER_HINTS = [
  { re: /troy|micr/i, type: 'micr-laser', tip: 'Dedicated MICR laser printer — ready for bank-readable checks with its MICR toner.' },
  { re: /laserjet|laser|brother hl|brother mfc-l|lexmark|xerox|ricoh|kyocera|canon (imageclass|i-sensys)|samsung/i, type: 'laser', tip: 'Laser printer. For bank-readable checks, install a MICR toner cartridge made for this model.' },
  { re: /officejet|deskjet|envy|pixma|maxify|epson|workforce|ecotank|inkjet|brother mfc-j/i, type: 'inkjet', tip: 'Inkjet printer. Use magnetic MICR ink cartridges for the MICR line; regular ink may be rejected by bank sorters.' },
];
export function classifyPrinter(model) { const h = PRINTER_HINTS.find((x) => x.re.test(model || '')); return h || { type: 'unknown', tip: 'Enter your printer model to get MICR ink / toner guidance.' }; }
function detectEnv() {
  const ua = navigator.userAgent; const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'Browser';
  const nativeBridge = !!(window.Capacitor?.Plugins?.CheckPrinter);
  return { os, br, nativeBridge };
}
function renderPrinter(v) {
  const env = detectEnv(); const p = activePrinter(); const tpl = S.templates[0];
  const meas = { ax: '', ay: '', bx: '', by: '' };
  const drawP = () => {
    const pr = activePrinter(); const hint = classifyPrinter(pr.model);
    v.innerHTML = header('Printer setup', 'Line checks up exactly: detect your printer, then calibrate offset and scale.', `<button class="btn" id="pAdd">${ic('plus')} Add printer</button>`) + `
    <div class="split"><div class="stack">
      <div class="card"><div class="card-h"><h3>1 · Detect printer</h3><select class="input" id="pSel" style="width:220px">${S.printers.map((x) => opt(x.id, x.name, pr.id)).join('')}</select></div><div class="card-b stack">
        <div class="banner info">${ic('monitor-smartphone')}<div>Detected <strong>${env.os}</strong> · <strong>${env.br}</strong>. ${env.nativeBridge ? 'The native app can read the selected AirPrint / system printer name automatically.' : 'Web browsers do not reveal which printer is selected, so pick or type your model below. The native iPhone/iPad build reads the AirPrint printer name and applies its saved calibration automatically.'}</div></div>
        <div class="row2"><label class="field"><span>Profile name</span><input class="input" data-k="name"></label><label class="field"><span>Printer make & model</span><input class="input" data-k="model" list="pModels" placeholder="e.g. HP LaserJet Pro M404n"></label></div>
        ${env.nativeBridge ? `<button class="btn" id="pNative">${ic('printer-check')} Choose AirPrint printer &amp; detect model</button>` : ''}
        <datalist id="pModels">${['HP LaserJet Pro M404n', 'HP OfficeJet Pro 9015e', 'Brother HL-L2350DW', 'Brother MFC-J4335DW', 'Canon PIXMA TR8620', 'Canon imageCLASS MF445dw', 'Epson EcoTank ET-2850', 'Epson WorkForce WF-7840', 'Troy M507 MICR', 'Lexmark B2236dw'].map((x) => `<option value="${x}">`).join('')}</datalist>
        <div class="banner ${hint.type === 'unknown' ? 'warn' : 'ok'}">${ic(hint.type === 'unknown' ? 'circle-help' : 'circle-check')}<div><strong>${{ 'micr-laser': 'MICR laser', laser: 'Laser', inkjet: 'Inkjet', unknown: 'Unknown type' }[hint.type]}</strong> — ${hint.tip}</div></div>
      </div></div>
      <div class="card"><div class="card-h"><h3>2 · Print the alignment sheet</h3></div><div class="card-b stack">
        <p class="small muted" style="margin:0">Print on plain paper at <strong>100% / Actual size</strong> with margins set to <strong>None</strong>. It has rulers on two edges and two crosshairs at known positions.</p>
        <div class="hstack"><button class="btn primary" id="pCal">${ic('download')} Download alignment sheet (PDF)</button><button class="btn" id="pTest">${ic('file-check')} Test check on plain paper</button></div>
      </div></div>
      <div class="card"><div class="card-h"><h3>3 · Enter what you measured</h3></div><div class="card-b stack">
        <p class="small muted" style="margin:0">Measure from the left and top paper edges to the center of each crosshair. Decimals or fractions (1 1/16) both work.</p>
        <div class="row"><label class="field"><span>A from left (target 1")</span><input class="input mono" id="mAx" placeholder="1"></label><label class="field"><span>A from top (target 1")</span><input class="input mono" id="mAy" placeholder="1"></label>
        <label class="field"><span>B from left (target 7.5")</span><input class="input mono" id="mBx" placeholder="7 1/2"></label><label class="field"><span>B from top (target 10")</span><input class="input mono" id="mBy" placeholder="10"></label></div>
        <div class="hstack"><button class="btn primary" id="pApply">Calculate & save calibration</button><span class="hint" id="pMsg"></span></div>
      </div></div>
    </div><div class="stack">
      <div class="card"><div class="card-h"><h3>Current calibration</h3>${pr.calibrated ? '<span class="pill green">Calibrated</span>' : '<span class="pill amber">Not calibrated</span>'}</div><div class="card-b stack">
        <div class="row2"><label class="field"><span>Horizontal offset (in)</span><input class="input mono" data-k="offsetX" data-type="num" type="number" step="0.0156"></label><label class="field"><span>Vertical offset (in)</span><input class="input mono" data-k="offsetY" data-type="num" type="number" step="0.0156"></label></div>
        <div class="row2"><label class="field"><span>Horizontal scale</span><input class="input mono" data-k="scaleX" data-type="num" type="number" step="0.001"></label><label class="field"><span>Vertical scale</span><input class="input mono" data-k="scaleY" data-type="num" type="number" step="0.001"></label></div>
        <div><div class="lbl" style="margin-bottom:6px">Nudge by 1/64"</div><div class="hstack">${[['left', -1, 0, 'arrow-left'], ['right', 1, 0, 'arrow-right'], ['up', 0, -1, 'arrow-up'], ['down', 0, 1, 'arrow-down']].map(([n, dx, dy, i]) => `<button class="btn sm icon" data-nx="${dx}" data-ny="${dy}" aria-label="Ink lands too far ${n}">${ic(i)}</button>`).join('')}<span class="hint">Positive offset = printer prints right / low; we shift the opposite way.</span></div></div>
        <button class="btn sm" id="pReset" style="width:max-content">Reset to zero</button>
      </div></div>
      <div class="card"><div class="card-h"><h3>Check stock tips</h3></div><div class="card-b small stack" style="gap:8px">
        <div>• Feed blank check stock face-up, top edge first, unless your printer says otherwise.</div><div>• Turn off "Fit to page" / "Scale to fit" every time.</div>
        <div>• MICR line must sit in the bottom 5/8" clear band; CheckForge places it to ANSI X9.13 / E-13B spacing (8 characters per inch).</div>
        <div>• For bank-readable checks use MICR toner (laser) or MICR ink (inkjet).</div></div></div>
    </div></div>`;
    bindInputs(v, pr, (k) => { emit(); if (k === 'model') { pr.type = classifyPrinter(pr.model).type; drawP(); icons(); } });
    v.querySelector('#pNative')?.addEventListener('click', async () => {
      try { const r = await window.Capacitor.Plugins.CheckPrinter.pickPrinter(); pr.name = r.name || pr.name; pr.model = r.makeAndModel || r.name || ''; pr.type = classifyPrinter(pr.model).type; emit(); drawP(); icons(); toast('Detected ' + (pr.model || pr.name)); }
      catch (e) { toast('No printer selected'); }
    });
    v.querySelector('#pSel').onchange = (e) => { S.activePrinterId = e.target.value; emit(); drawP(); icons(); };
    v.querySelector('#pAdd').onclick = () => { const n = { id: uid('prn'), name: 'Printer ' + (S.printers.length + 1), model: '', type: 'unknown', offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, calibrated: false }; S.printers.push(n); S.activePrinterId = n.id; emit(); drawP(); icons(); };
    v.querySelector('#pCal').onclick = async () => { toast('Building alignment sheet…'); await calibrationPDF(tpl, 0); };
    v.querySelector('#pTest').onclick = async () => { const a = S.accounts[0]; toast('Building test check…'); await checksPDF([{ tpl: getTemplate(a.defaultTemplate) || tpl, ctx: buildContext(a, { number: a.nextCheck, date: new Date().toISOString().slice(0, 10), payee: 'ALIGNMENT TEST — VOID', amount: 0, memo: 'Print on plain paper' }), check: {}, slot: 0 }], { printer: pr, name: 'alignment-test-check.pdf' }); };
    v.querySelectorAll('[data-nx]').forEach((b) => (b.onclick = () => { pr.offsetX = +(pr.offsetX + Number(b.dataset.nx) / 64).toFixed(4); pr.offsetY = +(pr.offsetY + Number(b.dataset.ny) / 64).toFixed(4); pr.calibrated = true; emit(); drawP(); icons(); }));
    v.querySelector('#pReset').onclick = () => { Object.assign(pr, { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, calibrated: false }); emit(); drawP(); icons(); };
    ['ax', 'ay', 'bx', 'by'].forEach((k) => { const i = v.querySelector('#m' + k[0].toUpperCase() + k[1]); i.value = meas[k]; i.oninput = () => (meas[k] = i.value); });
    v.querySelector('#pApply').onclick = () => {
      const [ax, ay, bx, by] = ['ax', 'ay', 'bx', 'by'].map((k) => parseInches(meas[k]));
      if ([ax, ay, bx, by].some((n) => !isFinite(n))) { v.querySelector('#pMsg').textContent = 'Enter all four measurements.'; return; }
      const sx = (bx - ax) / 6.5, sy = (by - ay) / 9;
      if (sx < 0.9 || sx > 1.1 || sy < 0.9 || sy > 1.1) { v.querySelector('#pMsg').textContent = 'Those numbers imply >10% scaling — was "Fit to page" on?'; return; }
      Object.assign(pr, { scaleX: +sx.toFixed(4), scaleY: +sy.toFixed(4), offsetX: +(ax - 1 * sx).toFixed(4), offsetY: +(ay - 1 * sy).toFixed(4), calibrated: true });
      emit(); drawP(); icons(); toast('Calibration saved — future PDFs are corrected automatically');
    };
  };
  drawP();
}

// ---------- Data ----------
function renderData(v) {
  const remote = API.base && API.base.indexOf('__PORT') !== 0;
  v.innerHTML = header('Data & backup', 'Your workspace: accounts, designs, checks, books and settings.') + `
  <div class="grid g2"><div class="card"><div class="card-h"><h3>Backup</h3></div><div class="card-b stack">
    <div class="banner ${remote ? 'ok' : 'warn'}">${ic(remote ? 'cloud' : 'triangle-alert')}<div>${remote ? 'Changes save automatically to this device\'s workspace on the CheckForge server.' : 'Running without a server — download a backup before closing this tab.'}</div></div>
    <div class="hstack"><button class="btn primary" id="dExp">${ic('download')} Download backup (.checkforge)</button><label class="btn">${ic('upload')} Restore backup<input type="file" accept=".checkforge,.json,application/json" hidden id="dImp"></label></div>
    <p class="hint">Backups include logos, signatures and scanned templates. Keep them somewhere private — they contain bank account numbers.</p>
  </div></div>
  <div class="card"><div class="card-h"><h3>Fonts & licensing</h3></div><div class="card-b small stack" style="gap:8px">
    <div>MICR line uses <strong>GnuMICR</strong> (E-13B), GPL-licensed by Eric Sandeen — license and source are bundled in <code>fonts/</code>. Before selling the app, license a commercial E-13B font for embedding.</div>
    <div>Check text fonts are SIL Open Font License families (Franklin, Baskerville, Garamond, Playfair, Cinzel, Courier Prime, script signatures).</div></div></div></div>`;
  v.querySelector('#dExp').onclick = () => downloadBlob(new Blob([JSON.stringify(serialize())], { type: 'application/json' }), `checkforge-${new Date().toISOString().slice(0, 10)}.checkforge`);
  v.querySelector('#dImp').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { applyWorkspace(JSON.parse(await f.text())); emit('import'); toast('Backup restored'); } catch (err) { toast(err.message); } };
}

// ---------- boot ----------
(async function boot() {
  document.getElementById('menuBtn').onclick = () => document.getElementById('side').classList.toggle('open');
  const h = (location.hash || '').slice(1); if (h) { const [r, p] = h.split('/'); route = r; param = p || null; }
  await injectFontFaces();
  (await restoreNative()) || (await restoreRemote());
  S.dirty = false;
  draw();
})();
