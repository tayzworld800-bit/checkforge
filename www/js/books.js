import { apiFetch } from './auth.js';
// QuickBooks-style bookkeeping: transactions, invoices, vendors/customers, reports.
import { S, emit, API, catById, getAccount, kindOf } from './state.js';
import { esc, money, uid, fmtDate, todayISO, downloadBlob } from './util.js';
import { icons, ic, toast, modal, confirmDialog, opt, bindInputs } from './ui.js';
import { yearSummary, monthly, arSummary, vendors1099, inYear } from './ledger.js';
import { pagesPDF } from './pdf.js';
import { header, go } from './app.js';
import { bankDialog } from './ach.js';
import { allow } from './plan.js';

const catOptions = (sel, type) => `<option value="">— Uncategorized —</option>` + ['income', 'expense'].filter((t) => !type || t === type).map((t) => `<optgroup label="${t === 'income' ? 'Income' : 'Expenses'}">${S.categories.filter((c) => c.type === t).map((c) => opt(c.id, `${c.name}${c.line ? ` · line ${c.line}` : ''}`, sel)).join('')}</optgroup>`).join('');
const METHODS = [['check', 'Check'], ['ach', 'Bank / ACH'], ['card', 'Card / PayPal (1099-K)'], ['cash', 'Cash']];
export const csv = (rows) => rows.map((r) => r.map((c) => { const s = String(c ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
const downloadCSV = (rows, name) => downloadBlob(new Blob([csv(rows)], { type: 'text/csv' }), name);

// ---- simple letter-size page builder for PDFs (units: points) ----
export function docPage({ title, subtitle = '', blocks = [], footer = '' }) {
  let y = 64; const parts = [];
  const t = (x, yy, s, o = {}) => `<text x="${x}" y="${yy}" font-family="${o.font || 'LibreFranklin'}" font-size="${o.size || 10}" ${o.bold ? 'font-weight="bold"' : ''} fill="${o.color || '#1b2430'}" ${o.anchor ? `text-anchor="${o.anchor}"` : ''}>${esc(s)}</text>`;
  parts.push(t(54, y, title, { size: 20, bold: true })); y += 18;
  if (subtitle) { for (const l of String(subtitle).split('\n')) { parts.push(t(54, y, l, { size: 9.5, color: '#5b6470' })); y += 13; } }
  y += 10; parts.push(`<line x1="54" y1="${y}" x2="558" y2="${y}" stroke="#1d6b57" stroke-width="1.5"/>`); y += 22;
  for (const b of blocks) {
    if (b.kind === 'h') { y += 6; parts.push(t(54, y, b.text, { size: 12, bold: true })); y += 16; }
    else if (b.kind === 'p') { for (const l of wrap(b.text, 98)) { parts.push(t(54, y, l, { size: 9.5, color: b.color })); y += 13; } y += 4; }
    else if (b.kind === 'kv') { for (const [k, v] of b.rows) { parts.push(t(54, y, k, { size: 9.5, color: '#5b6470' }), t(558, y, v, { size: 9.5, anchor: 'end', bold: b.bold })); y += 15; } y += 6; }
    else if (b.kind === 'table') {
      const cols = b.cols; // [{label, x, anchor}]
      parts.push(`<rect x="54" y="${y - 11}" width="504" height="17" fill="#eef3ef"/>`);
      cols.forEach((c) => parts.push(t(c.x, y, c.label, { size: 8.5, bold: true, anchor: c.anchor })));
      y += 18;
      for (const r of b.rows) { cols.forEach((c, i) => parts.push(t(c.x, y, r[i], { size: 9.5, anchor: c.anchor, bold: r.bold }))); y += 15; parts.push(`<line x1="54" y1="${y - 10}" x2="558" y2="${y - 10}" stroke="#e3e0d6" stroke-width="0.5"/>`); if (y > 730) break; }
      y += 8;
    }
    else if (b.kind === 'total') { parts.push(t(400, y, b.label, { size: 11, bold: true }), t(558, y, b.value, { size: 11, bold: true, anchor: 'end' })); y += 18; }
  }
  if (footer) { let fy = 752; for (const l of wrap(footer, 110)) { parts.push(t(54, fy, l, { size: 7.5, color: '#7a828c' })); fy += 10; } }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="612" height="792" viewBox="0 0 612 792"><rect width="612" height="792" fill="#fff"/>${parts.join('')}</svg>`;
}
function wrap(s, n) { const out = []; for (const para of String(s).split('\n')) { let line = ''; for (const w of para.split(' ')) { if ((line + ' ' + w).trim().length > n) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); } out.push(line); } return out; }

// ================= Transactions =================
export function renderTransactions(v, param) {
  const f = { q: '', type: '', cat: '', year: String(S.tax.year), uncat: false, acct: S.accounts.some((a) => a.id === param) ? param : '' };
  const draw = () => {
    const list = S.transactions.filter((t) => (!f.year || inYear(t.date, f.year)) && (!f.type || t.type === f.type) && (!f.cat || t.categoryId === f.cat) && (!f.uncat || !t.categoryId) && (!f.acct || t.accountId === f.acct) && (!f.q || `${t.party} ${t.memo}`.toLowerCase().includes(f.q.toLowerCase())))
      .sort((a, b) => b.date.localeCompare(a.date));
    const inc = list.filter((t) => t.type === 'income').reduce((s, t) => s + +t.amount, 0), exp = list.filter((t) => t.type === 'expense').reduce((s, t) => s + +t.amount, 0);
    const uncat = S.transactions.filter((t) => !t.categoryId).length;
    v.querySelector('#txBody').innerHTML = list.map((t) => `<tr data-id="${t.id}"><td>${fmtDate(t.date)}</td><td><div style="font-weight:600">${esc(t.party)}</div>${t.memo ? `<div class="xs muted">${esc(t.memo)}</div>` : ''}</td>
      <td><select class="input sm" data-cat="${t.id}" style="min-width:170px;${t.categoryId ? '' : 'border-color:var(--warn)'}">${catOptions(t.categoryId, t.type)}</select>${t.aiReason ? `<div class="xs muted" style="margin-top:3px">${ic('sparkles')} ${esc(t.aiReason)}</div>` : ''}</td>
      <td class="xs">${esc((METHODS.find((m) => m[0] === t.method) || [, t.method])[1])}${t.checkId ? ' · from check' : ''}<div class="muted">${esc(getAccount(t.accountId)?.label || '')}</div></td>
      <td class="num" style="color:${t.type === 'income' ? 'var(--accent)' : 'inherit'}">${t.type === 'income' ? '+' : '−'}$${money(t.amount)}</td>
      <td style="white-space:nowrap"><button class="btn sm ghost" data-edit="${t.id}" aria-label="Edit">${ic('pencil')}</button><button class="btn sm ghost" data-del="${t.id}" aria-label="Delete">${ic('trash-2')}</button></td></tr>`).join('') || `<tr><td colspan="6" class="empty">No transactions match.</td></tr>`;
    v.querySelector('#txSum').innerHTML = `${list.length} shown · in <strong>$${money(inc)}</strong> · out <strong>$${money(exp)}</strong>`;
    v.querySelector('#aiCat').innerHTML = `${ic('sparkles')} AI categorize${uncat ? ` (${uncat})` : ''}`;
    v.querySelectorAll('[data-cat]').forEach((s) => (s.onchange = () => { const t = S.transactions.find((x) => x.id === s.dataset.cat); t.categoryId = s.value; delete t.aiReason; emit(); draw(); }));
    v.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => txDialog(S.transactions.find((x) => x.id === b.dataset.edit), draw)));
    v.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { if (await confirmDialog('Delete transaction?', 'This removes it from your books and reports.', 'Delete', true)) { S.transactions = S.transactions.filter((x) => x.id !== b.dataset.del); emit(); draw(); } }));
    icons();
  };
  const years = [...new Set(S.transactions.map((t) => t.date.slice(0, 4)))].sort().reverse();
  v.innerHTML = header('Transactions', 'Every check you write lands here automatically. Add deposits, card charges and cash, then categorize for Schedule C.',
    `<button class="btn" id="txCsv">${ic('download')} Export CSV</button><label class="btn">${ic('upload')} Import bank CSV<input type="file" accept=".csv,text/csv" hidden id="txImp"></label><button class="btn" id="aiCat"></button><button class="btn primary" id="txAdd">${ic('plus')} Add transaction</button>`) + `
  <div class="card"><div class="card-h" style="flex-wrap:wrap;gap:8px">
    <div class="hstack" style="flex-wrap:wrap">
      <input class="input sm" placeholder="Search payee or memo" id="fQ" style="width:200px">
      <select class="input sm" id="fA">${opt('', 'All accounts', f.acct)}${S.accounts.map((a) => opt(a.id, a.label, f.acct)).join('')}</select>
      <select class="input sm" id="fY">${opt('', 'All years', f.year)}${years.map((y) => opt(y, y, f.year)).join('')}</select>
      <select class="input sm" id="fT">${opt('', 'Income & expenses', '')}${opt('income', 'Income', '')}${opt('expense', 'Expenses', '')}</select>
      <select class="input sm" id="fC">${catOptions('')}</select>
      <label class="check-inline xs"><input type="checkbox" id="fU"> Uncategorized only</label>
    </div><span class="xs muted" id="txSum"></span></div>
    <div class="table-wrap"><table class="t"><thead><tr><th>Date</th><th>Payee / payer</th><th>Category</th><th>Method / account</th><th class="num">Amount</th><th></th></tr></thead><tbody id="txBody"></tbody></table></div></div>`;
  v.querySelector('#fC').options[0].text = 'All categories';
  v.querySelector('#fQ').oninput = (e) => { f.q = e.target.value; draw(); };
  v.querySelector('#fA').onchange = (e) => { f.acct = e.target.value; draw(); };
  v.querySelector('#fY').onchange = (e) => { f.year = e.target.value; draw(); };
  v.querySelector('#fT').onchange = (e) => { f.type = e.target.value; draw(); };
  v.querySelector('#fC').onchange = (e) => { f.cat = e.target.value; draw(); };
  v.querySelector('#fU').onchange = (e) => { f.uncat = e.target.checked; draw(); };
  v.querySelector('#txAdd').onclick = () => txDialog(null, draw);
  v.querySelector('#txCsv').onclick = () => downloadCSV([['Date', 'Type', 'Payee', 'Category', 'Schedule C line', 'Method', 'Amount', 'Memo'], ...S.transactions.map((t) => [t.date, t.type, t.party, catById(t.categoryId)?.name || '', catById(t.categoryId)?.line || '', t.method, (+t.amount).toFixed(2), t.memo])], 'checkforge-transactions.csv');
  v.querySelector('#txImp').onchange = async (e) => { const file = e.target.files[0]; if (!file) return; const text = await file.text(); e.target.value = '';
    const close = modal({ title: 'Import bank CSV', body: `<p class="small muted" style="margin-top:0">${esc(file.name)} — which account is this statement from?</p><label class="field"><span>Account</span><select class="input" id="impA">${S.accounts.map((a) => opt(a.id, `${a.label} · ${kindOf(a).name}`, f.acct || S.accounts[0].id)).join('')}</select></label><label class="field" style="margin-top:10px"><span>Amount signs in this file</span><select class="input" id="impS"><option value="in">Positive = money in, negative = money out (most bank exports)</option><option value="charge">Positive = charge/expense, negative = payment/refund (many card exports)</option></select></label>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="impGo">Import</button>`,
      onMount: (m) => (m.querySelector('#impGo').onclick = () => { const acc = getAccount(m.querySelector('#impA').value); const n = importBankCSV(text, acc, m.querySelector('#impS').value === 'charge'); close(); toast(n ? `Imported ${n} transactions into ${acc.label}` : 'No rows recognized — need Date, Description and Amount columns'); draw(); }) }); };
  v.querySelector('#aiCat').onclick = () => aiCategorize(draw);
  draw();
}

function importBankCSV(text, acc = S.accounts[0], posCharge = false) {
  const liab = kindOf(acc).liability;
  const rows = text.trim().split(/\r?\n/).map((l) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim()));
  const head = rows.shift().map((h) => h.toLowerCase());
  const col = (...k) => head.findIndex((h) => k.some((x) => h.includes(x)));
  const iD = col('date'), iP = col('description', 'payee', 'name', 'memo'), iA = col('amount'), iDr = col('debit', 'withdrawal'), iCr = col('credit', 'deposit');
  if (iD < 0 || iP < 0 || (iA < 0 && iDr < 0)) return 0;
  let n = 0;
  for (const r of rows) {
    let amt = iA >= 0 ? parseFloat((r[iA] || '').replace(/[$,]/g, '')) : (parseFloat((r[iCr] || '0').replace(/[$,]/g, '')) || 0) - (parseFloat((r[iDr] || '0').replace(/[$,]/g, '')) || 0);
    if (!amt || isNaN(amt)) continue;
    const d = new Date(r[iD]); if (isNaN(d)) continue;
    S.transactions.push({ id: uid('tx'), date: d.toISOString().slice(0, 10), type: (posCharge ? amt < 0 : amt > 0) ? 'income' : 'expense', amount: Math.abs(amt), party: r[iP], categoryId: '', accountId: acc?.id, method: liab ? 'card' : 'ach', checkId: null, memo: 'Imported' }); n++;
  }
  if (n) emit(); return n;
}

async function aiCategorize(after) {
  const todo = S.transactions.filter((t) => !t.categoryId).slice(0, 60);
  if (!todo.length) return toast('Everything is already categorized');
  if (!API.remote) return toast('AI needs the CheckForge server — sign in to the online version');
  if (!allow('aicat')) return;
  const btn = document.getElementById('aiCat'); btn.disabled = true; btn.innerHTML = `${ic('loader')} Categorizing…`; icons();
  try {
    const r = await apiFetch('/api/ai/categorize', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ categories: S.categories, transactions: todo.map((t) => ({ id: t.id, type: t.type, party: t.party, amount: t.amount, memo: t.memo })) }) });
    if (!r.ok) throw new Error(r.status);
    const { results } = await r.json(); let n = 0;
    for (const res of results || []) { const t = S.transactions.find((x) => x.id === res.id); if (t && catById(res.categoryId)) { t.categoryId = res.categoryId; t.aiReason = res.reason || 'Suggested by AI'; n++; } }
    emit(); toast(`AI categorized ${n} transactions — review the suggestions`);
  } catch (e) { toast('AI categorization failed — try again shortly'); }
  btn.disabled = false; after();
}

function txDialog(tx, after) {
  const t = tx ? { ...tx } : { id: uid('tx'), date: todayISO(), type: 'expense', amount: 0, party: '', categoryId: '', accountId: S.accounts[0]?.id, method: 'card', checkId: null, memo: '' };
  const m = modal({ title: tx ? 'Edit transaction' : 'Add transaction', body: `<div class="stack">
    <div class="seg" id="tType"><button data-t="expense">Money out</button><button data-t="income">Money in</button></div>
    <div class="row2"><label class="field"><span>Date</span><input class="input" type="date" data-k="date"></label><label class="field"><span>Amount ($)</span><input class="input" type="number" step="0.01" min="0" data-k="amount" data-type="num"></label></div>
    <label class="field"><span>Payee / payer</span><input class="input" data-k="party" list="partyList"><datalist id="partyList">${[...S.payees, ...S.customers].map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist></label>
    <label class="field"><span>Category</span><select class="input" data-k="categoryId" id="tCat"></select></label>
    <div class="row2"><label class="field"><span>Method</span><select class="input" data-k="method">${METHODS.map(([k, l]) => opt(k, l, t.method)).join('')}</select></label>
    <label class="field"><span>Account</span><select class="input" data-k="accountId">${S.accounts.map((a) => opt(a.id, `${a.label} · ${kindOf(a).name}`, t.accountId)).join('')}</select></label></div>
    <label class="field"><span>Memo</span><input class="input" data-k="memo"></label></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="tSave">Save</button>`,
    onMount: (root) => {
      const syncType = () => { root.querySelectorAll('#tType button').forEach((b) => b.classList.toggle('on', b.dataset.t === t.type)); root.querySelector('#tCat').innerHTML = catOptions(t.categoryId, t.type); };
      root.querySelectorAll('#tType button').forEach((b) => (b.onclick = () => { t.type = b.dataset.t; if (catById(t.categoryId)?.type !== t.type) t.categoryId = ''; syncType(); }));
      syncType(); bindInputs(root, t);
      root.querySelector('#tSave').onclick = () => {
        if (!t.party.trim() || !(t.amount > 0)) return toast('Enter a payee and an amount');
        if (tx) Object.assign(tx, t); else S.transactions.push(t);
        emit(); m(); after(); toast('Saved');
      };
    } });
}

// ================= Invoices =================
const invTotal = (inv) => arSummary().total(inv);
export function renderInvoices(v) {
  const draw = () => {
    const ar = arSummary();
    const paidYTD = S.invoices.filter((i) => i.status === 'paid' && inYear(i.paidDate, S.tax.year)).reduce((s, i) => s + invTotal(i), 0);
    const overdue = S.invoices.filter((i) => i.status === 'sent' && i.due < todayISO());
    v.innerHTML = header('Invoices', 'Bill customers, track what you\'re owed, and record payments straight into your books.', `<button class="btn primary" id="invNew">${ic('file-plus')} New invoice</button>`) + `
    <div class="grid g3" style="margin-bottom:16px">
      <div class="card kpi"><div class="label">Open (sent)</div><div class="value">$${money(ar.open)}</div><div class="delta">${ar.count} invoices</div></div>
      <div class="card kpi"><div class="label">Overdue</div><div class="value" style="${overdue.length ? 'color:var(--danger)' : ''}">$${money(overdue.reduce((s, i) => s + invTotal(i), 0))}</div><div class="delta">${overdue.length} past due date</div></div>
      <div class="card kpi"><div class="label">Collected ${S.tax.year}</div><div class="value">$${money(paidYTD)}</div><div class="delta">From paid invoices</div></div></div>
    <div class="card"><div class="table-wrap"><table class="t"><thead><tr><th>No.</th><th>Customer</th><th>Date</th><th>Due</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>
    ${[...S.invoices].sort((a, b) => b.date.localeCompare(a.date)).map((i) => { const c = S.customers.find((x) => x.id === i.customerId); const od = i.status === 'sent' && i.due < todayISO();
      return `<tr><td style="font-weight:600">${esc(i.number)}</td><td>${esc(c?.name || '—')}</td><td>${fmtDate(i.date)}</td><td>${fmtDate(i.due)}</td><td class="num">$${money(invTotal(i))}</td>
      <td><span class="pill ${i.status === 'paid' ? 'green' : od ? 'red' : i.status === 'sent' ? 'blue' : ''}">${od ? 'overdue' : i.status}</span></td>
      <td style="white-space:nowrap"><button class="btn sm ghost" data-pdf="${i.id}">${ic('file-down')} PDF</button>${i.status !== 'paid' ? `<button class="btn sm ghost" data-paid="${i.id}">${ic('circle-check')} Paid</button><button class="btn sm ghost" data-achc="${i.id}">${ic('landmark')} Collect by ACH</button>` : ''}<button class="btn sm ghost" data-ed="${i.id}" aria-label="Edit">${ic('pencil')}</button></td></tr>`; }).join('') || `<tr><td colspan="7" class="empty">No invoices yet.</td></tr>`}
    </tbody></table></div></div>`;
    v.querySelector('#invNew').onclick = () => invoiceDialog(null, draw);
    v.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => invoiceDialog(S.invoices.find((x) => x.id === b.dataset.ed), draw)));
    v.querySelectorAll('[data-pdf]').forEach((b) => (b.onclick = () => invoicePDF(S.invoices.find((x) => x.id === b.dataset.pdf))));
    v.querySelectorAll('[data-paid]').forEach((b) => (b.onclick = () => markPaid(S.invoices.find((x) => x.id === b.dataset.paid), draw)));
    v.querySelectorAll('[data-achc]').forEach((b) => (b.onclick = () => go('ach', 'collect-' + b.dataset.achc)));
    icons();
  };
  draw();
}

function markPaid(inv, after) {
  const m = modal({ title: `Record payment · ${inv.number}`, body: `<div class="stack"><div class="row2"><label class="field"><span>Date received</span><input class="input" type="date" id="pDate" value="${todayISO()}"></label>
    <label class="field"><span>Method</span><select class="input" id="pMeth">${METHODS.map(([k, l]) => opt(k, l, 'check')).join('')}</select></label></div>
    <p class="hint">Adds $${money(invTotal(inv))} of income (Sales & services) to your books.</p></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="pOk">Record payment</button>`,
    onMount: (root) => (root.querySelector('#pOk').onclick = () => {
      const c = S.customers.find((x) => x.id === inv.customerId);
      inv.status = 'paid'; inv.paidDate = root.querySelector('#pDate').value;
      S.transactions.push({ id: uid('tx'), date: inv.paidDate, type: 'income', amount: +invTotal(inv).toFixed(2), party: c?.name || 'Customer', categoryId: 'inc_sales', accountId: S.accounts[0]?.id, method: root.querySelector('#pMeth').value, checkId: null, memo: `Payment ${inv.number}`, invoiceId: inv.id });
      emit(); m(); after(); toast('Payment recorded');
    }) });
}

function invoiceDialog(existing, after) {
  const next = 'INV-' + (Math.max(1030, ...S.invoices.map((i) => parseInt(i.number.replace(/\D/g, '')) || 0)) + 1);
  const due = new Date(); due.setDate(due.getDate() + 30);
  const inv = existing ? JSON.parse(JSON.stringify(existing)) : { id: uid('inv'), number: next, customerId: S.customers[0]?.id || '', date: todayISO(), due: due.toISOString().slice(0, 10), items: [{ desc: '', qty: 1, rate: 0 }], taxRate: 0, status: 'draft', paidDate: '', notes: 'Thank you for your business.' };
  const m = modal({ title: existing ? `Edit ${inv.number}` : 'New invoice', wide: true, body: `<div class="stack">
    <div class="row3"><label class="field"><span>Invoice no.</span><input class="input" data-k="number"></label><label class="field"><span>Date</span><input class="input" type="date" data-k="date"></label><label class="field"><span>Due</span><input class="input" type="date" data-k="due"></label></div>
    <div class="row2"><label class="field"><span>Customer</span><div class="hstack"><select class="input" data-k="customerId" id="iCus" style="flex:1">${S.customers.map((c) => opt(c.id, c.name, inv.customerId)).join('')}</select><button class="btn sm" id="iNewCus">${ic('user-plus')}</button></div></label>
    <label class="field"><span>Sales tax %</span><input class="input" type="number" step="0.01" data-k="taxRate" data-type="num"></label></div>
    <div class="table-wrap"><table class="t"><thead><tr><th>Description</th><th style="width:80px">Qty</th><th style="width:110px">Rate</th><th class="num" style="width:110px">Amount</th><th style="width:40px"></th></tr></thead><tbody id="iItems"></tbody></table></div>
    <div class="hstack" style="justify-content:space-between"><button class="btn sm" id="iAdd">${ic('plus')} Line item</button><strong id="iTot"></strong></div>
    <label class="field"><span>Notes / payment terms</span><textarea class="input" rows="2" data-k="notes"></textarea></label></div>`,
    foot: `${existing ? `<button class="btn danger" id="iDel" style="margin-right:auto">Delete</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn" id="iPdf">${ic('file-down')} PDF</button><button class="btn" id="iSave">Save draft</button><button class="btn primary" id="iSend">Mark as sent</button>`,
    onMount: (root) => {
      bindInputs(root, inv, () => tot());
      const tot = () => (root.querySelector('#iTot').textContent = `Total $${money(invTotal(inv))}`);
      const items = () => {
        root.querySelector('#iItems').innerHTML = inv.items.map((it, i) => `<tr><td><input class="input sm" data-i="${i}" data-f="desc" value="${esc(it.desc)}" placeholder="Labor, materials…"></td><td><input class="input sm" type="number" data-i="${i}" data-f="qty" value="${it.qty}"></td><td><input class="input sm" type="number" step="0.01" data-i="${i}" data-f="rate" value="${it.rate}"></td><td class="num" id="amt${i}">$${money(it.qty * it.rate)}</td><td><button class="btn sm ghost" data-rm="${i}" aria-label="Remove">${ic('x')}</button></td></tr>`).join('');
        root.querySelectorAll('[data-f]').forEach((inp) => (inp.oninput = () => { const it = inv.items[inp.dataset.i]; it[inp.dataset.f] = inp.dataset.f === 'desc' ? inp.value : Number(inp.value) || 0; root.querySelector('#amt' + inp.dataset.i).textContent = '$' + money(it.qty * it.rate); tot(); }));
        root.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { inv.items.splice(+b.dataset.rm, 1); if (!inv.items.length) inv.items.push({ desc: '', qty: 1, rate: 0 }); items(); }));
        tot(); icons();
      };
      items();
      root.querySelector('#iAdd').onclick = () => { inv.items.push({ desc: '', qty: 1, rate: 0 }); items(); };
      root.querySelector('#iNewCus').onclick = () => contactDialog('customer', null, (c) => { root.querySelector('#iCus').innerHTML = S.customers.map((x) => opt(x.id, x.name, c.id)).join(''); inv.customerId = c.id; });
      const save = (status) => { if (!inv.customerId) return toast('Add a customer first'); if (status) inv.status = status; const i = S.invoices.findIndex((x) => x.id === inv.id); if (i >= 0) S.invoices[i] = inv; else S.invoices.push(inv); emit(); m(); after(); toast(status === 'sent' ? 'Invoice marked as sent' : 'Invoice saved'); };
      root.querySelector('#iSave').onclick = () => save();
      root.querySelector('#iSend').onclick = () => save(inv.status === 'paid' ? 'paid' : 'sent');
      root.querySelector('#iPdf').onclick = () => invoicePDF(inv);
      root.querySelector('#iDel')?.addEventListener('click', async () => { if (await confirmDialog('Delete invoice?', 'Any recorded payment transaction stays in your books.', 'Delete', true)) { S.invoices = S.invoices.filter((x) => x.id !== inv.id); emit(); m(); after(); } });
    } });
}

async function invoicePDF(inv) {
  const c = S.customers.find((x) => x.id === inv.customerId) || {}; const a = S.accounts[0] || {};
  const sub = inv.items.reduce((s, i) => s + i.qty * i.rate, 0); const tax = sub * (inv.taxRate || 0) / 100;
  toast('Building PDF…');
  await pagesPDF([docPage({ title: `Invoice ${inv.number}`, subtitle: `${a.ownerName || S.tax.businessName}\n${(a.address1 || '')}${a.address2 ? ' · ' + a.address2 : ''}${a.phone ? ' · ' + a.phone : ''}`,
    blocks: [
      { kind: 'kv', rows: [['Bill to', c.name || ''], ['Address', (c.address || '').replace(/\n/g, ', ')], ['Invoice date', fmtDate(inv.date, 'long')], ['Due date', fmtDate(inv.due, 'long')], ['Status', inv.status.toUpperCase()]] },
      { kind: 'table', cols: [{ label: 'DESCRIPTION', x: 60 }, { label: 'QTY', x: 380, anchor: 'end' }, { label: 'RATE', x: 470, anchor: 'end' }, { label: 'AMOUNT', x: 552, anchor: 'end' }], rows: inv.items.map((i) => [i.desc, String(i.qty), '$' + money(i.rate), '$' + money(i.qty * i.rate)]) },
      { kind: 'total', label: 'Subtotal', value: '$' + money(sub) }, ...(tax ? [{ kind: 'total', label: `Tax (${inv.taxRate}%)`, value: '$' + money(tax) }] : []), { kind: 'total', label: 'Total due', value: '$' + money(sub + tax) },
      { kind: 'p', text: inv.notes || '' },
    ], footer: 'Generated with CheckForge.' })], `${inv.number}.pdf`);
}

// ================= Vendors & customers =================
const ENTITY = [['individual', 'Individual / sole prop'], ['llc', 'LLC (single-member / partnership)'], ['partnership', 'Partnership'], ['corp', 'Corporation (C or S)'], ['attorney', 'Attorney / law firm'], ['gov', 'Government / tax-exempt']];
export function renderContacts(v) {
  let tab = 'vendors';
  const draw = () => {
    const v1099 = Object.fromEntries(vendors1099().map((x) => [x.name.toLowerCase(), x]));
    v.innerHTML = header('Vendors & customers', 'Payees you write checks to and customers you invoice. Track W-9s and 1099 status as you go.', `<button class="btn primary" id="cAdd">${ic('user-plus')} Add ${tab === 'vendors' ? 'vendor' : 'customer'}</button>`) + `
    <div class="seg" style="margin-bottom:14px"><button data-tab="vendors" class="${tab === 'vendors' ? 'on' : ''}">Vendors (${S.payees.length})</button><button data-tab="customers" class="${tab === 'customers' ? 'on' : ''}">Customers (${S.customers.length})</button></div>
    <div class="card"><div class="table-wrap"><table class="t">${tab === 'vendors' ? `<thead><tr><th>Vendor</th><th>Entity type</th><th>W-9</th><th>1099</th><th class="num">Paid ${S.tax.year}</th><th></th></tr></thead><tbody>
      ${S.payees.map((p) => { const s = v1099[p.name.toLowerCase()]; return `<tr><td><div style="font-weight:600">${esc(p.name)}</div><div class="xs muted">${esc((p.address || '').replace(/\n/g, ', '))}</div></td><td class="small">${esc((ENTITY.find((e) => e[0] === p.entity) || [, '—'])[1])}</td>
        <td>${p.w9 ? '<span class="pill green">on file</span>' : '<span class="pill amber">missing</span>'}</td><td>${s?.needs ? '<span class="pill amber">1099-NEC due</span>' : p.is1099 ? '<span class="pill">tracking</span>' : '<span class="muted xs">—</span>'}</td>
        <td class="num">$${money(s?.total || 0)}</td><td style="white-space:nowrap"><button class="btn sm ghost" data-bank="${p.id}">${ic('landmark')} ${p.bank?.account ? 'ACH ····' + esc(String(p.bank.account).slice(-4)) : 'Add bank'}</button>${p.bank?.account ? `<button class="btn sm ghost" data-payach="${p.id}">${ic('send')} Pay</button>` : ''}<button class="btn sm ghost" data-ed="${p.id}" aria-label="Edit">${ic('pencil')}</button></td></tr>`; }).join('')}</tbody>`
      : `<thead><tr><th>Customer</th><th>Email</th><th class="num">Open</th><th class="num">Paid ${S.tax.year}</th><th></th></tr></thead><tbody>
      ${S.customers.map((c) => { const inv = S.invoices.filter((i) => i.customerId === c.id); return `<tr><td><div style="font-weight:600">${esc(c.name)}</div><div class="xs muted">${esc((c.address || '').replace(/\n/g, ', '))}</div></td><td class="small">${esc(c.email || '')}</td>
        <td class="num">$${money(inv.filter((i) => i.status === 'sent').reduce((s, i) => s + invTotal(i), 0))}</td><td class="num">$${money(S.transactions.filter((t) => t.type === 'income' && t.party === c.name && inYear(t.date, S.tax.year)).reduce((s, t) => s + +t.amount, 0))}</td>
        <td style="white-space:nowrap"><button class="btn sm ghost" data-bank="${c.id}">${ic('landmark')} ${c.bank?.account ? (c.bank.auth?.on ? 'ACH authorized' : 'ACH · no auth') : 'Add bank'}</button><button class="btn sm ghost" data-ed="${c.id}" aria-label="Edit">${ic('pencil')}</button></td></tr>`; }).join('') || '<tr><td colspan="5" class="empty">No customers yet.</td></tr>'}</tbody>`}</table></div></div>`;
    v.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; draw(); }));
    v.querySelector('#cAdd').onclick = () => contactDialog(tab === 'vendors' ? 'vendor' : 'customer', null, draw);
    v.querySelectorAll('[data-bank]').forEach((b) => (b.onclick = () => bankDialog((tab === 'vendors' ? S.payees : S.customers).find((x) => x.id === b.dataset.bank), tab === 'vendors' ? 'vendor' : 'customer', draw)));
    v.querySelectorAll('[data-payach]').forEach((b) => (b.onclick = () => go('ach', 'pay-' + b.dataset.payach)));
    v.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => contactDialog(tab === 'vendors' ? 'vendor' : 'customer', (tab === 'vendors' ? S.payees : S.customers).find((x) => x.id === b.dataset.ed), draw)));
    icons();
  };
  draw();
}

export function contactDialog(kind, existing, after) {
  const vend = kind === 'vendor';
  const c = existing ? { ...existing } : vend ? { id: uid('p'), name: '', address: '', entity: 'individual', is1099: true, w9: false, tin: '', email: '' } : { id: uid('cus'), name: '', email: '', address: '' };
  const m = modal({ title: `${existing ? 'Edit' : 'Add'} ${kind}`, body: `<div class="stack">
    <label class="field"><span>Name</span><input class="input" data-k="name"></label>
    <label class="field"><span>Address</span><textarea class="input" rows="2" data-k="address"></textarea></label>
    <label class="field"><span>Email</span><input class="input" type="email" data-k="email"></label>
    ${vend ? `<label class="field"><span>Entity type (from their W-9)</span><select class="input" data-k="entity">${ENTITY.map(([k, l]) => opt(k, l, c.entity)).join('')}</select></label>
    <div class="row2"><label class="field"><span>TIN (last 4 shown)</span><input class="input" data-k="tin" placeholder="***-**-1234"></label><div class="stack" style="gap:6px;justify-content:flex-end"><label class="check-inline"><input type="checkbox" data-k="w9"> W-9 on file</label><label class="check-inline"><input type="checkbox" data-k="is1099"> Track for 1099-NEC</label></div></div>
    <p class="hint">Corporations generally don't get a 1099-NEC, except attorneys. Payments by card or PayPal are reported by the processor on 1099-K, so they're excluded.</p>` : ''}</div>`,
    foot: `${existing ? `<button class="btn danger" id="cDel" style="margin-right:auto">Delete</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="cSave">Save</button>`,
    onMount: (root) => {
      bindInputs(root, c);
      root.querySelector('#cSave').onclick = () => { if (!c.name.trim()) return toast('Enter a name'); const list = vend ? S.payees : S.customers; const i = list.findIndex((x) => x.id === c.id); if (i >= 0) list[i] = c; else list.push(c); emit(); m(); after(c); };
      root.querySelector('#cDel')?.addEventListener('click', async () => { if (await confirmDialog(`Delete ${c.name}?`, 'Past checks and transactions are kept.', 'Delete', true)) { if (vend) S.payees = S.payees.filter((x) => x.id !== c.id); else S.customers = S.customers.filter((x) => x.id !== c.id); emit(); m(); after(c); } });
    } });
}

// ================= Reports =================
export function renderReports(v) {
  let year = S.tax.year;
  const draw = () => {
    const sum = yearSummary(year); const m = monthly(year); const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const exp = Object.entries(sum.byCat).filter(([k]) => k !== 'nonded' && (catById(k)?.type === 'expense' || k === '_unexp')).map(([k, val]) => [k === '_unexp' ? 'Uncategorized' : catById(k).name, val, catById(k)?.line || '']).sort((a, b) => b[1] - a[1]);
    const inc = Object.entries(sum.byCat).filter(([k]) => catById(k)?.type === 'income' || k === '_uninc').map(([k, val]) => [k === '_uninc' ? 'Uncategorized income' : catById(k).name, val]);
    const maxE = Math.max(1, ...exp.map((e) => e[1]));
    const years = [...new Set([S.tax.year, ...S.transactions.map((t) => +t.date.slice(0, 4))])].sort().reverse();
    v.innerHTML = header('Reports', 'Profit & loss, spending by category and month-by-month cash flow.', `<select class="input" id="rY">${years.map((y) => opt(y, y, year)).join('')}</select><button class="btn" id="rCsv">${ic('download')} CSV</button><button class="btn primary" id="rPdf">${ic('file-down')} P&L PDF</button>`) + `
    <div class="split"><div class="card"><div class="card-h"><h3>Profit & loss · ${year}</h3></div><div class="card-b">
      <table class="t"><tbody>
        <tr><td colspan="2" style="font-weight:700">Income</td></tr>${inc.map(([n, val]) => `<tr><td style="padding-left:20px">${esc(n)}</td><td class="num">$${money(val)}</td></tr>`).join('')}
        <tr><td style="font-weight:600">Total income</td><td class="num" style="font-weight:600">$${money(sum.income)}</td></tr>
        <tr><td colspan="2" style="font-weight:700;padding-top:14px">Expenses</td></tr>${exp.map(([n, val]) => `<tr><td style="padding-left:20px">${esc(n)}</td><td class="num">$${money(val)}</td></tr>`).join('')}
        <tr><td style="font-weight:600">Total expenses</td><td class="num" style="font-weight:600">$${money(sum.expenses)}</td></tr>
        <tr><td style="font-weight:700;font-size:1.05em;padding-top:12px">Net income (books)</td><td class="num" style="font-weight:700;font-size:1.05em;padding-top:12px">$${money(sum.income - sum.expenses)}</td></tr>
        <tr><td class="xs muted" colspan="2">Owner draws / personal (not on P&L): $${money(sum.nonded)} · Schedule C net after 50% meals limit and mileage: $${money(sum.net)}</td></tr>
      </tbody></table></div></div>
      <div class="stack"><div class="card"><div class="card-h"><h3>Expenses by category</h3></div><div class="card-b stack" style="gap:10px">
        ${exp.map(([n, val]) => `<div><div class="hstack small" style="justify-content:space-between;margin-bottom:4px"><span>${esc(n)}</span><span class="num">$${money(val)}</span></div><div class="hbar"><div style="width:${(val / maxE) * 100}%"></div></div></div>`).join('') || '<div class="empty">No expenses this year.</div>'}</div></div>
      <div class="card"><div class="card-h"><h3>Monthly</h3></div><div class="table-wrap"><table class="t"><thead><tr><th>Month</th><th class="num">In</th><th class="num">Out</th><th class="num">Net</th></tr></thead><tbody>
        ${m.map((x, i) => (x.inc || x.exp ? `<tr><td>${mon[i]}</td><td class="num">$${money(x.inc)}</td><td class="num">$${money(x.exp)}</td><td class="num" style="color:${x.inc - x.exp < 0 ? 'var(--danger)' : 'inherit'}">$${money(x.inc - x.exp)}</td></tr>` : '')).join('')}</tbody></table></div></div></div></div>`;
    v.querySelector('#rY').onchange = (e) => { year = +e.target.value; draw(); };
    v.querySelector('#rCsv').onclick = () => downloadCSV([['Profit & loss', year], [], ['Income'], ...inc.map(([n, val]) => [n, val.toFixed(2)]), ['Total income', sum.income.toFixed(2)], [], ['Expenses', '', 'Schedule C line'], ...exp.map(([n, val, l]) => [n, val.toFixed(2), l]), ['Total expenses', sum.expenses.toFixed(2)], [], ['Net income', (sum.income - sum.expenses).toFixed(2)], [], ['Month', 'In', 'Out'], ...m.map((x, i) => [mon[i], x.inc.toFixed(2), x.exp.toFixed(2)])], `checkforge-pnl-${year}.csv`);
    v.querySelector('#rPdf').onclick = async () => { toast('Building PDF…'); await pagesPDF([docPage({ title: `Profit & Loss · ${year}`, subtitle: `${S.tax.businessName}\nGenerated ${fmtDate(todayISO(), 'long')}`, blocks: [
      { kind: 'h', text: 'Income' }, { kind: 'kv', rows: [...inc.map(([n, val]) => [n, '$' + money(val)]), ['Total income', '$' + money(sum.income)]] },
      { kind: 'h', text: 'Expenses' }, { kind: 'kv', rows: [...exp.map(([n, val]) => [n, '$' + money(val)]), ['Total expenses', '$' + money(sum.expenses)]] },
      { kind: 'total', label: 'Net income', value: '$' + money(sum.income - sum.expenses) }], footer: 'Prepared from CheckForge books. Not reviewed or audited.' })], `pnl-${year}.pdf`); };
    icons();
  };
  draw();
}
