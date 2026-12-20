// ACH payments: pay vendors (credits) and collect from customers (debits) via a Nacha file uploaded to the user's bank.
import { S, emit, getAccount, checkingAccounts, catById } from './state.js';
import { esc, money, uid, fmtDate, todayISO, downloadBlob } from './util.js';
import { icons, ic, toast, modal, confirmDialog, opt, bindInputs } from './ui.js';
import { arSummary } from './ledger.js';
import { buildNACHA, verifyNACHA, validABA, nextBankingDay, isBankingDay, sameDayLimit, RETURN_CODES } from './nacha.js';
import { docPage, contactDialog } from './books.js';
import { pagesPDF } from './pdf.js';
import { header, go } from './app.js';
import { hasTier, FEATURE_TIER, PLAN } from './plan.js';

const ach = () => (S.ach ||= { payments: [], batches: [], fileSeq: {} });
const mask = (n) => (n ? `····${String(n).slice(-4)}` : '—');
const contactsFor = (dir) => (dir === 'credit' ? S.payees : S.customers);
const findContact = (p) => (p.contactType === 'vendor' ? S.payees : S.customers).find((c) => c.id === p.contactId);
const achAccounts = () => checkingAccounts().filter((a) => a.ach?.enabled);
const PURPOSES = { vendor: ['Vendor / bill payment', 'VENDOR PAY'], payroll: ['Payroll / wages (uses PAYROLL)', 'PAYROLL'], refund: ['Refund to customer', 'REFUND'], reimb: ['Expense reimbursement', 'REIMBURSE'], invoice: ['Invoice payment', 'INVOICE'], service: ['Recurring service fee', 'SERVICE'], other: ['Other', 'PAYMENT'] };

export function secFor(p, contact) {
  const holder = contact?.bank?.holder || 'business';
  if (holder === 'business') return 'CCD';
  if (p.direction === 'debit' && contact?.bank?.auth?.method === 'online') return 'WEB';
  return 'PPD';
}

// ---------- Risk checks (Nacha 2026 fraud-monitoring rules expect risk-based review of every outgoing entry) ----------
export function riskChecks(p, contact) {
  const out = []; const b = contact?.bank || {};
  const amt = +p.amount || 0;
  if (!validABA(b.routing)) out.push({ level: 'block', text: 'Routing number is missing or fails the ABA check-digit test.' });
  if (!b.account) out.push({ level: 'block', text: 'Account number is missing.' });
  if (b.rejected) out.push({ level: 'block', text: `The bank returned the last payment to these details (${b.rejected}). Get updated bank details from ${contact.name}.` });
  if (p.direction === 'debit' && !b.auth?.on) out.push({ level: 'block', text: 'No authorization on file. You need the customer\'s signed (or online) authorization before debiting their account.' });
  if (p.sameDay && amt > sameDayLimit(p.effectiveDate)) out.push({ level: 'block', text: `Same-day ACH is limited to $${money(sameDayLimit(p.effectiveDate))} per payment.` });
  if (!p.prenote && !(amt > 0)) out.push({ level: 'block', text: 'Enter an amount.' });
  const history = ach().payments.filter((x) => x.id !== p.id && x.contactId === p.contactId && ['sent', 'uploaded'].includes(x.status) && !x.prenote);
  const sameBank = history.filter((x) => x.routing === b.routing && x.account === b.account);
  const changedDays = b.changedAt ? (Date.now() - new Date(b.changedAt)) / 864e5 : 999;
  if (b.routing && changedDays < 30) out.push({ level: 'verify', key: 'changed', text: `Bank details were changed ${Math.max(0, Math.round(changedDays))} day(s) ago. Changed bank instructions are the #1 sign of business-email-compromise fraud — verify by phone before sending.` });
  else if (b.routing && !sameBank.length) out.push({ level: 'verify', key: 'newbank', text: 'First ACH payment to these bank details. Confirm them by calling the payee at a phone number you already had — not one from an email or invoice asking you to pay.' });
  const prior = S.transactions.filter((t) => t.party === contact?.name && t.type === (p.direction === 'credit' ? 'expense' : 'income')).map((t) => +t.amount);
  if (prior.length >= 2 && amt > 1000) { const avg = prior.reduce((s, x) => s + x, 0) / prior.length; if (amt > avg * 3) out.push({ level: 'verify', key: 'unusual', text: `This is ${(amt / avg).toFixed(1)}× your average payment with ${contact.name} ($${money(avg)}).` }); }
  const dup = ach().payments.find((x) => x.id !== p.id && x.contactId === p.contactId && Math.abs((+x.amount || 0) - amt) < 0.005 && x.status !== 'cancelled' && Math.abs(new Date(x.effectiveDate) - new Date(p.effectiveDate)) < 10 * 864e5);
  if (dup && amt) out.push({ level: 'verify', key: 'dup', text: `Possible duplicate: a $${money(amt)} payment to ${contact.name} is already ${dup.status} for ${fmtDate(dup.effectiveDate)}.` });
  if (p.effectiveDate && !isBankingDay(p.effectiveDate)) out.push({ level: 'block', text: `${fmtDate(p.effectiveDate)} isn't a banking day. Next banking day: ${fmtDate(nextBankingDay(p.effectiveDate, 0))}.` });
  if (p.effectiveDate && p.effectiveDate < todayISO()) out.push({ level: 'block', text: 'The effective date is in the past.' });
  return out;
}

// ================= Main view =================
export function renderACH(v, param) {
  if (FEATURE_TIER.ach && !hasTier(FEATURE_TIER.ach)) {
    v.innerHTML = header('ACH payments', 'Pay vendors and collect from customers straight from bank to bank.') + `
    <div class="card locked-card"><div class="card-b stack">
      <div class="locked-ic">${ic('lock')}</div>
      <h2>ACH payments come with Evil Genius Mode</h2>
      <p class="muted">Send and collect bank-to-bank payments without printing a check. CheckForge builds the Nacha file your bank accepts and runs fraud checks before anything goes out.</p>
      <ul class="pro-list">${['Pay vendors and contractors by direct deposit', 'Collect from customers with signed debit authorizations', 'Prenotes, Same Day ACH and return-code tracking', 'Fraud checks for new or changed bank details'].map((x) => `<li>${ic('check')} ${x}</li>`).join('')}</ul>
      <div class="hstack"><button class="btn primary" data-go-pro>${ic('sparkles')} Turn on Evil Genius Mode · ${PLAN.prices.monthly.label}/mo</button></div>
    </div></div>`;
    return;
  }
  const A = ach();
  const queued = A.payments.filter((p) => p.status === 'queued');
  const sum = (list, d) => list.filter((p) => p.direction === d).reduce((s, p) => s + (+p.amount || 0), 0);
  const recent = A.payments.filter((p) => ['sent', 'uploaded'].includes(p.status) && (Date.now() - new Date(p.effectiveDate)) / 864e5 < 31);
  const returns = A.payments.filter((p) => p.status === 'returned').length;
  const ready = achAccounts();
  let sel = new Set(queued.filter((p) => !riskChecks(p, findContact(p)).some((r) => r.level === 'block')).map((p) => p.id));
  let fromId = ready[0]?.id || '';

  v.innerHTML = header('ACH payments', 'Pay vendors and collect from customers straight from bank to bank. CheckForge builds a Nacha-format file you upload to your bank\'s ACH portal.',
    `<button class="btn" id="achCollect">${ic('download')} Collect a payment</button><button class="btn primary" id="achPay">${ic('send')} Pay someone</button>`) + `
  ${!ready.length ? `<div class="card" style="margin-bottom:16px;border-color:var(--warn)"><div class="card-b hstack" style="justify-content:space-between"><div><div style="font-weight:600">Set up ACH for one of your checking accounts</div><div class="small muted">Your bank must approve you for ACH origination first. They'll give you a Company ID and file settings to enter here.</div></div><button class="btn primary" id="achSetup0">${ic('settings')} Set up ACH</button></div></div>` : ''}
  ${ready.some((a) => a.ach.demo) ? `<div class="notice" style="margin-bottom:16px">${ic('info')} <span>Demo ACH settings are loaded for <strong>${esc(ready.find((a) => a.ach.demo).label)}</strong>. Replace them with the values from your bank before uploading a real file. <button class="btn sm ghost" data-setup="${ready.find((a) => a.ach.demo).id}">Edit ACH settings</button></span></div>` : ''}
  <div class="grid g4" style="margin-bottom:16px">
    <div class="card kpi"><div class="label">Ready to pay</div><div class="value">$${money(sum(queued, 'credit'))}</div><div class="delta">${queued.filter((p) => p.direction === 'credit').length} payments queued</div></div>
    <div class="card kpi"><div class="label">Ready to collect</div><div class="value">$${money(sum(queued, 'debit'))}</div><div class="delta">${queued.filter((p) => p.direction === 'debit').length} debits queued</div></div>
    <div class="card kpi"><div class="label">Sent · last 30 days</div><div class="value">$${money(sum(recent, 'credit') + sum(recent, 'debit'))}</div><div class="delta">${recent.length} entries</div></div>
    <div class="card kpi"><div class="label">Returns</div><div class="value">${returns}</div><div class="delta">${returns ? 'Review returned payments below' : 'No returned payments'}</div></div>
  </div>
  <div class="card" style="margin-bottom:16px"><div class="card-h"><h3>Ready to send</h3><span class="xs muted" id="achSelInfo"></span></div>
    <div class="table-wrap"><table class="t"><thead><tr><th style="width:30px"></th><th>Type</th><th>To / from</th><th>Bank</th><th>Effective</th><th>Checks</th><th class="num">Amount</th><th></th></tr></thead><tbody id="achQ"></tbody></table></div>
    <div class="card-b hstack" style="justify-content:space-between;border-top:1px solid var(--line)">
      <div class="hstack"><label class="small muted" for="achFrom">From account</label><select class="input sm" id="achFrom" style="width:auto">${ready.map((a) => opt(a.id, `${a.label} · ${a.bankName}`, fromId)).join('') || '<option value="">No ACH-enabled account</option>'}</select>${ready.length ? `<button class="btn sm ghost" data-setup="${fromId}" id="achEditSet">${ic('settings')} ACH settings</button>` : ''}</div>
      <button class="btn primary" id="achBuild">${ic('file-down')} Create bank file</button></div></div>
  <div class="card" style="margin-bottom:16px"><div class="card-h"><h3>Bank files</h3><span class="xs muted">${A.batches.length} created</span></div>
    <div class="table-wrap"><table class="t"><thead><tr><th>Created</th><th>File</th><th>Effective</th><th class="num">Entries</th><th class="num">Debits</th><th class="num">Credits</th><th>Status</th><th></th></tr></thead><tbody>
    ${[...A.batches].reverse().map((b) => `<tr><td>${fmtDate(b.createdAt.slice(0, 10))}</td><td class="small"><span class="mono">${esc(b.fileName)}</span><div class="xs muted">${esc(getAccount(b.accountId)?.label || '')}</div></td><td class="small">${[...new Set(b.summary.map((s) => fmtDate(s.effectiveDate)))].join(', ')}</td>
      <td class="num">${b.totals.entries}</td><td class="num">$${money(b.totals.debit)}</td><td class="num">$${money(b.totals.credit)}</td><td>${b.status === 'uploaded' ? `<span class="pill green">uploaded ${fmtDate(b.uploadedAt)}</span>` : '<span class="pill amber">ready to upload</span>'}</td>
      <td style="white-space:nowrap"><button class="btn sm" data-dl="${b.id}">${ic('download')} File</button><button class="btn sm" data-rep="${b.id}">${ic('file-text')} Report</button>${b.status !== 'uploaded' ? `<button class="btn sm" data-up="${b.id}">Mark uploaded</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">No bank files yet. Queue payments above, then create a file.</td></tr>'}
    </tbody></table></div></div>
  <div class="card" style="margin-bottom:16px"><div class="card-h"><h3>Sent & returned</h3></div>
    <div class="table-wrap"><table class="t"><thead><tr><th>Effective</th><th>Type</th><th>To / from</th><th>Bank</th><th>SEC</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead><tbody>
    ${A.payments.filter((p) => ['sent', 'uploaded', 'returned'].includes(p.status)).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate)).slice(0, 40).map((p) => `<tr><td>${fmtDate(p.effectiveDate)}</td><td>${dirPill(p)}</td><td>${esc(p.name)}${p.memo ? `<div class="xs muted">${esc(p.memo)}</div>` : ''}</td><td class="small">${esc(p.acctType)} ${mask(p.account)}</td><td class="small">${p.sec}</td><td class="num">$${money(p.amount)}</td>
      <td>${p.status === 'returned' ? `<span class="pill red">returned ${esc(p.returnCode)}</span>` : '<span class="pill green">sent</span>'}</td><td>${p.status !== 'returned' && !p.prenote ? `<button class="btn sm ghost" data-ret="${p.id}">Record return</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">Nothing sent yet.</td></tr>'}
    </tbody></table></div></div>
  <details class="card"><summary class="card-h" style="cursor:pointer"><h3>${ic('shield-check')} How ACH works here · rules you're responsible for</h3></summary><div class="card-b small stack" style="gap:8px">
    <div><strong>1. Get approved.</strong> Ask your bank for "ACH origination" on your business account. They'll set a daily limit and give you a Company ID and file settings (immediate origin/destination). Enter them in ACH settings.</div>
    <div><strong>2. Add bank details.</strong> Add routing and account numbers to vendors (to pay them) or customers (to collect). For collections you need the customer's authorization — CheckForge generates the form.</div>
    <div><strong>3. Queue and review.</strong> Every payment is risk-checked: new or recently changed bank details, unusual amounts and possible duplicates must be verified before they go in a file.</div>
    <div><strong>4. Create the file and upload it</strong> to your bank's ACH or "file upload" page. Money moves on the effective date (standard ACH settles in 1–2 banking days; same-day if your bank offers it). Record any returns your bank reports.</div>
    <div class="muted">Since March 20, 2026, payroll credits to employees must use the description PAYROLL, and since June 22, 2026 every business that originates ACH must have risk-based fraud monitoring in place (Nacha). Same-day ACH is limited to $1 million per payment until Sept. 17, 2027, when it rises to $10 million. This is guidance, not legal advice — your bank's ACH agreement controls.</div>
  </div></details>`;

  const drawQ = () => {
    const rows = A.payments.filter((p) => p.status === 'queued').sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
    v.querySelector('#achQ').innerHTML = rows.map((p) => { const c = findContact(p); const r = riskChecks(p, c); const blk = r.filter((x) => x.level === 'block'); const ver = r.filter((x) => x.level === 'verify'); const verified = ver.every((x) => p.verified?.[x.key]);
      return `<tr><td><input type="checkbox" data-sel="${p.id}" ${sel.has(p.id) ? 'checked' : ''} ${blk.length ? 'disabled' : ''} aria-label="Include in file"></td><td>${dirPill(p)}</td>
      <td><div style="font-weight:600">${esc(p.name)}</div>${p.memo ? `<div class="xs muted">${esc(p.memo)}</div>` : ''}</td><td class="small">${esc(c?.bank?.acctType || '')} ${mask(c?.bank?.account)}<div class="xs muted">${secFor(p, c)} · ${esc(p.description)}</div></td>
      <td class="small">${fmtDate(p.effectiveDate)}${p.sameDay ? ' <span class="pill blue">same day</span>' : ''}</td>
      <td>${blk.length ? `<span class="pill red" title="${esc(blk.map((x) => x.text).join(' '))}">${blk.length} problem${blk.length > 1 ? 's' : ''}</span>` : ver.length ? `<span class="pill ${verified ? 'green' : 'amber'}" title="${esc(ver.map((x) => x.text).join(' '))}">${verified ? 'verified' : 'verify'}</span>` : '<span class="pill green">ok</span>'}</td>
      <td class="num">${p.prenote ? '<span class="xs muted">$0 test</span>' : '$' + money(p.amount)}</td>
      <td style="white-space:nowrap"><button class="btn sm ghost" data-ed="${p.id}" aria-label="Review">${ic('pencil')}</button><button class="btn sm ghost" data-cx="${p.id}" aria-label="Cancel payment">${ic('x')}</button></td></tr>`; }).join('') || `<tr><td colspan="8" class="empty">Nothing queued. Use "Pay someone" or "Collect a payment".</td></tr>`;
    const chosen = rows.filter((p) => sel.has(p.id));
    v.querySelector('#achSelInfo').textContent = `${chosen.length} selected · credits $${money(sum(chosen, 'credit'))} · debits $${money(sum(chosen, 'debit'))}`;
    v.querySelectorAll('[data-sel]').forEach((c) => (c.onchange = () => { c.checked ? sel.add(c.dataset.sel) : sel.delete(c.dataset.sel); drawQ(); }));
    v.querySelectorAll('#achQ [data-ed]').forEach((b) => (b.onclick = () => paymentDialog(null, A.payments.find((x) => x.id === b.dataset.ed), redraw)));
    v.querySelectorAll('[data-cx]').forEach((b) => (b.onclick = async () => { if (!(await confirmDialog('Cancel this payment?', 'It will be removed from the queue.', 'Cancel payment', true))) return; const p = A.payments.find((x) => x.id === b.dataset.cx); p.status = 'cancelled'; emit(); redraw(); }));
    icons();
  };
  const redraw = () => { renderACH(v); icons(); };
  drawQ();
  v.querySelector('#achPay').onclick = () => paymentDialog('credit', null, redraw);
  v.querySelector('#achCollect').onclick = () => paymentDialog('debit', null, redraw);
  v.querySelector('#achSetup0')?.addEventListener('click', () => { const a = checkingAccounts()[0]; if (a) achSettingsDialog(a, redraw); });
  v.querySelectorAll('[data-setup]').forEach((b) => (b.onclick = () => achSettingsDialog(getAccount(b.dataset.setup) || ready[0], redraw)));
  v.querySelector('#achFrom').onchange = (e) => { fromId = e.target.value; const b = v.querySelector('#achEditSet'); if (b) b.dataset.setup = fromId; };
  v.querySelector('#achBuild').onclick = () => { const ids = [...sel].filter((id) => A.payments.find((p) => p.id === id)?.status === 'queued'); if (!fromId) return toast('Set up ACH for a checking account first'); if (!ids.length) return toast('Select at least one payment'); createFile(getAccount(fromId), ids, redraw); };
  v.querySelectorAll('[data-dl]').forEach((b) => (b.onclick = () => { const bt = A.batches.find((x) => x.id === b.dataset.dl); downloadBlob(new Blob([bt.text], { type: 'text/plain' }), bt.fileName); }));
  v.querySelectorAll('[data-rep]').forEach((b) => (b.onclick = () => batchReport(A.batches.find((x) => x.id === b.dataset.rep))));
  v.querySelectorAll('[data-up]').forEach((b) => (b.onclick = () => { const bt = A.batches.find((x) => x.id === b.dataset.up); bt.status = 'uploaded'; bt.uploadedAt = todayISO(); for (const p of A.payments) if (p.batchId === bt.id && p.status === 'sent') p.status = 'uploaded'; emit(); redraw(); toast('Marked as uploaded'); }));
  v.querySelectorAll('[data-ret]').forEach((b) => (b.onclick = () => returnDialog(A.payments.find((x) => x.id === b.dataset.ret), redraw)));
  if (param && param.startsWith('collect-')) { const inv = S.invoices.find((i) => i.id === param.slice(8)); if (inv) paymentDialog('debit', null, redraw, { invoiceId: inv.id, contactId: inv.customerId }); try { history.replaceState(null, '', '#ach'); } catch (e) {} }
  if (param && param.startsWith('pay-')) { paymentDialog('credit', null, redraw, { contactId: param.slice(4) }); try { history.replaceState(null, '', '#ach'); } catch (e) {} }
}
const dirPill = (p) => (p.prenote ? '<span class="pill">prenote</span>' : p.direction === 'credit' ? '<span class="pill">pay</span>' : '<span class="pill blue">collect</span>');

// ================= Payment dialog =================
function paymentDialog(direction, existing, after, preset = {}) {
  const A = ach();
  const dir = existing?.direction || direction;
  const list = contactsFor(dir);
  const today = todayISO();
  const p = existing ? { ...existing, verified: { ...(existing.verified || {}) } } : { id: uid('ach'), direction: dir, contactType: dir === 'credit' ? 'vendor' : 'customer', contactId: preset.contactId || list[0]?.id || '', amount: 0, effectiveDate: nextBankingDay(today), sameDay: false, memo: '', purpose: dir === 'credit' ? 'vendor' : 'invoice', description: '', invoiceId: preset.invoiceId || '', prenote: false, status: 'queued', verified: {}, createdAt: new Date().toISOString() };
  const fill = () => { const inv = S.invoices.find((i) => i.id === p.invoiceId); if (inv) { p.amount = +arSummary().total(inv).toFixed(2); p.memo = `${inv.number}`; } };
  if (preset.invoiceId) fill();
  const close = modal({ title: existing ? 'Review ACH payment' : dir === 'credit' ? 'Pay someone by ACH' : 'Collect a payment by ACH', wide: true,
    body: `<div class="grid g2"><div class="stack">
      <div class="row2" style="align-items:end"><label class="field"><span>${dir === 'credit' ? 'Pay to (vendor)' : 'Collect from (customer)'}</span><select class="input" id="pC">${list.map((c) => opt(c.id, `${c.name}${c.bank?.account ? ' · ' + mask(c.bank.account) : ' · no bank info'}`, p.contactId)).join('')}</select></label>
        <div class="hstack"><button class="btn sm" id="pBank">${ic('landmark')} Bank details</button><button class="btn sm ghost" id="pNew">${ic('user-plus')} New</button></div></div>
      <div id="pBankInfo" class="small"></div>
      ${dir === 'debit' ? `<label class="field"><span>For invoice (optional)</span><select class="input" id="pInv">${opt('', '— none —', p.invoiceId)}</select></label>` : ''}
      <div class="row2"><label class="field"><span>Amount ($)</span><input class="input mono" data-k="amount" data-type="num" type="number" step="0.01" min="0" id="pAmt"></label>
        <label class="field"><span>Purpose</span><select class="input" data-k="purpose">${Object.entries(PURPOSES).filter(([k]) => (dir === 'credit' ? !['invoice', 'service'].includes(k) : ['invoice', 'service', 'other'].includes(k))).map(([k, [l]]) => opt(k, l, p.purpose)).join('')}</select></label></div>
      <div class="row2"><label class="field"><span>Effective date</span><input class="input" type="date" data-k="effectiveDate" id="pDate" min="${today}"></label>
        <label class="check-inline" style="align-self:end;padding-bottom:9px"><input type="checkbox" data-k="sameDay" id="pSame"> Same-day ACH</label></div>
      <label class="field"><span>Remittance note (sent with the payment, optional)</span><input class="input" data-k="memo" maxlength="80" placeholder="e.g. INV 4471 · Rough-in"></label>
      <label class="field"><span>Bank statement description (10 characters)</span><input class="input mono" data-k="description" id="pDesc" maxlength="10"></label>
      <label class="check-inline" id="pPreWrap"><input type="checkbox" id="pPre"> Send a $0 test (prenote) first and hold the real payment 3 banking days</label>
    </div><div class="stack"><div class="card" style="box-shadow:none"><div class="card-h"><h3>${ic('shield-check')} Payment review</h3><span class="xs muted" id="pSec"></span></div><div class="card-b stack" id="pRisk" style="gap:8px"></div></div></div></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="pSave">${existing ? 'Save' : 'Add to queue'}</button>`,
    onMount: (m, closeFn) => {
      const contact = () => list.find((c) => c.id === p.contactId);
      const draw = () => {
        const c = contact(); const b = c?.bank || {};
        if (!p.description || Object.values(PURPOSES).some(([, d]) => d === p.description)) p.description = PURPOSES[p.purpose]?.[1] || 'PAYMENT';
        if (p.purpose === 'payroll') p.description = 'PAYROLL';
        m.querySelector('#pDesc').value = p.description; m.querySelector('#pDesc').disabled = p.purpose === 'payroll';
        m.querySelector('#pBankInfo').innerHTML = c ? (b.account ? `<span class="muted">Bank on file:</span> ${esc(b.acctType || 'checking')} ${mask(b.account)} · routing ${esc(b.routing || '—')} · ${b.holder === 'individual' ? 'personal account' : 'business account'}${dir === 'debit' ? ` · ${b.auth?.on ? `<span class="pill green">authorized ${fmtDate(b.auth.date)}</span>` : '<span class="pill red">no authorization</span>'}` : ''}` : '<span style="color:var(--warn)">No bank details yet — click "Bank details" to add them.</span>') : '<span class="muted">Add a contact first.</span>';
        const inv = m.querySelector('#pInv');
        if (inv) inv.innerHTML = opt('', '— none —', p.invoiceId) + S.invoices.filter((i) => i.customerId === p.contactId && i.status !== 'paid').map((i) => opt(i.id, `${i.number} · due ${fmtDate(i.due)}`, p.invoiceId)).join('');
        const same = m.querySelector('#pSame'); const acct = achAccounts()[0];
        same.disabled = acct && !acct.ach.sameDay; same.parentElement.title = same.disabled ? 'Your ACH settings say your bank doesn\'t offer same-day ACH' : '';
        const firstTime = !A.payments.some((x) => x.id !== p.id && x.contactId === p.contactId && x.routing === b.routing && x.account === b.account && x.status !== 'cancelled');
        m.querySelector('#pPreWrap').style.display = firstTime && !existing ? '' : 'none';
        m.querySelector('#pSec').textContent = c ? `${secFor(p, c)} entry` : '';
        const r = riskChecks(p, c);
        m.querySelector('#pRisk').innerHTML = r.length ? r.map((x) => `<div class="risk ${x.level}">${ic(x.level === 'block' ? 'octagon-x' : 'triangle-alert')}<div><div>${esc(x.text)}</div>${x.level === 'verify' ? `<label class="check-inline xs" style="margin-top:4px"><input type="checkbox" data-ver="${x.key}" ${p.verified[x.key] ? 'checked' : ''}> I verified this${x.key === 'newbank' || x.key === 'changed' ? ' by phone' : ''}</label>` : ''}</div></div>`).join('')
          : `<div class="risk ok">${ic('circle-check')}<div>No issues found. Bank details match previous payments and the amount looks normal.</div></div>`;
        m.querySelector('#pRisk').insertAdjacentHTML('beforeend', `<div class="xs muted">${secFor(p, c) === 'CCD' ? 'CCD: business-to-business entry.' : secFor(p, c) === 'WEB' ? 'WEB: consumer debit authorized online — the account must be validated before first use.' : 'PPD: entry to a personal account.'} Standard ACH settles in 1–2 banking days.</div>`);
        m.querySelectorAll('[data-ver]').forEach((cb) => (cb.onchange = () => { p.verified[cb.dataset.ver] = cb.checked ? new Date().toISOString() : undefined; }));
        icons();
      };
      bindInputs(m, p, (k) => { if (k === 'sameDay') { if (p.sameDay) { p.effectiveDate = isBankingDay(today) ? today : nextBankingDay(today, 0); } else p.effectiveDate = nextBankingDay(today); m.querySelector('#pDate').value = p.effectiveDate; } draw(); });
      m.querySelector('#pC').onchange = (e) => { p.contactId = e.target.value; p.invoiceId = ''; p.verified = {}; draw(); };
      m.querySelector('#pInv')?.addEventListener('change', (e) => { p.invoiceId = e.target.value; fill(); m.querySelector('#pAmt').value = p.amount; bindVals(); draw(); });
      const bindVals = () => { m.querySelector('[data-k="memo"]').value = p.memo; };
      m.querySelector('#pBank').onclick = () => { const c = contact(); if (c) bankDialog(c, dir === 'credit' ? 'vendor' : 'customer', draw); };
      m.querySelector('#pNew').onclick = () => contactDialog(dir === 'credit' ? 'vendor' : 'customer', null, (c) => { p.contactId = c.id; m.querySelector('#pC').innerHTML = list.map((x) => opt(x.id, `${x.name}${x.bank?.account ? ' · ' + mask(x.bank.account) : ' · no bank info'}`, p.contactId)).join(''); bankDialog(c, dir === 'credit' ? 'vendor' : 'customer', draw); });
      m.querySelector('#pSave').onclick = () => {
        const c = contact(); if (!c) return toast('Pick a contact');
        const r = riskChecks(p, c);
        const blk = r.filter((x) => x.level === 'block'); if (blk.length) return toast(blk[0].text, 4000);
        const un = r.filter((x) => x.level === 'verify' && !p.verified[x.key]); if (un.length) return toast('Tick each review item to confirm you verified it', 3500);
        Object.assign(p, { name: c.name, routing: c.bank.routing, account: c.bank.account, acctType: c.bank.acctType || 'checking', sec: secFor(p, c), risk: r.map((x) => x.text) });
        const i = A.payments.findIndex((x) => x.id === p.id); if (i >= 0) A.payments[i] = p; else A.payments.push(p);
        if (m.querySelector('#pPre').checked && !existing) {
          A.payments.push({ ...p, id: uid('ach'), prenote: true, amount: 0, memo: '', invoiceId: '', sameDay: false, effectiveDate: nextBankingDay(today), verified: { ...p.verified } });
          p.effectiveDate = nextBankingDay(nextBankingDay(today), 3); p.sameDay = false;
          toast(`Prenote queued. The real payment is set for ${fmtDate(p.effectiveDate)}.`, 3500);
        } else toast('Added to the ACH queue');
        emit(); closeFn(); after?.();
      };
      draw();
    } });
  return close;
}

// ================= Bank details for a contact =================
export function bankDialog(c, kind, after) {
  const b = { routing: '', account: '', confirm: '', acctType: 'checking', holder: kind === 'vendor' && c.entity === 'individual' ? 'individual' : kind === 'customer' ? 'individual' : 'business', auth: { on: false, date: todayISO(), method: 'signed' }, ...(c.bank || {}) };
  b.confirm = b.account; b.auth = { on: false, date: todayISO(), method: 'signed', ...(b.auth || {}) };
  const before = `${c.bank?.routing || ''}|${c.bank?.account || ''}`;
  modal({ title: `Bank details · ${c.name}`, body: `<div class="stack">
    <div class="row2"><label class="field"><span>Routing number</span><input class="input mono" data-k="routing" maxlength="9" inputmode="numeric" id="bR"></label><label class="field"><span>Account type</span><select class="input" data-k="acctType">${opt('checking', 'Checking', b.acctType)}${opt('savings', 'Savings', b.acctType)}</select></label></div>
    <div class="hint" id="bRmsg"></div>
    <div class="row2"><label class="field"><span>Account number</span><input class="input mono" data-k="account" inputmode="numeric" autocomplete="off"></label><label class="field"><span>Confirm account number</span><input class="input mono" data-k="confirm" inputmode="numeric" autocomplete="off" id="bC"></label></div>
    <label class="field"><span>Account holder</span><select class="input" data-k="holder">${opt('business', 'Business account (CCD)', b.holder)}${opt('individual', 'Personal account (PPD)', b.holder)}</select></label>
    ${kind === 'customer' ? `<div class="card" style="box-shadow:none"><div class="card-b stack" style="gap:8px"><label class="check-inline"><input type="checkbox" data-k="auth.on"> I have this customer's authorization to debit this account</label>
      <div class="row2"><label class="field"><span>Authorized on</span><input class="input" type="date" data-k="auth.date"></label><label class="field"><span>How</span><select class="input" data-k="auth.method">${opt('signed', 'Signed form (paper or PDF)', b.auth.method)}${opt('online', 'Online / click-through (WEB)', b.auth.method)}${opt('phone', 'Recorded phone call (TEL)', b.auth.method)}${opt('contract', 'Business contract (CCD)', b.auth.method)}</select></label></div>
      <button class="btn sm" id="bForm" style="align-self:flex-start">${ic('file-signature')} Download authorization form</button>
      <div class="xs muted">Keep the signed authorization for 2 years after it ends. Customers can revoke it at any time.</div></div></div>` : `<button class="btn sm" id="bForm" style="align-self:flex-start">${ic('file-signature')} Download vendor ACH enrollment form</button>`}
    <p class="hint">Changed bank details are flagged for phone verification before the next payment. Account numbers are masked everywhere else in the app.</p></div>`,
    foot: `${c.bank ? '<button class="btn danger" id="bDel" style="margin-right:auto">Remove</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="bSave">Save bank details</button>`,
    onMount: (m, close) => {
      const chk = () => { const ok = validABA(b.routing); m.querySelector('#bR').classList.toggle('bad', !!b.routing && !ok); m.querySelector('#bRmsg').innerHTML = !b.routing ? 'The 9-digit number at the bottom-left of their check, or from their bank.' : ok ? '<span style="color:var(--accent)">Routing number passes the ABA check-digit test.</span>' : '<span style="color:var(--danger)">Fails the ABA check-digit test — double-check it.</span>'; };
      bindInputs(m, b, (k) => { if (k === 'routing') chk(); }); chk();
      m.querySelector('#bForm').onclick = () => authForm(c, kind, b);
      m.querySelector('#bSave').onclick = () => {
        if (!validABA(b.routing)) return toast('Enter a valid 9-digit routing number');
        if (!/^[0-9A-Za-z-]{2,17}$/.test(b.account || '')) return toast('Account numbers are 2–17 digits');
        if (b.account !== b.confirm) return toast('Account numbers don\'t match');
        const { confirm, ...save } = b;
        if (`${save.routing}|${save.account}` !== before) { save.changedAt = new Date().toISOString(); delete save.rejected; }
        c.bank = save; emit(); close(); after?.(c); toast('Bank details saved');
      };
      m.querySelector('#bDel')?.addEventListener('click', async () => { if (!(await confirmDialog('Remove bank details?', 'Queued ACH payments to this contact will be blocked.', 'Remove', true))) return; delete c.bank; emit(); close(); after?.(c); });
    } });
}

async function authForm(c, kind, b) {
  const a = achAccounts()[0] || checkingAccounts()[0] || {}; const co = a.ownerName || S.tax.businessName || 'Our company';
  const blank = '______________________________';
  const page = kind === 'customer'
    ? docPage({ title: 'ACH Debit Authorization', subtitle: `${co}${a.address1 ? '\n' + a.address1 + ', ' + (a.address2 || '') : ''}`, blocks: [
      { kind: 'p', text: `I (we) authorize ${co} ("Company") to initiate electronic debit entries to my (our) account indicated below, and, if necessary, credit entries to correct any erroneous debit. This authority remains in effect until Company has received written notice from me (us) of its termination in such time and manner as to afford Company and my (our) financial institution a reasonable opportunity to act on it.` },
      { kind: 'h', text: 'Payment' }, { kind: 'kv', rows: [['Amount', 'Invoice amounts as billed  /  $ ____________ fixed'], ['Frequency', '[  ] One time    [  ] Each invoice    [  ] Monthly on day ____'], ['Start date', blank]] },
      { kind: 'h', text: 'Account' }, { kind: 'kv', rows: [['Account holder name', c.name || blank], ['Financial institution', blank], ['Routing number', b.routing || blank], ['Account number', b.account ? mask(b.account) + ' (on file)' : blank], ['Account type', '[  ] Checking    [  ] Savings    [  ] Business    [  ] Personal']] },
      { kind: 'h', text: 'Signature' }, { kind: 'kv', rows: [['Signature', blank], ['Printed name', blank], ['Date', blank], ['Phone', blank]] },
      { kind: 'p', text: 'Please attach a voided check. Company will notify you of any change in amount or date in advance as required. Revoke this authorization by contacting Company in writing.', color: '#5b6470' }] })
    : docPage({ title: 'Vendor ACH Payment Enrollment', subtitle: `Payments from ${co}`, blocks: [
      { kind: 'p', text: `Please complete this form so ${co} can pay you by direct deposit (ACH credit). We will confirm these details by calling you at the phone number we already have on file before the first payment. We will never ask you to change bank details by email alone.` },
      { kind: 'h', text: 'Payee' }, { kind: 'kv', rows: [['Business or individual name', c.name || blank], ['Remittance email', c.email || blank], ['Phone', blank], ['Tax ID (W-9 on file?)', c.w9 ? 'W-9 on file' : '[  ] Attached']] },
      { kind: 'h', text: 'Bank account' }, { kind: 'kv', rows: [['Financial institution', blank], ['Routing number', blank], ['Account number', blank], ['Account type', '[  ] Checking    [  ] Savings    [  ] Business    [  ] Personal']] },
      { kind: 'p', text: `I authorize ${co} to deposit payments to the account above and, if a payment is made in error, to reverse it. This stays in effect until I notify ${co} in writing.` },
      { kind: 'h', text: 'Signature' }, { kind: 'kv', rows: [['Signature', blank], ['Printed name / title', blank], ['Date', blank]] }] });
  toast('Building PDF…'); await pagesPDF([page], kind === 'customer' ? `ach-authorization-${slug(c.name)}.pdf` : `vendor-ach-enrollment-${slug(c.name)}.pdf`);
}
const slug = (s) => String(s || 'form').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ================= ACH settings for a checking account =================
export function achSettingsDialog(a, after) {
  const s = { enabled: true, companyName: (a.ownerName || '').toUpperCase().slice(0, 16), companyId: S.tax.ein ? '1' + S.tax.ein.replace(/\D/g, '') : '', immOrigin: '', immOriginName: (a.ownerName || '').toUpperCase().slice(0, 23), immDest: a.routing || '', immDestName: (a.bankName || '').toUpperCase().slice(0, 23), odfi: (a.routing || '').slice(0, 8), balanced: false, sameDay: false, dailyLimit: 25000, ...(a.ach || {}) };
  modal({ title: `ACH settings · ${a.label}`, wide: true, body: `<p class="small muted" style="margin-top:0">Use the exact values from your bank's ACH origination setup or file specifications. If your bank only gives a Company ID, the defaults below usually work — your bank can confirm.</p>
    <div class="grid g2"><div class="stack">
      <label class="check-inline"><input type="checkbox" data-k="enabled"> ACH enabled for this account</label>
      <label class="field"><span>Company name (16 characters, shows on statements)</span><input class="input mono" data-k="companyName" maxlength="16"></label>
      <label class="field"><span>Company ID (10 characters, often "1" + your EIN)</span><input class="input mono" data-k="companyId" maxlength="10" placeholder="1234567890"></label>
      <label class="field"><span>Daily limit set by your bank ($)</span><input class="input mono" data-k="dailyLimit" data-type="num" type="number"></label>
      <label class="check-inline"><input type="checkbox" data-k="sameDay"> My bank offers same-day ACH</label>
      <label class="check-inline"><input type="checkbox" data-k="balanced"> Bank requires a balanced file (add an offsetting entry to this account)</label>
    </div><div class="stack">
      <label class="field"><span>Immediate destination (9-digit routing)</span><input class="input mono" data-k="immDest" maxlength="9"></label>
      <label class="field"><span>Immediate destination name</span><input class="input mono" data-k="immDestName" maxlength="23"></label>
      <label class="field"><span>Immediate origin (10 characters; blank = Company ID)</span><input class="input mono" data-k="immOrigin" maxlength="10"></label>
      <label class="field"><span>Immediate origin name</span><input class="input mono" data-k="immOriginName" maxlength="23"></label>
      <label class="field"><span>Originating DFI (first 8 digits of your bank's routing)</span><input class="input mono" data-k="odfi" maxlength="8"></label>
    </div></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="sSave">Save ACH settings</button>`,
    onMount: (m, close) => { bindInputs(m, s); m.querySelector('#sSave').onclick = () => {
      if (s.enabled) { if (!/^[0-9A-Za-z ]{10}$/.test(s.companyId || '')) return toast('Company ID must be 10 characters'); if (!validABA(s.immDest)) return toast('Immediate destination must be a valid routing number'); if (!/^\d{8}$/.test(s.odfi || '')) return toast('Originating DFI must be 8 digits'); }
      delete s.demo; a.ach = s; emit(); close(); after?.(); toast('ACH settings saved'); }; } });
}

// ================= Build a file =================
function createFile(acct, ids, after) {
  const A = ach(); const cfgA = acct.ach;
  const pays = ids.map((id) => A.payments.find((p) => p.id === id));
  for (const p of pays) { const c = findContact(p); const r = riskChecks(p, c); const blk = r.find((x) => x.level === 'block'); if (blk) return toast(`${p.name}: ${blk.text}`, 4500); const un = r.find((x) => x.level === 'verify' && !p.verified?.[x.key]); if (un) return toast(`${p.name}: open the payment and confirm the review items first`, 4500); if (p.sameDay && !cfgA.sameDay) return toast('Same-day ACH is off in your ACH settings', 3500); }
  const total = pays.reduce((s, p) => s + (+p.amount || 0), 0);
  const groups = {};
  for (const p of pays) { const c = findContact(p); const sec = secFor(p, c); const k = `${sec}|${p.description}|${p.effectiveDate}`; (groups[k] ||= { sec, description: p.description, effectiveDate: p.effectiveDate, entries: [], pays: [] }); groups[k].entries.push({ direction: p.direction, prenote: p.prenote, acctType: c.bank.acctType, routing: c.bank.routing, account: c.bank.account, amount: p.amount, idNumber: (p.memo || c.name).replace(/[^A-Za-z0-9-]/g, '').slice(0, 15), name: c.name, addenda: p.memo ? p.memo : '', paymentType: 'S' }); groups[k].pays.push(p); }
  const batches = Object.values(groups);
  const day = todayISO(); const used = A.fileSeq[day] || 0; const mod = String.fromCharCode(65 + (used % 26));
  let built;
  try { built = buildNACHA({ ...cfgA, immOrigin: cfgA.immOrigin || cfgA.companyId, fileIdModifier: mod, offset: { routing: acct.routing, account: acct.account, acctType: 'checking' } }, batches); }
  catch (e) { return toast(`Couldn't build the file: ${e.message}`, 4500); }
  const errs = verifyNACHA(built.text); if (errs.length) return toast(`File check failed: ${errs[0]}`, 4500);
  const go2 = async () => {
    const fileName = `ACH_${(acct.label || 'acct').replace(/[^A-Za-z0-9]/g, '')}_${day.replace(/-/g, '')}_${mod}.ach`;
    const batch = { id: uid('achf'), createdAt: new Date().toISOString(), accountId: acct.id, fileName, text: built.text, mod, summary: built.summary, totals: built.totals, paymentIds: ids, status: 'created' };
    A.batches.push(batch); A.fileSeq[day] = used + 1;
    for (const p of pays) {
      p.status = 'sent'; p.batchId = batch.id; if (p.prenote) continue;
      const c = findContact(p);
      const lastCat = [...S.transactions].reverse().find((t) => t.party === c.name && t.categoryId && t.type === (p.direction === 'credit' ? 'expense' : 'income'))?.categoryId;
      const tx = { id: uid('tx'), date: p.effectiveDate, type: p.direction === 'credit' ? 'expense' : 'income', amount: +p.amount, party: c.name, categoryId: p.direction === 'debit' ? (lastCat || 'inc_sales') : p.purpose === 'payroll' ? 'exp_wages' : lastCat || '', accountId: acct.id, method: 'ach', checkId: null, memo: p.memo || `ACH ${p.description}`, achId: p.id };
      if (p.invoiceId) { const inv = S.invoices.find((i) => i.id === p.invoiceId); if (inv) { inv.status = 'paid'; inv.paidDate = p.effectiveDate; tx.invoiceId = inv.id; } }
      S.transactions.push(tx); p.txId = tx.id;
    }
    emit(); downloadBlob(new Blob([built.text], { type: 'text/plain' }), fileName);
    after?.(); toast(`Bank file created · ${pays.length} payment${pays.length === 1 ? '' : 's'}. Upload it to your bank's ACH portal.`, 4500);
  };
  if (total > (+cfgA.dailyLimit || Infinity)) { confirmDialog('Over your daily ACH limit', `This file totals $${money(total)}, above the $${money(cfgA.dailyLimit)} daily limit in your ACH settings. Your bank may hold or reject it.`, 'Create anyway', true).then((ok) => ok && go2()); return; }
  go2();
}

async function batchReport(b) {
  const A = ach(); const acct = getAccount(b.accountId) || {};
  const pays = b.paymentIds.map((id) => A.payments.find((p) => p.id === id)).filter(Boolean);
  toast('Building PDF…');
  await pagesPDF([docPage({ title: 'ACH file report', subtitle: `${acct.ownerName || ''} · ${acct.label || ''} (${acct.bankName || ''})\nFile ${b.fileName} · created ${fmtDate(b.createdAt.slice(0, 10), 'long')}`, blocks: [
    { kind: 'kv', rows: [['Company ID', acct.ach?.companyId || ''], ['Entries (incl. addenda)', String(b.totals.entries)], ['Total debits', '$' + money(b.totals.debit)], ['Total credits', '$' + money(b.totals.credit)]] },
    { kind: 'table', cols: [{ label: 'NAME', x: 60 }, { label: 'TYPE', x: 230 }, { label: 'ACCOUNT', x: 300 }, { label: 'SEC', x: 380 }, { label: 'EFFECTIVE', x: 420 }, { label: 'AMOUNT', x: 552, anchor: 'end' }],
      rows: pays.map((p) => [p.name, p.prenote ? 'Prenote' : p.direction === 'credit' ? 'Credit' : 'Debit', `${p.acctType} ${mask(p.account)}`, p.sec, fmtDate(p.effectiveDate), '$' + money(p.amount)]) },
    { kind: 'h', text: 'Approval' }, { kind: 'kv', rows: [['Prepared by', '______________________________'], ['Approved by (second person)', '______________________________'], ['Date uploaded to bank', b.uploadedAt ? fmtDate(b.uploadedAt, 'long') : '______________________________']] },
    { kind: 'p', text: 'Best practice: have a second person approve every file and confirm any new or changed bank details by phone before upload.', color: '#5b6470' }] })], `ach-report-${b.fileName.replace(/\.ach$/, '')}.pdf`);
}

function returnDialog(p, after) {
  const r = { code: 'R01', date: todayISO() };
  modal({ title: `Record a return · ${p.name}`, body: `<p class="small muted" style="margin-top:0">Your bank reports returned entries with an R-code. Recording it removes the payment from your books${p.invoiceId ? ' and reopens the invoice' : ''}.</p>
    <div class="row2"><label class="field"><span>Return reason</span><select class="input" data-k="code">${RETURN_CODES.map(([k, l]) => opt(k, `${k} · ${l}`, r.code)).join('')}</select></label><label class="field"><span>Date</span><input class="input" type="date" data-k="date"></label></div>
    <p class="hint">R05, R07, R10 and R29 mean the debit was disputed as unauthorized — stop debiting this account until you have a new authorization.</p>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="rSave">Record return</button>`,
    onMount: (m, close) => { bindInputs(m, r); m.querySelector('#rSave').onclick = () => {
      p.status = 'returned'; p.returnCode = r.code; p.returnDate = r.date;
      S.transactions = S.transactions.filter((t) => t.id !== p.txId);
      if (p.invoiceId) { const inv = S.invoices.find((i) => i.id === p.invoiceId); if (inv) { inv.status = 'sent'; inv.paidDate = ''; } }
      if (['R05', 'R07', 'R10', 'R29'].includes(r.code)) { const c = findContact(p); if (c?.bank?.auth) c.bank.auth.on = false; }
      if (['R02', 'R03', 'R04', 'R20'].includes(r.code)) { const c = findContact(p); if (c?.bank) c.bank.rejected = r.code; }
      emit(); close(); after?.(); toast(`Return ${r.code} recorded`); }; } });
}
