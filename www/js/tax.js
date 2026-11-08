import { apiFetch } from './auth.js';
// Tax center (Schedule C, SE tax, quarterly estimates, 1099-NEC, mileage) + AI tax assistant.
import { S, emit, API } from './state.js';
import { esc, money, uid, fmtDate, todayISO, downloadBlob } from './util.js';
import { icons, ic, toast, modal, opt, bindInputs, md } from './ui.js';
import { yearSummary, taxEstimate, vendors1099, EST_DUE, NEC_DUE, NEC_THRESHOLD, MILEAGE, SS_WAGE_BASE, inYear, snapshot } from './ledger.js';
import { pagesPDF } from './pdf.js';
import { docPage, csv, contactDialog } from './books.js';
import { header } from './app.js';
import { PLAN, allow, upgradePrompt, noteAiUsed } from './plan.js';

const IRS = 'https://www.irs.gov/pub/irs-pdf/';
const FORMS = [
  ['Schedule C (Form 1040)', 'Profit or loss from business — sole props & single-member LLCs', IRS + 'f1040sc.pdf'],
  ['Schedule SE (Form 1040)', 'Self-employment tax', IRS + 'f1040sse.pdf'],
  ['Form 1040-ES', 'Estimated tax worksheet & payment vouchers', IRS + 'f1040es.pdf'],
  ['Form 1099-NEC', 'Nonemployee compensation paid to contractors', IRS + 'f1099nec.pdf'],
  ['Form W-9', 'Request taxpayer ID from a vendor', IRS + 'fw9.pdf'],
  ['Form 941', 'Employer\'s quarterly federal payroll tax return', IRS + 'f941.pdf'],
  ['Form 940', 'Employer\'s annual federal unemployment (FUTA)', IRS + 'f940.pdf'],
  ['Form 1120-S', 'S corporation income tax return', IRS + 'f1120s.pdf'],
  ['Form 1065', 'Partnership return of income', IRS + 'f1065.pdf'],
  ['1099-MISC & 1099-NEC instructions', 'Who gets a 1099, thresholds and deadlines', 'https://www.irs.gov/instructions/i1099mec'],
];
const LINE_NAMES = { '1': 'Gross receipts or sales', '4': 'Cost of goods sold', '6': 'Other income', '8': 'Advertising', '9': 'Car & truck (incl. standard mileage)', '10': 'Commissions & fees', '11': 'Contract labor', '13': 'Depreciation / Section 179', '15': 'Insurance (other than health)', '16b': 'Interest — other', '17': 'Legal & professional services', '18': 'Office expense', '20a': 'Rent — vehicles, machinery, equipment', '20b': 'Rent — other business property', '21': 'Repairs & maintenance', '22': 'Supplies', '23': 'Taxes & licenses', '24a': 'Travel', '24b': 'Deductible meals (50%)', '25': 'Utilities', '26': 'Wages', '27a': 'Other expenses' };
const lineOrder = (l) => parseFloat(l) + (l.endsWith('b') ? 0.2 : l.endsWith('a') ? 0.1 : 0);
const DISCLAIMER = 'CheckForge estimates are for planning only and are not tax, legal or accounting advice. Rates and thresholds change — confirm with the IRS or a licensed tax professional before filing.';

export function renderTax(v) {
  const draw = () => {
    const t = S.tax; const sum = yearSummary(); const est = taxEstimate(sum); const v99 = vendors1099(); const thr = NEC_THRESHOLD(t.year);
    const due = EST_DUE(t.year); const today = todayISO();
    const lines = Object.entries(sum.lines).sort((a, b) => lineOrder(a[0]) - lineOrder(b[0]));
    const miles = S.mileage.filter((m) => inYear(m.date, t.year)).sort((a, b) => b.date.localeCompare(a.date));
    v.innerHTML = header('Tax center', `${t.year} tax year · ${esc(t.businessName)}`, `<button class="btn" id="tPdf">${ic('file-down')} Tax summary PDF</button><button class="btn primary" data-go="assistant">${ic('sparkles')} Ask the AI</button>`) + `
    <div class="banner warn" style="margin-bottom:16px">${ic('info')}<div>${DISCLAIMER}</div></div>
    <div class="grid g4" style="margin-bottom:16px">
      <div class="card kpi"><div class="label">Schedule C net profit</div><div class="value">$${money(sum.net)}</div><div class="delta">Line 31 estimate</div></div>
      <div class="card kpi"><div class="label">Self-employment tax</div><div class="value">$${money(est.se)}</div><div class="delta">15.3% on 92.35% of net</div></div>
      <div class="card kpi"><div class="label">Est. total tax</div><div class="value">$${money(est.total)}</div><div class="delta">${(est.effective * 100).toFixed(1)}% of net · fed + state</div></div>
      <div class="card kpi"><div class="label">Federal still to pay</div><div class="value">$${money(est.remaining)}</div><div class="delta">After $${money(est.paid)} estimated paid</div></div></div>
    <div class="split">
      <div class="stack">
        <div class="card"><div class="card-h"><h3>Schedule C lines</h3>${sum.uncategorized ? `<button class="btn sm" data-go="transactions">${ic('alert-triangle')} ${sum.uncategorized} uncategorized</button>` : '<span class="pill green">all categorized</span>'}</div>
          <div class="table-wrap"><table class="t"><thead><tr><th style="width:56px">Line</th><th>Description</th><th class="num">Amount</th></tr></thead><tbody>
          ${lines.map(([l, val]) => `<tr><td class="num" style="text-align:left">${l}</td><td>${LINE_NAMES[l] || ''}</td><td class="num">$${money(val)}</td></tr>`).join('')}
          <tr><td class="num" style="text-align:left;font-weight:700">7</td><td style="font-weight:700">Gross income</td><td class="num" style="font-weight:700">$${money(sum.gross - sum.cogs)}</td></tr>
          <tr><td class="num" style="text-align:left;font-weight:700">28</td><td style="font-weight:700">Total expenses</td><td class="num" style="font-weight:700">$${money(sum.deductible)}</td></tr>
          <tr><td class="num" style="text-align:left;font-weight:700">31</td><td style="font-weight:700">Net profit (loss)</td><td class="num" style="font-weight:700">$${money(sum.net)}</td></tr></tbody></table></div>
          <div class="card-b xs muted">Meals are limited to 50%. Line 9 includes ${sum.totalMiles.toLocaleString()} business miles at the IRS standard rate. Owner draws ($${money(sum.nonded)}) are excluded.</div></div>

        <div class="card"><div class="card-h"><h3>1099-NEC tracker · ${t.year}</h3><div class="hstack"><button class="btn sm" id="n99Csv">${ic('download')} CSV</button><button class="btn sm" id="n99Pdf">${ic('file-down')} Worksheet</button></div></div>
          <div class="card-b small muted" style="padding-bottom:0">Threshold for ${t.year}: <strong>$${money(thr)}</strong> paid by check, cash or bank transfer. Card / PayPal payments are reported on 1099-K by the processor. Due to contractors and the IRS by <strong>${fmtDate(NEC_DUE(t.year), 'long')}</strong>.</div>
          <div class="table-wrap"><table class="t"><thead><tr><th>Vendor</th><th class="num">Check / bank</th><th class="num">Card</th><th>W-9</th><th>Status</th><th></th></tr></thead><tbody>
          ${v99.slice(0, 20).map((x) => `<tr><td style="font-weight:600">${esc(x.name)}<div class="xs muted">${esc(x.vendor ? x.vendor.entity : 'not in vendor list')}</div></td><td class="num">$${money(x.reportable)}</td><td class="num">$${money(x.card)}</td>
            <td>${x.vendor ? (x.vendor.w9 ? '<span class="pill green">yes</span>' : '<span class="pill amber">no</span>') : '—'}</td>
            <td>${x.needs ? '<span class="pill amber">File 1099-NEC</span>' : x.near ? '<span class="pill blue">Near threshold</span>' : '<span class="xs muted">Not required</span>'}</td>
            <td style="white-space:nowrap">${x.vendor && !x.vendor.w9 && (x.needs || x.near) ? `<button class="btn sm ghost" data-w9="${esc(x.vendor.id)}">${ic('mail')} Request W-9</button>` : ''}${!x.vendor ? `<button class="btn sm ghost" data-addv="${esc(x.name)}">${ic('user-plus')} Add</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No vendor payments this year.</td></tr>'}</tbody></table></div></div>

        <div class="card"><div class="card-h"><h3>Mileage log</h3><button class="btn sm" id="miAdd">${ic('plus')} Add trip</button></div>
          <div class="table-wrap"><table class="t"><thead><tr><th>Date</th><th>Purpose</th><th class="num">Miles</th><th class="num">Deduction</th><th></th></tr></thead><tbody>
          ${miles.map((m) => `<tr><td>${fmtDate(m.date)}</td><td>${esc(m.purpose)}</td><td class="num">${(+m.miles).toLocaleString()}</td><td class="num">$${money(m.miles * MILEAGE(m.date))}</td><td><button class="btn sm ghost" data-mdel="${m.id}" aria-label="Delete">${ic('trash-2')}</button></td></tr>`).join('') || '<tr><td colspan="5" class="empty">No trips logged.</td></tr>'}</tbody></table></div>
          <div class="card-b xs muted">2026 IRS standard rate: 72.5¢/mile Jan–Jun, 76¢/mile Jul–Dec. Keep a contemporaneous log of date, destination and business purpose.</div></div>
      </div>

      <div class="stack">
        <div class="card"><div class="card-h"><h3>Quarterly estimates (1040-ES)</h3></div><div class="card-b stack" style="gap:10px">
          ${due.map((d, i) => `<div class="hstack" style="justify-content:space-between;gap:8px"><div><div class="small" style="font-weight:600">Q${i + 1} · ${fmtDate(d, 'long')}</div><div class="xs muted">Suggested $${money(est.quarterly)}${d < today ? ' · past due date' : ''}</div></div>
            <label class="hstack xs" style="gap:4px">Paid $<input class="input sm" type="number" step="1" style="width:96px" data-k="estPaid.${i}" data-type="num"></label></div>`).join('')}
          <div class="hbar"><div style="width:${Math.min(100, est.fed ? (est.paid / est.fed) * 100 : 0)}%"></div></div>
          <div class="xs muted">$${money(est.paid)} of $${money(est.fed)} estimated federal (SE + income tax). Pay at <a href="https://www.irs.gov/payments/direct-pay" target="_blank" rel="noopener">IRS Direct Pay</a>.</div></div></div>

        <div class="card"><div class="card-h"><h3>Tax settings</h3></div><div class="card-b stack">
          <div class="row2"><label class="field"><span>Tax year</span><select class="input" data-k="year" data-type="num">${[2025, 2026, 2027].map((y) => opt(y, y, t.year)).join('')}</select></label>
          <label class="field"><span>State</span><input class="input" data-k="state" maxlength="2"></label></div>
          <label class="field"><span>Business type</span><select class="input" data-k="entity">${[['sole-prop', 'Sole proprietor'], ['single-llc', 'Single-member LLC'], ['multi-llc', 'Multi-member LLC / partnership (1065)'], ['s-corp', 'S corporation (1120-S)'], ['c-corp', 'C corporation (1120)']].map(([k, l]) => opt(k, l, t.entity)).join('')}</select></label>
          <label class="field"><span>Filing status</span><select class="input" data-k="filingStatus">${[['single', 'Single'], ['mfj', 'Married filing jointly'], ['mfs', 'Married filing separately'], ['hoh', 'Head of household']].map(([k, l]) => opt(k, l, t.filingStatus)).join('')}</select></label>
          <div class="row2"><label class="field"><span>Federal income tax rate %</span><input class="input" type="number" step="0.5" data-k="incomeRate" data-type="num"></label><label class="field"><span>State rate %</span><input class="input" type="number" step="0.1" data-k="stateRate" data-type="num"></label></div>
          <label class="field"><span>W-2 wages elsewhere (reduces SS wage base $${money(SS_WAGE_BASE[t.year] || 184500)})</span><input class="input" type="number" data-k="otherWages" data-type="num"></label>
          <div class="row2"><label class="field"><span>Business name</span><input class="input" data-k="businessName"></label><label class="field"><span>EIN</span><input class="input" data-k="ein" placeholder="12-3456789"></label></div>
          ${['s-corp', 'c-corp', 'multi-llc'].includes(t.entity) ? `<div class="banner info">${ic('info')}<div>Your entity files its own return (${t.entity === 's-corp' ? '1120-S' : t.entity === 'c-corp' ? '1120' : '1065'}). The Schedule C view still helps organize expenses; ask the AI how they map to your return.</div></div>` : ''}
        </div></div>

        <div class="card"><div class="card-h"><h3>Official IRS forms</h3></div><div class="card-b stack" style="gap:8px">
          ${FORMS.map(([n, d, u]) => `<a href="${u}" target="_blank" rel="noopener" class="hstack" style="justify-content:space-between;text-decoration:none;color:inherit"><span><span class="small" style="font-weight:600">${n}</span><br><span class="xs muted">${d}</span></span>${ic('external-link')}</a>`).join('')}
        </div></div>
      </div>
    </div>`;
    bindInputs(v, S.tax, (k) => { emit(); if (['year', 'entity'].includes(k)) draw(); else softRefresh(); });
    v.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => window.cfGo(b.dataset.go)));
    v.querySelectorAll('[data-w9]').forEach((b) => (b.onclick = () => w9Dialog(S.payees.find((p) => p.id === b.dataset.w9), draw)));
    v.querySelectorAll('[data-addv]').forEach((b) => (b.onclick = () => contactDialog('vendor', null, draw)));
    v.querySelectorAll('[data-mdel]').forEach((b) => (b.onclick = () => { S.mileage = S.mileage.filter((m) => m.id !== b.dataset.mdel); emit(); draw(); }));
    v.querySelector('#miAdd').onclick = () => mileageDialog(draw);
    v.querySelector('#n99Csv').onclick = () => downloadBlob(new Blob([csv([['Vendor', 'Entity', 'TIN', 'Address', 'Paid by check/bank', 'Paid by card', 'W-9 on file', '1099-NEC required (estimate)'], ...v99.map((x) => [x.name, x.vendor?.entity || '', x.vendor?.tin || '', (x.vendor?.address || '').replace(/\n/g, ', '), x.reportable.toFixed(2), x.card.toFixed(2), x.vendor?.w9 ? 'yes' : 'no', x.needs ? 'yes' : 'no'])])], { type: 'text/csv' }), `1099-nec-worksheet-${t.year}.csv`);
    v.querySelector('#n99Pdf').onclick = async () => { toast('Building PDF…'); await pagesPDF([docPage({ title: `1099-NEC worksheet · ${t.year}`, subtitle: `${t.businessName}${t.ein ? ' · EIN ' + t.ein : ''}\nThreshold $${money(thr)} · due ${fmtDate(NEC_DUE(t.year), 'long')}`,
      blocks: [{ kind: 'table', cols: [{ label: 'VENDOR', x: 60 }, { label: 'TIN', x: 250 }, { label: 'W-9', x: 340 }, { label: 'BOX 1 (CHECK/BANK)', x: 470, anchor: 'end' }, { label: 'FILE?', x: 552, anchor: 'end' }], rows: v99.map((x) => [x.name, x.vendor?.tin || '—', x.vendor?.w9 ? 'Yes' : 'No', '$' + money(x.reportable), x.needs ? 'YES' : 'no']) },
        { kind: 'p', text: 'File Copy A with the IRS (e-file through IRIS or on official red-ink forms) and send Copy B to each contractor. Payments made by credit card or third-party networks are excluded because they are reported on Form 1099-K.' }], footer: DISCLAIMER })], `1099-nec-worksheet-${t.year}.pdf`); };
    v.querySelector('#tPdf').onclick = async () => { toast('Building PDF…'); await pagesPDF([docPage({ title: `Tax summary · ${t.year}`, subtitle: `${t.businessName} · ${t.state} · prepared ${fmtDate(todayISO(), 'long')}`, blocks: [
      { kind: 'h', text: 'Schedule C (estimate)' }, { kind: 'kv', rows: [...lines.map(([l, val]) => [`Line ${l} · ${LINE_NAMES[l] || ''}`, '$' + money(val)]), ['Line 31 · Net profit', '$' + money(sum.net)]] },
      { kind: 'h', text: 'Estimated tax' }, { kind: 'kv', rows: [['Self-employment tax (Schedule SE)', '$' + money(est.se)], ['Deduction for half of SE tax', '$' + money(est.halfSE)], [`Federal income tax at ${t.incomeRate}%`, '$' + money(est.income)], [`State at ${t.stateRate}%`, '$' + money(est.state)], ['Estimated payments made', '$' + money(est.paid)], ['Federal remaining', '$' + money(est.remaining)]], bold: true },
      { kind: 'h', text: 'Quarterly due dates' }, { kind: 'kv', rows: due.map((d, i) => [`Q${i + 1} · ${fmtDate(d, 'long')}`, '$' + money(est.quarterly)]) }], footer: DISCLAIMER })], `tax-summary-${t.year}.pdf`); };
    icons();
  };
  const softRefresh = () => { clearTimeout(softRefresh.t); softRefresh.t = setTimeout(() => { const y = window.scrollY; const a = document.activeElement?.dataset?.k; draw(); window.scrollTo(0, y); if (a) { const el = v.querySelector(`[data-k="${a}"]`); el?.focus(); try { el?.setSelectionRange?.(el.value.length, el.value.length); } catch (e) {} } }, 700); };
  draw();
}

function mileageDialog(after) {
  const m0 = { id: uid('mi'), date: todayISO(), miles: 0, purpose: '' };
  const close = modal({ title: 'Add business trip', body: `<div class="stack"><div class="row2"><label class="field"><span>Date</span><input class="input" type="date" data-k="date"></label><label class="field"><span>Miles</span><input class="input" type="number" data-k="miles" data-type="num"></label></div>
    <label class="field"><span>Business purpose & destination</span><input class="input" data-k="purpose" placeholder="Client site visit — Oceanside"></label><p class="hint" id="miVal"></p></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="miOk">Add trip</button>`,
    onMount: (root) => { const upd = () => (root.querySelector('#miVal').textContent = `Deduction: $${money(m0.miles * MILEAGE(m0.date))} at ${(MILEAGE(m0.date) * 100).toFixed(1)}¢/mile`); bindInputs(root, m0, upd); upd();
      root.querySelector('#miOk').onclick = () => { if (!(m0.miles > 0)) return toast('Enter miles'); S.mileage.push(m0); emit(); close(); after(); }; } });
}

function w9Dialog(p, after) {
  const t = S.tax;
  const body = `Hi ${p.name},\n\nTo prepare year-end tax forms, please complete and return IRS Form W-9 (Request for Taxpayer Identification Number):\nhttps://www.irs.gov/pub/irs-pdf/fw9.pdf\n\nThank you,\n${t.businessName}`;
  const close = modal({ title: `Request W-9 from ${p.name}`, body: `<div class="stack"><label class="field"><span>To</span><input class="input" id="w9To" value="${esc(p.email || '')}" placeholder="vendor@email.com"></label><label class="field"><span>Message</span><textarea class="input" rows="8" id="w9Body">${esc(body)}</textarea></label></div>`,
    foot: `<button class="btn" id="w9Copy">${ic('copy')} Copy text</button><button class="btn" id="w9Got">Mark W-9 received</button><a class="btn primary" id="w9Mail" target="_blank" rel="noopener">${ic('mail')} Open in email</a>`,
    onMount: (root) => {
      const link = () => (root.querySelector('#w9Mail').href = `mailto:${encodeURIComponent(root.querySelector('#w9To').value)}?subject=${encodeURIComponent('W-9 request from ' + t.businessName)}&body=${encodeURIComponent(root.querySelector('#w9Body').value)}`);
      link(); root.querySelector('#w9To').oninput = link; root.querySelector('#w9Body').oninput = link;
      root.querySelector('#w9Copy').onclick = async () => { try { await navigator.clipboard.writeText(root.querySelector('#w9Body').value); toast('Copied'); } catch (e) { toast('Copy not allowed here — select the text instead'); } };
      root.querySelector('#w9Got').onclick = () => { p.w9 = true; emit(); close(); after(); toast('W-9 marked as received'); };
    } });
}

// ================= AI tax assistant =================
const chat = { messages: [] };
const SUGGEST = ['How much should I pay for my next estimated tax payment?', 'Which of my vendors need a 1099 this year?', 'What deductions am I probably missing?', 'Should I switch my LLC to an S corp?', 'Can I deduct my home office?', 'Explain my self-employment tax'];

export function renderAssistant(v, param) {
  v.innerHTML = header('AI tax assistant', 'Answers use your books — income, expenses, contractors and estimates — as context.', `<button class="btn" id="aClear">${ic('rotate-ccw')} New chat</button>`) + `
  <div class="card chat"><div class="chat-log" id="aLog"></div><div class="chips" id="aChips"></div>
    <form class="chat-in" id="aForm"><input class="input" id="aIn" placeholder="Ask about deductions, 1099s, estimated taxes, entity choice…" autocomplete="off" style="flex:1"><button class="btn primary" id="aSend">${ic('send')} Send</button></form></div>
  <p class="xs muted" style="margin-top:8px">${DISCLAIMER}</p>`;
  const log = v.querySelector('#aLog'); let busy = false;
  const drawLog = (typing = false) => {
    log.innerHTML = (chat.messages.length ? '' : `<div class="msg ai"><p><strong>Hi — I'm your CheckForge tax assistant.</strong></p><p>I can see this year's numbers for ${esc(S.tax.businessName)}: net profit about $${money(yearSummary().net)}. Ask me anything about deductions, quarterly estimates, 1099s or which forms you need.</p></div>`)
      + chat.messages.map((m) => `<div class="msg ${m.role === 'user' ? 'user' : 'ai'}">${m.role === 'user' ? esc(m.content) : md(m.content)}</div>`).join('')
      + (typing ? '<div class="msg ai"><span class="typing"><i></i><i></i><i></i></span></div>' : '');
    log.scrollTop = log.scrollHeight;
    v.querySelector('#aChips').innerHTML = chat.messages.length > 6 ? '' : SUGGEST.filter((s) => !chat.messages.some((m) => m.content === s)).slice(0, 4).map((s) => `<button class="chip" type="button">${esc(s)}</button>`).join('');
    v.querySelectorAll('#aChips .chip').forEach((c) => (c.onclick = () => ask(c.textContent)));
  };
  const ask = async (q) => {
    q = (q || '').trim(); if (!q || busy) return;
    if (API.remote && !allow('ai')) return;
    busy = true; chat.messages.push({ role: 'user', content: q }); v.querySelector('#aIn').value = ''; drawLog(true);
    try {
      if (!API.remote) throw new Error('offline');
      const r = await apiFetch('/api/ai/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: chat.messages, snapshot: snapshot() }) });
      if (r.status === 402) { const j = await r.json().catch(() => ({})); noteAiUsed(PLAN.limits.aiQuestionsPerMonth); chat.messages.pop(); busy = false; drawLog(); upgradePrompt('ai'); return; }
      if (!r.ok) throw new Error(r.status);
      const { reply, aiUsed } = await r.json(); noteAiUsed(aiUsed); chat.messages.push({ role: 'assistant', content: reply || 'Sorry — I could not generate an answer.' });
    } catch (e) { chat.messages.push({ role: 'assistant', content: e.message === 'offline' ? 'The AI assistant needs the CheckForge server. Open the hosted version of the app to chat.' : 'Something went wrong reaching the AI. Please try again in a moment.' }); }
    busy = false; drawLog();
  };
  v.querySelector('#aForm').onsubmit = (e) => { e.preventDefault(); ask(v.querySelector('#aIn').value); };
  v.querySelector('#aClear').onclick = () => { chat.messages = []; drawLog(); };
  drawLog();
  if (param) { const q = decodeURIComponent(param); if (!chat.messages.some((m) => m.content === q)) ask(q); }
}
