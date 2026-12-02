import { S, subscribe, emit, API, restoreRemote, restoreNative, serialize, applyWorkspace, getAccount, getTemplate, activePrinter, FORMATS, makeBusinessTemplate, makePersonalTemplate, checkingAccounts, kindOf, ACCOUNT_KINDS, SCHEDULE_C, catById, newDraft } from './state.js';
import { injectFontFaces } from './fonts.js';
import { renderCheck, buildContext } from './render.js';
import { esc, money, uid, clone, validRouting, fmtDate, downloadBlob, readFileAsDataURL, parseInches, fmtInches } from './util.js';
import { icons, ic, toast, modal, confirmDialog, opt, bindInputs } from './ui.js';
import { logoDialog, signatureDialog } from './imagetools.js';
import { calibrationPDF, checksPDF } from './pdf.js';
import { yearSummary, taxEstimate, monthly, arSummary, vendors1099, EST_DUE, NEC_DUE, accountBalance, accountActivity, balanceSheet } from './ledger.js';
import { renderWrite } from './write.js';
import { renderDesigner } from './designer.js';
import { renderScan } from './scan.js';
import { renderTransactions, renderInvoices, renderContacts, renderReports } from './books.js';
import { renderTax, renderAssistant } from './tax.js';
import { renderACH } from './ach.js';
import { AUTH, apiFetch, detectServer, authRequest, signOut, deleteAccount } from './auth.js';
import { setApiFetch, startFresh } from './state.js';
import { PLAN, isPro, loadPlan, onPlanChange, allow, adSlot, usage, buyPro, setTestPlan, restorePurchases, manageSubscription, isOwner, ownerUnlock } from './plan.js';
setApiFetch(apiFetch);

{ const y = document.getElementById('sfYear'); if (y) y.textContent = new Date().getFullYear(); }
API.base = (window.CF_API || '').replace(/\/$/, '');

const NAV = [
  ['', [['dashboard', 'layout-dashboard', 'Dashboard'], ['accounts', 'wallet', 'Accounts']]],
  ['Payments', [['write', 'pen-line', 'Write a check'], ['ach', 'send', 'ACH payments'], ['register', 'list-checks', 'Check register'], ['templates', 'layout-template', 'Check designs'], ['scan', 'scan-line', 'Scan a check']]],
  ['Books', [['transactions', 'arrow-left-right', 'Transactions'], ['invoices', 'file-text', 'Invoices'], ['contacts', 'users', 'Vendors & customers'], ['reports', 'chart-column', 'Reports']]],
  ['Taxes', [['tax', 'landmark', 'Tax center'], ['assistant', 'sparkles', 'AI tax assistant']]],
  ['Setup', [['printer', 'printer', 'Printer setup'], ['data', 'hard-drive', 'Data & backup'], ['pro', 'sparkles', 'Plans & Pro'], ['about', 'info', 'About']]],
];

let route = 'dashboard', param = null, cleanup = null;
// In-app screen history so Back always returns to the prior CheckForge screen.
const backStack = [];
const pushPrev = () => { const top = backStack[backStack.length - 1]; if (!top || top.r !== route || top.p !== param) backStack.push({ r: route, p: param }); if (backStack.length > 50) backStack.shift(); };
export function go(r, p = null) { if (r === route && p === param) return draw(); pushPrev(); route = r; param = p; try { location.hash = p ? `${r}/${p}` : r; } catch (e) {} draw(); }
export function back() {
  const prev = backStack.pop();
  if (!prev) return false;
  route = prev.r; param = prev.p;
  try { history.replaceState(null, '', '#' + (prev.p ? `${prev.r}/${prev.p}` : prev.r)); } catch (e) {}
  draw(); return true;
}
window.cfGo = go;
window.cfBack = back;
window.addEventListener('hashchange', () => { const [r, p] = (location.hash || '').slice(1).split('/'); if (r && (r !== route || (p || null) !== param)) { const prev = backStack[backStack.length - 1]; if (prev && prev.r === r && prev.p === (p || null)) backStack.pop(); else pushPrev(); route = r; param = p || null; draw(); } });
// Android hardware/gesture Back: go to the prior CheckForge screen; exit only when there is none.
try {
  const AppPlugin = window.Capacitor?.Plugins?.App;
  AppPlugin?.addListener?.('backButton', () => { const sideEl = document.getElementById('side'); if (sideEl?.classList.contains('open')) return sideEl.classList.remove('open'); if (!back()) AppPlugin.exitApp?.(); });
} catch (e) {}

function drawNav() {
  document.getElementById('nav').innerHTML = NAV.map(([g, items]) => `${g ? `<div class="nav-group">${g}</div>` : ''}${items.map(([r, i, l]) => `<a href="#${r}" data-r="${r}" class="${route === r || (route === 'designer' && r === 'templates') ? 'active' : ''}">${ic(i)}<span>${l}</span></a>`).join('')}`).join('');
  document.querySelectorAll('#nav a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); document.getElementById('side').classList.remove('open'); go(a.dataset.r); }));
}
function drawSave() {
  const el = document.getElementById('saveState');
  const remote = API.remote;
  const badge = PLAN.loaded && API.remote ? (isPro() ? `<span class="plan-badge pro">${ic(isOwner() ? 'crown' : 'sparkles')} ${isOwner() ? 'Owner' : 'Pro'}</span>` : `<button class="plan-badge free" data-go-pro>${ic('sparkles')} Upgrade to Pro</button>`) : '';
  el.innerHTML = badge + (remote ? `<span class="save-dot ${S.dirty ? 'pending' : ''}"></span>${S.dirty ? 'Saving…' : 'All changes saved'}` : `<span class="save-dot pending"></span>Local session — back up from Data & backup`);
  el.querySelector('[data-go-pro]')?.addEventListener('click', () => go('pro'));
  icons();
}

function draw() {
  cleanup?.(); cleanup = null;
  drawNav();
  const v = document.getElementById('view');
  const views = { dashboard: renderDashboard, write: renderWrite, register: renderRegister, templates: renderTemplates, designer: renderDesigner, scan: renderScan,
    transactions: renderTransactions, invoices: renderInvoices, contacts: renderContacts, reports: renderReports, tax: renderTax, assistant: renderAssistant,
    accounts: renderAccounts, ach: renderACH, printer: renderPrinter, data: renderData, about: renderAbout, pro: renderPro };
  const fn = views[route] || renderDashboard;
  v.innerHTML = '';
  cleanup = fn(v, param) || null;
  const ad = adSlot(views[route] ? route : 'dashboard'); if (ad) v.insertAdjacentHTML('beforeend', ad);
  v.querySelectorAll('[data-go-pro]').forEach((b) => b.addEventListener('click', () => go('pro')));
  icons(); drawSave();
  v.scrollTop = 0; window.scrollTo(0, 0);
}
subscribe((reason) => { drawSave(); if (reason === 'import') draw(); });
onPlanChange(() => { drawSave(); if (['pro', 'ach'].includes(route)) draw(); else document.querySelectorAll('.ad-slot').forEach((el) => isPro() && el.remove()); });

// ---------- shared bits ----------
export function header(title, sub, actions = '') {
  const backBtn = backStack.length ? `<button class="btn ghost sm icon back-btn" onclick="cfBack()" aria-label="Back to previous screen">${ic('arrow-left')}</button>` : '';
  return `<div class="topbar"><div class="hstack" style="align-items:flex-start;gap:8px">${backBtn}<div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div></div><div class="actions">${actions}</div></div>`;
}
export function checkThumb(tpl, account, data = {}) {
  const ctx = buildContext(account || checkingAccounts()[0], { number: account?.nextCheck || 1001, date: new Date().toISOString().slice(0, 10), payee: 'Sample Payee Inc.', amount: 1250.0, memo: 'Invoice 1024', ...data });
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
      <div class="card"><div class="card-h"><h3>Accounts</h3><div class="hstack"><button class="btn sm ghost" data-go="accounts">View all</button><button class="btn sm" id="dAddAcct">${ic('plus')} Add</button></div></div><div class="card-b stack" style="gap:9px">
        ${S.accounts.slice(0, 6).map((a) => { const b = accountBalance(a); const k = kindOf(a); return `<button class="hstack acct-row" data-acct="${a.id}"><span class="acct-ic sm" style="background:${a.color || '#55606b'}">${ic(k.icon)}</span><span class="small" style="flex:1;text-align:left">${esc(a.label)}<span class="xs muted"> · ${k.name}</span></span><span class="small tabular" style="font-weight:600">${k.liability ? 'owe ' : ''}${b < 0 ? '−' : ''}$${money(Math.abs(b))}</span></button>`; }).join('')}
        ${S.accounts.length > 6 ? `<div class="xs muted">+ ${S.accounts.length - 6} more</div>` : ''}
      </div></div>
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
  v.querySelectorAll('[data-acct]').forEach((b) => (b.onclick = () => go('transactions', b.dataset.acct)));
  v.querySelector('#dAddAcct').onclick = () => addAccountPicker(() => { renderDashboard(v); icons(); });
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
  <div class="card"><div class="card-h"><div class="hstack"><input class="input" id="regQ" placeholder="Search payee, memo or number" style="width:260px"><select class="input" id="regA" style="width:180px">${opt('all', 'All accounts', 'all')}${checkingAccounts().map((a) => opt(a.id, a.label, '')).join('')}</select></div><span class="small muted" id="regTotal"></span></div>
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
  const acct = checkingAccounts()[0];
  v.innerHTML = header('Check designs', 'Business and personal layouts. Every element is editable.', `<button class="btn" onclick="cfGo('scan')">${ic('scan-line')} From a scanned check</button><button class="btn primary" id="tNew">${ic('plus')} New design</button>`) + `
  <div class="grid g3" id="tGrid">${S.templates.map((t) => `<div class="card tpl-card"><div class="thumb" data-edit="${t.id}">${checkThumb(t, checkingAccounts().find((a) => a.defaultTemplate === t.id) || (t.format === 'personal-3up' ? checkingAccounts()[1] : acct))}</div>
    <div class="meta"><div><div style="font-weight:600">${esc(t.name)}</div><div class="xs muted">${FORMATS[t.format]?.label || 'Custom'} · ${t.w}" × ${t.h}"${t.preprinted ? ' · pre-printed stock' : ''}</div></div>
    <div class="hstack"><button class="btn sm icon" data-dup="${t.id}" aria-label="Duplicate">${ic('copy')}</button><button class="btn sm icon danger" data-del="${t.id}" aria-label="Delete">${ic('trash-2')}</button><button class="btn sm" data-edit="${t.id}">Edit</button></div></div></div>`).join('')}</div>`;
  v.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => go('designer', b.dataset.edit)));
  v.querySelectorAll('[data-dup]').forEach((b) => (b.onclick = () => { if (!allow('designs')) return; const t = clone(getTemplate(b.dataset.dup)); t.custom = true; t.id = uid('tpl'); t.name += ' (copy)'; t.elements.forEach((e) => (e.id = uid('el'))); S.templates.push(t); emit(); renderTemplates(v); icons(); }));
  v.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { if (S.templates.length < 2) return toast('Keep at least one design'); if (!(await confirmDialog('Delete design?', 'This cannot be undone.', 'Delete', true))) return; S.templates = S.templates.filter((t) => t.id !== b.dataset.del); emit(); renderTemplates(v); icons(); }));
  v.querySelector('#tNew').onclick = () => allow('designs') && modal({ title: 'New check design', body: `<div class="stack"><label class="field"><span>Name</span><input class="input" id="nName" value="My check"></label>
    <label class="field"><span>Starting layout</span><select class="input" id="nKind">${opt('biz', 'Business voucher (8.5" × 3.5")')}${opt('biz3', 'Business 3-per-page')}${opt('per', 'Personal wallet (6" × 2.75")')}${opt('blank', 'Blank canvas (custom size)')}</select></label></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="nOk">Create</button>`,
    onMount: (m, close) => { m.querySelector('#nOk').onclick = () => {
      const k = m.querySelector('#nKind').value, n = m.querySelector('#nName').value || 'My check';
      let t = k === 'per' ? makePersonalTemplate(n) : makeBusinessTemplate(n);
      if (k === 'biz3') { t.format = 'biz-3up'; t.stub.enabled = false; }
      if (k === 'blank') { t.format = 'custom'; t.elements = t.elements.filter((e) => e.kind === 'micr'); t.background.pattern = 'none'; t.border.style = 'none'; t.slots = clone(FORMATS.custom.slots); }
      t.custom = true; S.templates.push(t); emit(); close(); go('designer', t.id);
    }; } });
}

// ---------- Accounts ----------
function renderAccounts(v, param) {
  let tab = param === 'categories' ? 'categories' : 'accounts';
  const redraw = () => { renderAccounts(v, tab); icons(); };
  v.innerHTML = header('Accounts', 'Every place your money lives — checking, savings, credit cards, cash and loans — plus the categories your books use.',
    `<button class="btn" id="aXfer">${ic('arrow-left-right')} Transfer</button><button class="btn primary" id="aNew">${ic('plus')} Add account</button>`) + `
  <div class="seg" style="margin-bottom:16px" role="tablist"><button data-tab="accounts" class="${tab === 'accounts' ? 'on' : ''}">Accounts</button><button data-tab="categories" class="${tab === 'categories' ? 'on' : ''}">Categories (chart of accounts)</button></div>
  <div id="aBody"></div>`;
  v.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; try { history.replaceState(null, '', '#accounts' + (tab === 'categories' ? '/categories' : '')); } catch (e) {} redraw(); }));
  v.querySelector('#aNew').onclick = () => (tab === 'categories' ? categoryDialog(null, redraw) : addAccountPicker(redraw));
  v.querySelector('#aNew').innerHTML = `${ic('plus')} ${tab === 'categories' ? 'Add category' : 'Add account'}`;
  v.querySelector('#aXfer').onclick = () => transferDialog(redraw);
  const body = v.querySelector('#aBody');
  if (tab === 'categories') return drawCategories(body, redraw);
  const bs = balanceSheet();
  const groups = [...new Set(ACCOUNT_KINDS.map((k) => k.group))];
  body.innerHTML = `
  <div class="grid g4" style="margin-bottom:16px">
    <div class="card kpi"><div class="label">Cash & bank</div><div class="value">$${money(bs.cash)}</div><div class="delta">Checking, savings and cash</div></div>
    <div class="card kpi"><div class="label">Credit cards owed</div><div class="value">$${money(bs.cards)}</div><div class="delta">Current card balances</div></div>
    <div class="card kpi"><div class="label">Loans owed</div><div class="value">$${money(bs.loans)}</div><div class="delta">Loans & lines of credit</div></div>
    <div class="card kpi"><div class="label">Net position</div><div class="value" style="color:${bs.net < 0 ? 'var(--danger)' : 'inherit'}">${bs.net < 0 ? '−' : ''}$${money(Math.abs(bs.net))}</div><div class="delta">What you have minus what you owe</div></div>
  </div>
  <div class="card" style="margin-bottom:16px"><div class="card-b hstack" style="gap:8px"><span class="small muted" style="margin-right:4px">Quick add:</span>${ACCOUNT_KINDS.map((k) => `<button class="chip" data-add="${k.id}">${ic(k.icon)} ${k.name}</button>`).join('')}</div></div>
  ${groups.map((g) => { const list = S.accounts.filter((a) => kindOf(a).group === g); if (!list.length) return ''; return `
    <h2 class="section-title">${esc(g)} <span class="muted small">(${list.length})</span></h2>
    <div class="grid g2" style="margin-bottom:18px">${list.map(accountCard).join('')}</div>`; }).join('')}
  ${(S.transfers || []).length ? `<h2 class="section-title">Recent transfers</h2><div class="card"><div class="table-wrap"><table class="t"><thead><tr><th>Date</th><th>From</th><th>To</th><th>Memo</th><th class="num">Amount</th><th></th></tr></thead><tbody>
    ${[...S.transfers].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12).map((x) => `<tr><td>${fmtDate(x.date)}</td><td>${esc(getAccount(x.fromId)?.label || '—')}</td><td>${esc(getAccount(x.toId)?.label || '—')}</td><td class="small muted">${esc(x.memo || '')}</td><td class="num">$${money(x.amount)}</td><td><button class="btn sm ghost" data-xdel="${x.id}" aria-label="Delete transfer">${ic('trash-2')}</button></td></tr>`).join('')}
    </tbody></table></div></div>` : ''}`;
  body.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => accountDialog(null, redraw, b.dataset.add)));
  body.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => accountDialog(getAccount(b.dataset.ed), redraw)));
  body.querySelectorAll('[data-tx]').forEach((b) => (b.onclick = () => go('transactions', b.dataset.tx)));
  body.querySelectorAll('[data-wc]').forEach((b) => (b.onclick = () => { S.draft = newDraft(b.dataset.wc); go('write'); }));
  body.querySelectorAll('[data-xdel]').forEach((b) => (b.onclick = async () => { if (!(await confirmDialog('Delete transfer?', 'Both account balances will be recalculated.', 'Delete', true))) return; S.transfers = S.transfers.filter((x) => x.id !== b.dataset.xdel); emit(); redraw(); }));
}
function accountCard(a) {
  const k = kindOf(a); const bal = accountBalance(a); const act = accountActivity(a);
  const row = (l, r) => `<div class="hstack" style="justify-content:space-between"><span class="muted">${l}</span><span>${r}</span></div>`;
  const last4 = a.account ? `····${esc(String(a.account).slice(-4))}` : '';
  let extra = '';
  if (k.id === 'checking') extra = row('Routing', `<span class="tabular">${esc(a.routing || '—')} ${a.routing ? (validRouting(a.routing) ? '<span class="pill green">valid</span>' : '<span class="pill red">check digit fails</span>') : ''}</span>`) + row('Next check #', `<span class="tabular">${a.nextCheck}</span>`) + row('Signature', a.signature?.mode === 'none' || !a.signature ? 'None' : a.signature.mode === 'typed' ? `<span style="font-family:'${a.signature.font}';font-size:20px">${esc(a.signature.text)}</span>` : 'Image on file');
  if (k.id === 'credit' && +a.creditLimit) { const pct = Math.max(0, Math.min(100, (bal / a.creditLimit) * 100)); extra = row('Credit limit', `$${money(a.creditLimit)}`) + row('Available', `$${money(Math.max(0, a.creditLimit - bal))}`) + `<div class="meter" aria-label="Credit used"><i style="width:${pct}%;background:${pct > 70 ? 'var(--warn)' : 'var(--accent)'}"></i></div>`; }
  if (k.id === 'loan' && +a.rate) extra = row('Interest rate', `${a.rate}%`);
  return `<div class="card"><div class="card-h"><div class="hstack" style="flex-wrap:nowrap;min-width:0">${a.logo ? `<img src="${a.logo}" alt="" style="height:30px;max-width:60px;object-fit:contain">` : `<span class="acct-ic" style="background:${a.color || '#55606b'}">${ic(k.icon)}</span>`}
    <div style="min-width:0"><div style="font-weight:600">${esc(a.label)} <span class="pill">${esc(k.name)}</span> <span class="pill ${a.type === 'business' ? 'green' : 'blue'}">${a.type || 'business'}</span></div><div class="xs muted">${esc(a.bankName || a.ownerName || '')} ${last4}</div></div></div>
    <button class="btn sm" data-ed="${a.id}">Edit</button></div>
    <div class="card-b small stack" style="gap:6px">
      <div class="hstack" style="justify-content:space-between;align-items:baseline"><span class="muted">${k.liability ? 'Balance owed' : 'Balance'}</span><span class="acct-bal">${bal < 0 ? '−' : ''}$${money(Math.abs(bal))}</span></div>
      ${a.openingBalance === undefined ? `<div class="hint" style="margin:0">${ic('info')} Set this account's opening balance so the balance matches your bank. <button class="btn sm ghost" data-ed="${a.id}" style="padding:0 4px">Set it</button></div>` : ''}
      ${row('Activity', `${act.n} entries · in $${money(act.inflow)} · out $${money(act.outflow)}`)}
      ${extra}
      <div class="hstack" style="margin-top:6px"><button class="btn sm" data-tx="${a.id}">${ic('list')} Transactions</button>${k.checks ? `<button class="btn sm" data-wc="${a.id}">${ic('pen-line')} Write a check</button>` : ''}</div>
    </div></div>`;
}
function addAccountPicker(after) {
  const close = modal({ title: 'Add an account', body: `<p class="muted small" style="margin-top:0">What kind of account is it?</p><div class="grid g2">${ACCOUNT_KINDS.map((k) => `<button class="card kind-pick" data-k="${k.id}">${ic(k.icon)}<div><div style="font-weight:600">${k.name}</div><div class="xs muted">${{ checking: 'Write and print checks from it', savings: 'Reserves and tax set-asides', credit: 'Track charges and what you owe', cash: 'Petty cash or a cash drawer', loan: 'SBA loans, equipment loans, credit lines' }[k.id]}</div></div></button>`).join('')}</div>`,
    onMount: (m) => m.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { close(); accountDialog(null, after, b.dataset.k); })) });
}
export function accountDialog(existing, after, kind = 'checking') {
  if (!existing && kind === 'checking' && !allow('accounts')) return;
  const yr = new Date().getFullYear();
  const a = existing ? clone(existing) : { id: uid('acct'), kind, type: 'business', label: '', ownerName: S.tax.businessName || '', address1: '', address2: '', phone: '', bankName: '', bankAddress: '', routing: '', account: '', fractional: '', nextCheck: 1001, logo: '', signature: { mode: 'none' }, defaultTemplate: S.templates[0].id, openingBalance: 0, openingDate: `${yr}-01-01`, creditLimit: 0, rate: 0, color: '#1f6f5c' };
  if (!a.kind) a.kind = 'checking';
  const only = (kinds) => `data-only="${kinds}"`;
  modal({ title: existing ? `Edit ${a.label || 'account'}` : 'Add account', wide: true,
    body: `<div class="grid g2"><div class="stack">
      <div class="row2"><label class="field"><span>Account type</span><select class="input" data-k="kind" id="aKind">${ACCOUNT_KINDS.map((k) => opt(k.id, k.name, a.kind)).join('')}</select></label><label class="field"><span>Business or personal</span><select class="input" data-k="type">${opt('business', 'Business', a.type)}${opt('personal', 'Personal', a.type)}</select></label></div>
      <label class="field"><span>Nickname</span><input class="input" data-k="label" placeholder="e.g. Operating, Business Visa, Petty cash"></label>
      <div class="row2"><label class="field"><span id="aBalLbl">Opening balance ($)</span><input class="input mono" data-k="openingBalance" data-type="num" type="number" step="0.01"></label><label class="field"><span>As of</span><input class="input" data-k="openingDate" type="date"></label></div>
      <div class="hint" id="aBalHint"></div>
      <div ${only('credit')}><label class="field"><span>Credit limit ($)</span><input class="input mono" data-k="creditLimit" data-type="num" type="number" step="0.01"></label></div>
      <div ${only('loan')}><label class="field"><span>Interest rate (%)</span><input class="input mono" data-k="rate" data-type="num" type="number" step="0.01"></label></div>
      <div ${only('checking')} class="stack">
        <label class="field"><span>Name printed on check</span><input class="input" data-k="ownerName"></label>
        <label class="field"><span>Address line 1</span><input class="input" data-k="address1"></label>
        <div class="row2"><label class="field"><span>City, state ZIP</span><input class="input" data-k="address2"></label><label class="field"><span>Phone</span><input class="input" data-k="phone"></label></div>
        <div class="row2"><label class="field"><span>Default design</span><select class="input" data-k="defaultTemplate">${S.templates.map((t) => opt(t.id, t.name, a.defaultTemplate)).join('')}</select></label><label class="field"><span>Next check number</span><input class="input" data-k="nextCheck" data-type="num" type="number"></label></div>
      </div>
    </div><div class="stack">
      <label class="field"><span id="aInstLbl">Bank name</span><input class="input" data-k="bankName"></label>
      <label class="field"><span id="aNumLbl">Account number</span><input class="input mono" data-k="account" inputmode="numeric"></label>
      <div ${only('checking')} class="stack">
        <label class="field"><span>Bank city / branch</span><input class="input" data-k="bankAddress"></label>
        <label class="field"><span>Routing number (9 digits)</span><input class="input mono" data-k="routing" id="aRt" inputmode="numeric" maxlength="9"></label>
        <div class="hint" id="aRtMsg"></div>
        <label class="field"><span>Fractional routing (top-right of check, optional)</span><input class="input mono" data-k="fractional" placeholder="e.g. 90-4024/1220"></label>
        <div class="hstack"><button class="btn" id="aLogo">${ic('image')} ${a.logo ? 'Replace logo' : 'Upload logo'}</button><button class="btn" id="aSig">${ic('signature')} Signature</button>${a.logo ? `<img src="${a.logo}" alt="" style="height:32px;max-width:80px;object-fit:contain">` : ''}</div>
      </div>
      <label class="field"><span>Color</span><input class="input" data-k="color" type="color" style="height:38px;padding:4px"></label>
    </div></div>`,
    foot: `${existing ? '<button class="btn danger" id="aDel" style="margin-right:auto">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="aSave">Save account</button>`,
    onMount: (m, close) => {
      const chk = () => { const el = m.querySelector('#aRtMsg'); if (!el) return; const ok = validRouting(a.routing); m.querySelector('#aRt').classList.toggle('bad', !!a.routing && !ok); el.innerHTML = !a.routing ? 'The routing number is printed between the ⑆ symbols on an existing check.' : ok ? '<span style="color:var(--accent)">Routing number passes the ABA check-digit test.</span>' : '<span style="color:var(--danger)">This routing number fails the ABA check-digit test — double-check it.</span>'; };
      const kindUI = () => {
        const k = kindOf(a);
        m.querySelectorAll('[data-only]').forEach((el) => (el.style.display = el.dataset.only.split(',').includes(k.id) ? '' : 'none'));
        m.querySelector('#aBalLbl').textContent = k.liability ? 'Balance owed ($)' : 'Opening balance ($)';
        m.querySelector('#aBalHint').textContent = k.liability ? 'Enter what you owed on the "as of" date. Charges add to it; payments (transfers in) reduce it.' : 'Enter the balance on the "as of" date. Deposits, checks and transfers after that date update it automatically.';
        m.querySelector('#aInstLbl').textContent = k.id === 'cash' ? 'Location (optional)' : k.id === 'loan' ? 'Lender' : k.id === 'credit' ? 'Card issuer' : 'Bank name';
        m.querySelector('#aNumLbl').textContent = k.id === 'checking' ? 'Account number' : k.id === 'cash' ? 'Reference (optional)' : 'Account number or last 4 digits';
      };
      bindInputs(m, a, (key) => { if (key === 'routing') chk(); if (key === 'kind') kindUI(); }); chk(); kindUI();
      m.querySelector('#aLogo').onclick = () => logoDialog((src) => { a.logo = src; toast('Logo added'); }, a.logo);
      m.querySelector('#aSig').onclick = () => signatureDialog(a, (sig) => { a.signature = sig; toast('Signature saved'); });
      m.querySelector('#aSave').onclick = () => {
        if (!String(a.label || '').trim()) { a.label = `${a.bankName || kindOf(a).name}${a.account ? ' ' + String(a.account).slice(-4) : ''}`; }
        if (existing && (existing.kind || 'checking') === 'checking' && a.kind !== 'checking' && checkingAccounts().length < 2) return toast('Keep at least one checking account for writing checks');
        if (a.kind === 'checking' && a.routing && !validRouting(a.routing)) toast('Saved — but the routing number fails the check-digit test');
        if (a.kind === 'checking' && (!existing || (existing.kind || 'checking') !== 'checking') && !allow('accounts')) return;
        const i = S.accounts.findIndex((x) => x.id === a.id); if (i >= 0) S.accounts[i] = a; else S.accounts.push(a);
        emit(); close(); after?.(); toast('Account saved');
      };
      m.querySelector('#aDel')?.addEventListener('click', async () => {
        if ((existing.kind || 'checking') === 'checking' && checkingAccounts().length < 2) return toast('Keep at least one checking account for writing checks');
        const used = S.transactions.filter((t) => t.accountId === a.id).length; const dest = S.accounts.find((x) => x.id !== a.id && (x.kind || 'checking') === 'checking');
        if (!(await confirmDialog('Delete account?', used ? `Its ${used} transactions stay in your books and move to ${dest?.label}. Checks already written stay in the register.` : 'Checks already written stay in the register.', 'Delete', true))) return;
        for (const t of S.transactions) if (t.accountId === a.id) t.accountId = dest?.id;
        S.transfers = (S.transfers || []).filter((x) => x.fromId !== a.id && x.toId !== a.id);
        S.accounts = S.accounts.filter((x) => x.id !== a.id); emit(); close(); after?.();
      });
    } });
}
function transferDialog(after) {
  if (S.accounts.length < 2) return toast('Add a second account first');
  const x = { id: uid('xfer'), date: new Date().toISOString().slice(0, 10), amount: 0, fromId: S.accounts[0].id, toId: S.accounts.find((a) => kindOf(a).liability)?.id || S.accounts[1].id, memo: '' };
  const lab = (a) => `${a.label} · ${kindOf(a).name}`;
  modal({ title: 'Transfer between accounts',
    body: `<p class="small muted" style="margin-top:0">Use transfers for credit-card payments, loan payments, moving money to savings or refilling petty cash. Transfers change balances but are not income or expenses, so they don't affect your taxes.</p>
      <div class="row2"><label class="field"><span>From</span><select class="input" data-k="fromId">${S.accounts.map((a) => opt(a.id, lab(a), x.fromId)).join('')}</select></label><label class="field"><span>To</span><select class="input" data-k="toId">${S.accounts.map((a) => opt(a.id, lab(a), x.toId)).join('')}</select></label></div>
      <div class="row2" style="margin-top:10px"><label class="field"><span>Amount ($)</span><input class="input mono" data-k="amount" data-type="num" type="number" step="0.01" min="0"></label><label class="field"><span>Date</span><input class="input" data-k="date" type="date"></label></div>
      <label class="field" style="margin-top:10px"><span>Memo</span><input class="input" data-k="memo" placeholder="e.g. Card payment"></label>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="xSave">Save transfer</button>`,
    onMount: (m, close) => { bindInputs(m, x); m.querySelector('#xSave').onclick = () => {
      if (x.fromId === x.toId) return toast('Pick two different accounts'); if (!(+x.amount > 0)) return toast('Enter an amount');
      (S.transfers ||= []).push({ ...x, amount: +(+x.amount).toFixed(2) }); emit(); close(); after?.(); toast('Transfer saved'); }; } });
}
function drawCategories(body, after) {
  const used = {}; for (const t of S.transactions) used[t.categoryId] = (used[t.categoryId] || 0) + 1;
  const lines = [...new Map(SCHEDULE_C.filter((c) => c.line).map((c) => [c.line, c])).values()];
  const sec = (type) => { const list = S.categories.filter((c) => c.type === type); return `<div class="card" style="margin-bottom:16px"><div class="card-h"><h3>${type === 'income' ? 'Income' : 'Expense'} categories</h3><span class="xs muted">${list.length}</span></div>
    <div class="table-wrap"><table class="t"><thead><tr><th>Name</th><th>Schedule C line</th><th class="num">Used</th><th></th></tr></thead><tbody>
    ${list.map((c) => `<tr><td>${esc(c.name)} ${c.custom ? '<span class="pill">custom</span>' : ''}</td><td class="small">${c.line ? `Line ${esc(c.line)}` : '<span class="muted">Not deductible</span>'}</td><td class="num">${used[c.id] || 0}</td><td style="white-space:nowrap;text-align:right"><button class="btn sm ghost" data-ced="${c.id}" aria-label="Edit">${ic('pencil')}</button></td></tr>`).join('')}
    </tbody></table></div></div>`; };
  body.innerHTML = `<p class="small muted" style="margin-top:0">Categories are your chart of accounts. Each one maps to a line on Schedule C so your tax numbers fill in automatically. Add your own, like "Fuel" or "Subcontractors — electrical", and point them at the right line.</p><div class="split" style="align-items:start"><div>${sec('expense')}</div><div>${sec('income')}</div></div>`;
  body.querySelectorAll('[data-ced]').forEach((b) => (b.onclick = () => categoryDialog(catById(b.dataset.ced), after)));
  body._lines = lines;
}
function categoryDialog(existing, after) {
  const c = existing ? { ...existing } : { id: uid('cat'), name: '', type: 'expense', line: '27a', custom: true };
  const lines = [...new Map(SCHEDULE_C.filter((x) => x.line).map((x) => [x.line, x])).values()];
  const used = S.transactions.filter((t) => t.categoryId === c.id).length;
  modal({ title: existing ? 'Edit category' : 'Add category',
    body: `<label class="field"><span>Name</span><input class="input" data-k="name" placeholder="e.g. Fuel"></label>
      <div class="row2" style="margin-top:10px"><label class="field"><span>Type</span><select class="input" data-k="type" ${existing && !existing.custom ? 'disabled' : ''}>${opt('expense', 'Expense', c.type)}${opt('income', 'Income', c.type)}</select></label>
      <label class="field"><span>Schedule C line</span><select class="input" data-k="line">${opt('', 'Not deductible / not on Schedule C', c.line)}${lines.map((x) => opt(x.line, `Line ${x.line} · ${x.name}`, c.line)).join('')}</select></label></div>
      <div class="hint" style="margin-top:8px">Not sure which line? Ask the AI tax assistant, or choose line 27a (other expenses).</div>`,
    foot: `${existing?.custom ? `<button class="btn danger" id="cDel" style="margin-right:auto" ${used ? `title="Used by ${used} transactions"` : ''}>Delete</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="cSave">Save category</button>`,
    onMount: (m, close) => { bindInputs(m, c);
      m.querySelector('#cSave').onclick = () => { if (!c.name.trim()) return toast('Give the category a name'); const i = S.categories.findIndex((x) => x.id === c.id); if (i >= 0) S.categories[i] = c; else S.categories.push(c); emit(); close(); after?.(); toast('Category saved'); };
      m.querySelector('#cDel')?.addEventListener('click', async () => { if (!(await confirmDialog('Delete category?', used ? `${used} transactions use it — they'll become uncategorized.` : 'This category is not used yet.', 'Delete', true))) return; for (const t of S.transactions) if (t.categoryId === c.id) t.categoryId = ''; S.categories = S.categories.filter((x) => x.id !== c.id); emit(); close(); after?.(); });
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
  const nativeBridge = !!(window.Capacitor?.isNativePlatform?.() && window.Capacitor?.Plugins?.CheckPrinter);
  const androidImp = nativeBridge && window.Capacitor.getPlatform?.() === 'android';
  return { os, br, nativeBridge, androidImp };
}
let impInstalled = false;
function renderPrinter(v) {
  const env = detectEnv();
  if (env.androidImp && window.Capacitor.Plugins.CheckPrinter.printImpStatus) window.Capacitor.Plugins.CheckPrinter.printImpStatus().then((r) => { const was = impInstalled; impInstalled = !!r?.installed; if (was !== impInstalled && v.isConnected) { drawP(); icons(); } }).catch(() => {}); const p = activePrinter(); const tpl = S.templates[0];
  const meas = { ax: '', ay: '', bx: '', by: '' };
  const drawP = () => {
    const pr = activePrinter(); const hint = classifyPrinter(pr.model);
    v.innerHTML = header('Printer setup', 'Line checks up exactly: detect your printer, then calibrate offset and scale.', `<button class="btn" id="pAdd">${ic('plus')} Add printer</button>`) + `
    <div class="split"><div class="stack">
      <div class="card"><div class="card-h"><h3>1 · Detect printer</h3><select class="input" id="pSel" style="width:220px">${S.printers.map((x) => opt(x.id, x.name, pr.id)).join('')}</select></div><div class="card-b stack">
        <div class="banner info">${ic('monitor-smartphone')}<div>Detected <strong>${env.os}</strong> · <strong>${env.br}</strong>. ${env.androidImp ? 'Checks go to the Android print dialog at 100% actual size on US Letter with no margins. Choose your printer there, then type its model below so the right calibration is used. For automatic per-tray alignment, use PRINT IMP (below).' : env.nativeBridge ? 'The native app can read the selected AirPrint / system printer name automatically.' : 'Web browsers do not reveal which printer is selected, so pick or type your model below. The native iPhone/iPad build reads the AirPrint printer name and applies its saved calibration automatically.'}</div></div>
        <div class="row2"><label class="field"><span>Profile name</span><input class="input" data-k="name"></label><label class="field"><span>Printer make & model</span><input class="input" data-k="model" list="pModels" placeholder="e.g. HP LaserJet Pro M404n"></label></div>
        ${env.nativeBridge && !env.androidImp ? `<button class="btn" id="pNative">${ic('printer-check')} Choose AirPrint printer &amp; detect model</button>` : ''}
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
      <div class="card"><div class="card-h"><h3>PRINT IMP</h3>${pr.route === 'printimp' ? '<span class="pill green">On</span>' : ''}</div><div class="card-b stack">
        <div class="hstack" style="align-items:flex-start;gap:12px"><img src="img/print-imp-mark.png" alt="" width="44" height="44" style="border-radius:10px;flex:none"><p class="small muted" style="margin:0">PRINT IMP, a Foundations of Chaos product, is CheckForge's companion printer app. It finds network printers, measures each tray with your camera and lines checks up to within 1/64". Each app also works on its own.</p></div>
        ${env.androidImp ? (impInstalled ? `<label class="hstack small" style="gap:8px"><input type="checkbox" id="pImp" ${pr.route === 'printimp' ? 'checked' : ''}> Send this printer's checks to PRINT IMP (it applies its own alignment)</label>` : `<div class="small muted">PRINT IMP isn't installed on this phone. Install it, then come back here to turn on hand-off.</div>`) : ''}
        <label class="btn sm" style="width:max-content">${ic('upload')} Import PRINT IMP profile<input type="file" id="pImpFile" accept=".json,application/json" hidden></label>
        <span class="hint" id="pImpMsg">Copies a PRINT IMP alignment (.printimp.json) into this printer's offset and scale.</span>
      </div></div>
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
    v.querySelector('#pImp')?.addEventListener('change', (e) => { pr.route = e.target.checked ? 'printimp' : ''; emit(); drawP(); icons(); toast(e.target.checked ? 'Checks will print through PRINT IMP' : 'Checks will use the Android print dialog'); });
    v.querySelector('#pImpFile').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return; const msg = v.querySelector('#pImpMsg');
      try {
        const j = JSON.parse(await f.text()); if (j.format !== 'printimp-profiles') throw new Error('Not a PRINT IMP profile file');
        const all = j.printers.flatMap((p) => (p.profiles || []).filter((x) => x.passes > 0).map((x) => ({ p, x })));
        if (!all.length) throw new Error('That file has no aligned trays yet');
        const pick = all.find(({ p, x }) => x.id === p.defaultProfile) || all.find(({ x }) => x.paper === 'check') || all[0];
        const T = pick.x.T; const skew = Math.max(Math.abs(T.b), Math.abs(T.c));
        // PRINT IMP: ink lands at A·p + t. CheckForge: (offset, scale) per axis, the same model without rotation/skew.
        Object.assign(pr, { scaleX: +T.a.toFixed(5), scaleY: +T.d.toFixed(5), offsetX: +T.tx.toFixed(4), offsetY: +T.ty.toFixed(4), calibrated: true, model: pr.model || pick.p.makeModel || '', name: pr.name.startsWith('Printer') || pr.name === 'Default printer' ? pick.p.name : pr.name });
        emit(); drawP(); icons();
        toast(skew > 0.0015 ? 'Imported. This printer has some rotation; printing through PRINT IMP corrects that too.' : `Imported ${pick.p.name} alignment`);
      } catch (err) { msg.textContent = err.message; }
    };
    v.querySelector('#pSel').onchange = (e) => { S.activePrinterId = e.target.value; emit(); drawP(); icons(); };
    v.querySelector('#pAdd').onclick = () => { const n = { id: uid('prn'), name: 'Printer ' + (S.printers.length + 1), model: '', type: 'unknown', offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, calibrated: false }; S.printers.push(n); S.activePrinterId = n.id; emit(); drawP(); icons(); };
    v.querySelector('#pCal').onclick = async () => { toast('Building alignment sheet…'); await calibrationPDF(tpl, 0); };
    v.querySelector('#pTest').onclick = async () => { const a = checkingAccounts()[0]; toast('Building test check…'); await checksPDF([{ tpl: getTemplate(a.defaultTemplate) || tpl, ctx: buildContext(a, { number: a.nextCheck, date: new Date().toISOString().slice(0, 10), payee: 'ALIGNMENT TEST — VOID', amount: 0, memo: 'Print on plain paper' }), check: {}, slot: 0 }], { printer: pr, name: 'alignment-test-check.pdf' }); };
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

// ---------- About ----------
function renderAbout(v) {
  const built = [['scan-line', 'Bank-grade MICR', 'E-13B check printing with per-printer calibration down to a hundredth of an inch.'],
    ['send', 'ACH from scratch', 'A Nacha file engine with fraud checks, prenotes and return handling, written line by line.'],
    ['sparkles', 'AI tax engine', 'An assistant that reads your real books and answers in plain English.'],
    ['smartphone', 'Web + Android', 'One codebase that runs in the browser and ships to Google Play.']];
  v.innerHTML = header('About', 'The story behind CheckForge.') + `
  <section class="card about-hero">
    <div class="about-photo"><img src="img/founder.jpg" alt="Portrait of the founder of CheckForge" width="572" height="687" loading="lazy"></div>
    <div class="about-copy">
      <div class="about-kicker">Founder &amp; lead engineer</div>
      <h2>Built by someone who speaks fluent code.</h2>
      <p>I'm a software builder out of Vista, California, and I see every problem as code waiting to be written. When I watched small businesses overpay for slow, bloated accounting software, I didn't complain about it. I engineered the replacement.</p>
      <p>CheckForge is that answer. I built the whole stack myself: bank-ready MICR check printing, a full set of books, ACH payments, and an AI tax assistant, all in one fast app at a price a startup can afford.</p>
      <p>My rule is simple: if a tool costs too much or works too slowly, build a better one.</p>
      <div class="about-tags"><span>Full-stack</span><span>Fintech</span><span>AI</span><span>Mobile</span></div>
    </div>
  </section>
  <h3 class="section-title">What I built into CheckForge</h3>
  <div class="grid g4 about-built">${built.map(([i, t, d]) => `<div class="card"><div class="card-b stack" style="gap:8px">${ic(i)}<strong>${t}</strong><span class="small muted">${d}</span></div></div>`).join('')}</div>
  <div class="card"><div class="card-b hstack" style="justify-content:space-between">
    <span class="small">CheckForge 1.0 · Made in Vista, CA</span>
    <a class="btn ghost" href="privacy.html" target="_blank" rel="noopener">${ic('shield')} Privacy policy</a></div></div>`;
}

// ---------- Plans & Pro ----------
function renderPro(v, param) {
  let interval = PLAN.interval || 'yearly';
  const native = !!window.Capacitor?.isNativePlatform?.();
  const P = PLAN.prices, save = Math.round((1 - P.yearly.amount / (P.monthly.amount * 12)) * 100);
  const FREE = ['Write and print checks with MICR — 20 a month', '1 checking account', '3 custom or scanned check designs', 'Books, invoices, reports and tax center', '5 AI tax questions a month', 'Shows ads'];
  const PRO = ['No ads, anywhere', 'Unlimited checks, batches and accounts', 'Unlimited custom and scanned designs', 'ACH payments — pay and collect bank to bank', 'Unlimited AI tax assistant + AI auto-categorizing', 'Priority support'];
  const paint = () => {
    const exp = PLAN.expiresAt ? new Date(PLAN.expiresAt * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
    const price = P[interval];
    v.innerHTML = header('Plans & Pro', isPro() ? 'Thanks for supporting CheckForge.' : 'Start free. Upgrade when your business needs more.') + `
    ${param === 'success' && !isPro() ? `<div class="banner ok" style="margin-bottom:16px">${ic('loader')}<div>Payment received — activating Pro. This can take a few seconds.</div></div>` : ''}
    ${isPro() ? `<div class="card pro-status" style="margin-bottom:16px"><div class="card-b hstack" style="justify-content:space-between;flex-wrap:wrap;gap:12px">
      <div class="hstack" style="gap:14px"><div class="locked-ic on">${ic(isOwner() ? 'crown' : 'sparkles')}</div><div><div style="font-weight:700;font-size:var(--text-lg)">${isOwner() ? 'Owner access is on' : "You're on CheckForge Pro"}</div>
      <div class="small muted">${isOwner() ? 'Every paid feature is unlocked on this account, including any higher tier you add later. Nothing is billed.' : `${PLAN.interval === 'yearly' ? 'Yearly' : 'Monthly'} plan${exp ? ` · ${PLAN.willRenew === false ? 'ends' : 'renews'} ${exp}` : ''}${PLAN.source === 'test' ? ' · test mode' : PLAN.source === 'google' ? ' · billed by Google Play' : PLAN.source === 'stripe' ? ' · billed by card' : ''}`}</div></div></div>
      <button class="btn" id="pManage">${ic('settings')} ${isOwner() ? 'Turn off owner access' : PLAN.source === 'test' ? 'Switch back to Free (test)' : 'Manage subscription'}</button></div></div>` : ''}
    <div class="seg pro-toggle" role="radiogroup" aria-label="Billing period">
      <button role="radio" aria-checked="${interval === 'monthly'}" class="${interval === 'monthly' ? 'on' : ''}" data-int="monthly">Monthly</button>
      <button role="radio" aria-checked="${interval === 'yearly'}" class="${interval === 'yearly' ? 'on' : ''}" data-int="yearly">Yearly <span class="save">Save ${save}%</span></button>
    </div>
    <div class="grid g2 plans">
      <div class="card plan-card"><div class="card-b stack">
        <div class="plan-name">Free</div><div class="plan-price">$0<small> forever</small></div>
        <ul class="pro-list">${FREE.map((x) => `<li>${ic(x === 'Shows ads' ? 'megaphone' : 'check')} ${x}</li>`).join('')}</ul>
        <button class="btn" disabled>${isPro() ? 'Included' : 'Your current plan'}</button>
      </div></div>
      <div class="card plan-card pro"><div class="card-b stack">
        <div class="plan-name">${ic('sparkles')} Pro <span class="pill green">Most popular</span></div>
        <div class="plan-price">${price.label}<small>/${interval === 'yearly' ? 'year' : 'month'}</small></div>
        <div class="small muted" style="margin-top:-6px">${interval === 'yearly' ? `Just $${(P.yearly.amount / 12).toFixed(2)} a month, billed yearly` : `Or ${P.yearly.label} a year — save ${save}%`}</div>
        <ul class="pro-list">${PRO.map((x) => `<li>${ic('check')} ${x}</li>`).join('')}</ul>
        ${isPro() ? `<button class="btn primary" disabled>${ic('check')} Active</button>` : `<button class="btn primary" id="pBuy">${ic('sparkles')} Upgrade to Pro — ${price.label}/${interval === 'yearly' ? 'yr' : 'mo'}</button>`}
        <p class="xs muted">Renews automatically at ${price.label}/${interval === 'yearly' ? 'year' : 'month'} until you cancel. ${native ? 'Cancel anytime in Google Play › Subscriptions.' : 'Cancel anytime from this page.'} Prices in USD; tax may apply.</p>
      </div></div>
    </div>
    ${!isPro() ? `<div class="card" style="margin-top:16px"><div class="card-h"><h3>Your free plan this month</h3></div><div class="card-b grid g4 usage">
      ${usage().map((u) => `<div><div class="xs muted">${u.label}</div><div class="usage-n">${u.used}<small> / ${u.max}</small></div><div class="meter"><i style="width:${Math.min(100, (u.used / Math.max(1, u.max)) * 100)}%" class="${u.used >= u.max ? 'full' : ''}"></i></div></div>`).join('')}
    </div></div>` : ''}
    <div class="hstack" style="margin-top:14px;gap:16px;flex-wrap:wrap">
      ${!isOwner() ? `<button class="btn ghost sm" id="pOwner">${ic('key-round')} Owner access</button>` : ''}
      ${native ? `<button class="btn ghost sm" id="pRestore">${ic('rotate-ccw')} Restore purchases</button>` : ''}
      ${PLAN.testMode && !native ? `<span class="xs muted">${ic('flask-conical')} Test mode: payments aren't connected yet, so the upgrade button turns on Pro instantly for testing. No card is charged.</span>` : ''}
    </div>`;
    icons();
    v.querySelectorAll('[data-int]').forEach((b) => (b.onclick = () => { interval = b.dataset.int; paint(); }));
    const buy = v.querySelector('#pBuy');
    if (buy) buy.onclick = async () => { buy.disabled = true; try { await buyPro(interval); if (isPro()) toast('Welcome to Pro — ads are gone and limits are lifted'); } catch (e) { toast(e.message || 'Purchase cancelled'); } buy.disabled = false; paint(); };
    const man = v.querySelector('#pManage'); if (man) man.onclick = async () => { try { await manageSubscription(); paint(); } catch (e) { toast(e.message); } };
    const ow = v.querySelector('#pOwner'); if (ow) ow.onclick = () => modal({ title: 'Owner access',
      body: `<form class="stack" id="oForm"><p class="small muted" style="margin:0">Enter your private owner code to unlock every paid feature on this account for testing. The code is set on your server as OWNER_CODE.</p>
        <label class="field"><span>Owner code</span><input class="input" type="password" id="oCode" autocomplete="off" required></label><div class="small" id="oErr" style="color:var(--color-error)"></div></form>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="oGo">Unlock</button>',
      onMount: (m, close) => { const go = async (e) => { e?.preventDefault(); const b = m.querySelector('#oGo'); b.disabled = true; try { await ownerUnlock(m.querySelector('#oCode').value); close(); toast('Owner access on: every feature unlocked'); paint(); } catch (err) { m.querySelector('#oErr').textContent = err.message; } b.disabled = false; };
        m.querySelector('#oGo').onclick = go; m.querySelector('#oForm').onsubmit = go; setTimeout(() => m.querySelector('#oCode').focus(), 50); } });
    const rs = v.querySelector('#pRestore'); if (rs) rs.onclick = async () => { try { await restorePurchases(); toast(isPro() ? 'Pro restored' : 'No active subscription found'); paint(); } catch (e) { toast(e.message); } };
  };
  paint();
  if (param === 'success' && !isPro()) { let n = 0; const t = setInterval(async () => { await loadPlan(); if (isPro() || ++n > 10) { clearInterval(t); paint(); } }, 2000); return () => clearInterval(t); }
}

// ---------- Data ----------
function renderData(v) {
  const remote = API.remote;
  v.innerHTML = header('Data & backup', 'Your workspace: accounts, designs, checks, books and settings.') + `
  <div class="grid g2"><div class="card"><div class="card-h"><h3>Backup</h3></div><div class="card-b stack">
    <div class="banner ${remote ? 'ok' : 'warn'}">${ic(remote ? 'cloud' : 'triangle-alert')}<div>${remote ? 'Changes save automatically to this device\'s workspace on the CheckForge server.' : 'Running without a server — download a backup before closing this tab.'}</div></div>
    <div class="hstack"><button class="btn primary" id="dExp">${ic('download')} Download backup (.checkforge)</button><label class="btn">${ic('upload')} Restore backup<input type="file" accept=".checkforge,.json,application/json" hidden id="dImp"></label></div>
    <p class="hint">Backups include logos, signatures and scanned templates. Keep them somewhere private — they contain bank account numbers.</p>
  </div></div>
  ${AUTH.mode === 'required' ? `<div class="card"><div class="card-h"><h3>Your account</h3></div><div class="card-b stack">
    <div class="small">Signed in as <strong>${esc(AUTH.email || '')}</strong></div>
    <div class="hstack"><button class="btn" id="dOut">${ic('log-out')} Sign out</button><button class="btn danger" id="dDel">${ic('trash-2')} Delete account & data</button></div>
    <p class="hint">Deleting removes your account and everything stored on the CheckForge server. Download a backup first if you want to keep a copy.</p></div></div>` : `<div class="card"><div class="card-h"><h3>Cloud data</h3></div><div class="card-b stack">
    <button class="btn danger" id="dDel">${ic('trash-2')} Delete my cloud data</button><p class="hint">Removes this device's workspace from the CheckForge server.</p></div></div>`}
  <div class="card"><div class="card-h"><h3>Fonts & licensing</h3></div><div class="card-b small stack" style="gap:8px">
    <div>MICR line uses <strong>GnuMICR</strong> (E-13B), GPL-licensed by Eric Sandeen — license and source are bundled in <code>fonts/</code>. Before selling the app, license a commercial E-13B font for embedding.</div>
    <div>Check text fonts are SIL Open Font License families (Franklin, Baskerville, Garamond, Playfair, Cinzel, Courier Prime, script signatures).</div></div></div></div>`;
  v.querySelector('#dExp').onclick = () => downloadBlob(new Blob([JSON.stringify(serialize())], { type: 'application/json' }), `checkforge-${new Date().toISOString().slice(0, 10)}.checkforge`);
  const out = v.querySelector('#dOut'); if (out) out.onclick = async () => { await signOut(); location.reload(); };
  const del = v.querySelector('#dDel'); if (del) del.onclick = async () => {
    if (!(await confirmDialog('Delete everything?', 'This permanently deletes your CheckForge account and all data stored on the server. This cannot be undone.', 'Delete permanently', true))) return;
    try { if (AUTH.mode === 'required') await deleteAccount(); else { const r = await apiFetch('/api/account', { method: 'DELETE' }); if (!r.ok) throw new Error('Could not delete. Try again.'); } toast('Deleted'); setTimeout(() => location.reload(), 600); } catch (e) { toast(e.message); }
  };
  v.querySelector('#dImp').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { applyWorkspace(JSON.parse(await f.text())); emit('import'); toast('Backup restored'); } catch (err) { toast(err.message); } };
}

// ---------- boot ----------
(async function boot() {
  document.getElementById('menuBtn').onclick = () => document.getElementById('side').classList.toggle('open');
  const h = (location.hash || '').slice(1); if (h) { const [r, p] = h.split('/'); route = r; param = p || null; }
  await injectFontFaces();
  await detectServer();
  window.addEventListener('cf-signed-out', () => { AUTH.signedIn = false; authScreen(); });
  if (AUTH.mode === 'required' && !AUTH.signedIn) return authScreen();
  await afterSignIn(false);
})();

async function afterSignIn(isNew, businessName) {
  if (isNew === 'fresh') startFresh(businessName);
  else { (await restoreNative()) || (await restoreRemote()); }
  document.querySelector('.shell').style.display = ''; document.querySelector('.mobile-bar').style.display = '';
  document.getElementById('authScreen')?.remove();
  if (isNew) emit('signup'); else S.dirty = false;
  await loadPlan();
  draw();
}

// Full-screen sign-in / create-account screen (only when the server requires accounts).
function authScreen() {
  document.querySelector('.shell').style.display = 'none'; document.querySelector('.mobile-bar').style.display = 'none';
  document.getElementById('authScreen')?.remove();
  let mode = 'login';
  const el = document.createElement('div'); el.id = 'authScreen'; el.className = 'auth-wrap';
  document.body.appendChild(el);
  const paint = () => {
    el.innerHTML = `<form class="auth-card card" novalidate>
      <div class="auth-brand">${ic('pen-line')} CheckForge</div>
      <h1>${mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
      <p class="hint">${mode === 'login' ? 'Checks, books, ACH and tax help for your business.' : 'Your books are private to your account.'}</p>
      ${mode === 'signup' ? `<label class="field"><span>Business name</span><input class="input" id="aBiz" autocomplete="organization" placeholder="e.g. Coastline Builders LLC"></label>` : ''}
      <label class="field"><span>Email</span><input class="input" id="aEmail" type="email" autocomplete="email" required></label>
      <label class="field"><span>Password</span><input class="input" id="aPw" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required minlength="10"></label>
      ${mode === 'signup' ? `<div class="field"><span>Start with</span><div class="auth-choice">
        <label><input type="radio" name="aStart" value="fresh" checked> <span><strong>Empty books</strong><small>Start with your own business</small></span></label>
        <label><input type="radio" name="aStart" value="demo"> <span><strong>Sample business</strong><small>Explore with demo data</small></span></label></div></div>` : ''}
      <div class="auth-err" id="aErr" role="alert"></div>
      <button class="btn primary" type="submit" id="aGo">${mode === 'login' ? 'Sign in' : 'Create account'}</button>
      <button class="btn ghost" type="button" id="aSwitch">${mode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}</button>
      <p class="hint" style="text-align:center"><a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a></p>
    </form>`;
    icons(el);
    el.querySelector('#aSwitch').onclick = () => { mode = mode === 'login' ? 'signup' : 'login'; paint(); };
    el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const err = el.querySelector('#aErr'); const btn = el.querySelector('#aGo'); err.textContent = ''; btn.disabled = true;
      try {
        await authRequest(mode, el.querySelector('#aEmail').value, el.querySelector('#aPw').value);
        if (mode === 'signup') { const start = el.querySelector('[name=aStart]:checked')?.value; await afterSignIn(start === 'fresh' ? 'fresh' : 'demo', el.querySelector('#aBiz')?.value.trim() || ''); }
        else await afterSignIn(false);
      } catch (x) { err.textContent = x.message; btn.disabled = false; }
    };
    el.querySelector('#aEmail').focus();
  };
  paint();
}
