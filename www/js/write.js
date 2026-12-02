import { S, emit, getAccount, getTemplate, activePrinter, newDraft , checkingAccounts } from './state.js';
import { renderCheck, buildContext, micrString, micrPreviewText } from './render.js';
import { esc, money, uid, amountToWords, validRouting, todayISO, printRoute } from './util.js';
import { icons, ic, toast, opt, bindInputs } from './ui.js';
import { checksPDF } from './pdf.js';
import { allow } from './plan.js';
import { header, accountDialog } from './app.js';
import { signatureDialog } from './imagetools.js';

const batch = [];
let wRO = null;

export function printViaBrowser(jobs, printer, autoPrint = true) {
  // Native app (Android print bridge, AirPrint bridge on iOS): build the calibrated PDF
  // and send it to the system print dialog at 100% actual size. WebView window.print() is unreliable there.
  // With "Send to PRINT IMP" on, the PDF goes out unshifted and PRINT IMP applies its own alignment.
  if (window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.CheckPrinter) {
    const viaImp = printer?.route === 'printimp' && !!window.Capacitor.Plugins.CheckPrinter.sendToPrintImp;
    toast(viaImp ? 'Sending checks to PRINT IMP…' : 'Preparing check for printing…');
    const pr = viaImp ? { ...printer, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 } : printer;
    printRoute.via = viaImp ? 'printimp' : null;
    return checksPDF(jobs.map((j, i) => ({ ...j, slot: j.slot ?? i })), { printer: pr, preprinted: jobs[0]?.pre, name: 'checkforge-print.pdf' }).finally(() => { printRoute.via = null; });
  }
  const root = document.getElementById('printRoot'); const p = printer || {};
  const sx = p.scaleX || 1, sy = p.scaleY || 1;
  root.innerHTML = jobs.map((j, i) => {
    const slot = (j.tpl.slots || [])[j.slot ?? i] || { x: 0, y: 0 };
    const { svg } = renderCheck(j.tpl, j.ctx, { output: 'print', preprinted: j.pre });
    const x = (slot.x - (p.offsetX || 0)) / sx, y = (slot.y - (p.offsetY || 0)) / sy;
    return `<div style="position:absolute;left:${x}in;top:${y}in;width:${j.tpl.w / sx}in;height:${j.tpl.h / sy}in">${svg.replace(/width="[^"]+in" height="[^"]+in"/, 'width="100%" height="100%"')}</div>`;
  }).join('');
  if (autoPrint) setTimeout(() => window.print(), 50);
}

// Print button: phones send a 100%-scale PDF straight to the system print dialog (Android PrintManager / AirPrint).
// Browsers use the print dialog; if the page is embedded somewhere that blocks printing, fall back to a PDF download.
export async function printJobs(jobs, printer, name) {
  if (window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.CheckPrinter) return printViaBrowser(jobs, printer); // Android print bridge / PRINT IMP / AirPrint
  printViaBrowser(jobs, printer, false);
  const embedded = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
  await new Promise((r) => setTimeout(r, 60));
  if (!embedded) { window.print(); return; }
  const t0 = Date.now(); let blocked = false;
  try { window.print(); blocked = Date.now() - t0 < 250; } catch (e) { blocked = true; }
  if (blocked) {
    toast('This window can\'t open the print dialog, so the check was saved as a PDF. Open it and print at 100% / Actual size.');
    await checksPDF(jobs, { printer, name });
  }
}

function record(d, acct, tpl) {
  const chk = { id: uid('chk'), accountId: acct.id, templateId: tpl.id, number: Number(d.number), payee: d.payee.trim(), payeeAddress: d.payeeAddress, amount: Number(d.amount), date: d.date, memo: d.memo,
    status: 'printed', createdAt: Date.now(), slot: d.slot, categoryId: d.categoryId, stubNote: d.stubNote, lineItems: d.lineItems };
  S.checks.push(chk);
  S.transactions.push({ id: uid('tx'), date: d.date, type: 'expense', amount: Number(d.amount), party: chk.payee, categoryId: d.categoryId || '', accountId: acct.id, method: 'check', checkId: chk.id, memo: d.memo });
  if (!S.payees.some((p) => p.name.toLowerCase() === chk.payee.toLowerCase())) S.payees.push({ id: uid('p'), name: chk.payee, address: d.payeeAddress || '', entity: 'unknown', is1099: false, w9: false, tin: '', email: '' });
  acct.nextCheck = Math.max(acct.nextCheck, chk.number + 1);
  return chk;
}

export function renderWrite(v) {
  if (!S.draft) S.draft = newDraft(checkingAccounts()[0]?.id);
  const d = S.draft; d.lineItems = d.lineItems || []; d.categoryId = d.categoryId ?? '';
  const expenseCats = S.categories.filter((c) => c.type === 'expense');
  v.innerHTML = header('Write a check', 'Fill it in, preview it at real size, then print or download a PDF.',
    `<span class="pill" id="wBatchPill" style="display:none"></span><button class="btn" id="wBatchPrint" style="display:none">${ic('layers')} Print batch</button>`) + `
  <div class="split write-split">
    <div class="card"><div class="card-b stack">
      <div class="row2"><label class="field"><span>From account</span><select class="input" data-k="accountId">${checkingAccounts().map((a) => opt(a.id, `${a.label} · ${a.bankName}`, d.accountId)).join('')}</select></label>
        <label class="field"><span>Check design</span><select class="input" data-k="templateId">${S.templates.map((t) => opt(t.id, t.name, d.templateId)).join('')}</select></label></div>
      <div class="row2"><label class="field"><span>Check number</span><input class="input mono" data-k="number" inputmode="numeric"></label><label class="field"><span>Date</span><input class="input" type="date" data-k="date"></label></div>
      <label class="field"><span>Pay to the order of</span><input class="input" data-k="payee" list="wPayees" placeholder="Payee name" autocomplete="off"></label>
      <datalist id="wPayees">${S.payees.map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist>
      <div class="row2"><label class="field"><span>Amount ($)</span><input class="input mono" data-k="amount" inputmode="decimal" placeholder="0.00"></label>
        <label class="field"><span>Expense category</span><select class="input" data-k="categoryId">${opt('', 'Choose category…', d.categoryId)}${expenseCats.map((c) => opt(c.id, c.name + (c.line ? ` (Sch. C ${c.line})` : ''), d.categoryId)).join('')}</select></label></div>
      <div class="hint" id="wWords"></div>
      <label class="field"><span>Memo</span><input class="input" data-k="memo" placeholder="Invoice number, account #…"></label>
      <label class="field"><span>Payee mailing address (for window envelopes)</span><textarea class="input" rows="2" data-k="payeeAddress"></textarea></label>
      <div class="row2"><label class="field"><span>Position on sheet</span><select class="input" data-k="slot" data-type="num" id="wSlot"></select></label>
        <label class="field"><span>Paper</span><label class="check-inline" style="height:36px"><input type="checkbox" data-k="preprinted"> Pre-printed check stock (fill-ins only)</label></label></div>
      <details id="wStub"><summary class="small" style="cursor:pointer;font-weight:600">Voucher stub details</summary><div class="stack" style="margin-top:10px">
        <label class="field"><span>Stub note</span><input class="input" data-k="stubNote"></label>
        <div id="wItems" class="stack" style="gap:6px"></div><button class="btn sm" id="wAddItem" style="width:max-content">${ic('plus')} Add line item</button></div></details>
      <div id="wWarn"></div>
    </div></div>
    <div class="stack">
      <div class="stage" id="wStage"><div class="paper" id="wPaper"></div></div>
      <div class="hstack" style="justify-content:space-between">
        <div class="hstack"><button class="btn" id="wSig">${ic('signature')} Signature</button><button class="btn" id="wAcct">${ic('building-2')} Account details</button><button class="btn" id="wDesign">${ic('palette')} Edit design</button></div>
        <div class="hstack"><button class="btn" id="wBatch">${ic('plus')} Add to batch</button><button class="btn" id="wPrint">${ic('printer')} Print</button><button class="btn primary" id="wPdf">${ic('file-down')} Save & download PDF</button></div>
      </div>
      <div class="card"><div class="card-b small stack" style="gap:6px"><div class="lbl">MICR line preview (E-13B)</div><div class="micr-preview" id="wMicr"></div><div class="hint" id="wMicrHint"></div></div></div>
    </div>
  </div>`;
  const acct = () => getAccount(d.accountId) || checkingAccounts()[0];
  const tpl = () => getTemplate(d.templateId) || S.templates[0];
  const fillSlots = () => { const t = tpl(); v.querySelector('#wSlot').innerHTML = (t.slots || []).map((s, i) => opt(i, `${s.label} (${s.y}" from top)`, d.slot)).join(''); v.querySelector('#wStub').style.display = t.format === 'biz-voucher' ? '' : 'none'; };
  const drawItems = () => {
    v.querySelector('#wItems').innerHTML = d.lineItems.map((li, i) => `<div class="hstack" style="flex-wrap:nowrap"><input class="input" data-li="${i}" data-f="desc" value="${esc(li.desc)}" placeholder="Description"><input class="input mono" style="width:110px" data-li="${i}" data-f="amount" value="${esc(li.amount)}" placeholder="0.00"><button class="btn sm icon" data-rm="${i}" aria-label="Remove">${ic('x')}</button></div>`).join('');
    v.querySelectorAll('[data-li]').forEach((inp) => (inp.oninput = () => { d.lineItems[inp.dataset.li][inp.dataset.f] = inp.value; }));
    v.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { d.lineItems.splice(+b.dataset.rm, 1); drawItems(); icons(); }));
  };
  const preview = () => {
    const a = acct(), t = tpl();
    const ctx = buildContext(a, { ...d, amount: d.amount === '' ? '' : Number(String(d.amount).replace(/[^\d.]/g, '')) });
    const { svg } = renderCheck(t, ctx, { preprinted: d.preprinted || t.preprinted });
    const paper = v.querySelector('#wPaper'); const stage = v.querySelector('#wStage');
    if (!paper || !stage || !v.isConnected) return;
    const avail = stage.clientWidth - 44; const w = Math.min(avail, t.w * 96);
    paper.style.width = w + 'px'; paper.style.height = (w * t.h / t.w) + 'px';
    paper.innerHTML = svg.replace(/width="[^"]+in" height="[^"]+in"/, 'width="100%" height="100%"');
    const amt = Number(String(d.amount).replace(/[^\d.]/g, ''));
    v.querySelector('#wWords').textContent = amt ? amountToWords(amt) + ' dollars' : '';
    const micrEl = t.elements.find((e) => e.kind === 'micr');
    v.querySelector('#wMicr').textContent = micrEl ? micrPreviewText(micrString(micrEl, a, d.number)) : '(no MICR element in this design)';
    v.querySelector('#wMicrHint').textContent = `⑆ transit · ⑈ on-us — routing ${a.routing || '—'}, account ····${String(a.account || '').slice(-4)}, check ${d.number}`;
    const warns = [];
    if (!validRouting(a.routing)) warns.push(['bad', 'The routing number on this account fails the ABA check-digit test. Fix it in account details before printing.']);
    if (!activePrinter().calibrated) warns.push(['warn', 'Printer not calibrated yet. Print a test on plain paper first, or calibrate in Printer setup.']);
    if (S.checks.some((c) => c.accountId === a.id && Number(c.number) === Number(d.number) && c.status !== 'void')) warns.push(['warn', `Check #${d.number} was already used on this account.`]);
    v.querySelector('#wWarn').innerHTML = warns.map(([k, m]) => `<div class="banner ${k}" style="margin-top:6px">${ic('triangle-alert')}<div>${m}</div></div>`).join('');
    const bp = v.querySelector('#wBatchPill'), bb = v.querySelector('#wBatchPrint');
    bp.style.display = bb.style.display = batch.length ? '' : 'none'; bp.textContent = `${batch.length} in batch`;
    icons();
  };
  bindInputs(v, d, (k, val) => {
    if (k === 'accountId') { const a = acct(); d.number = a.nextCheck; d.templateId = a.defaultTemplate || d.templateId; v.querySelector('[data-k="number"]').value = d.number; v.querySelector('[data-k="templateId"]').value = d.templateId; d.slot = 0; fillSlots(); }
    if (k === 'templateId') { d.slot = 0; fillSlots(); }
    if (k === 'payee') { const p = S.payees.find((x) => x.name === val); if (p && p.address && !d.payeeAddress) { d.payeeAddress = p.address; v.querySelector('[data-k="payeeAddress"]').value = p.address; } const last = [...S.transactions].reverse().find((t) => t.party === val && t.categoryId); if (last && !d.categoryId) { d.categoryId = last.categoryId; v.querySelector('[data-k="categoryId"]').value = last.categoryId; } }
    preview();
  });
  fillSlots(); v.querySelector('#wSlot').value = d.slot || 0; drawItems();
  v.querySelector('#wAddItem').onclick = () => { d.lineItems.push({ desc: '', amount: '' }); drawItems(); icons(); };
  const validate = () => {
    const amt = Number(String(d.amount).replace(/[^\d.]/g, ''));
    if (!d.payee?.trim()) { toast('Enter who the check is payable to'); return null; }
    if (!(amt > 0)) { toast('Enter an amount greater than zero'); return null; }
    if (!d.number) { toast('Enter a check number'); return null; }
    return amt;
  };
  const job = (dd, a, t) => ({ tpl: t, ctx: buildContext(a, dd), check: dd, slot: dd.slot || 0, pre: dd.preprinted || t.preprinted });
  const after = (chk) => { const a = acct(); S.draft = { ...newDraft(a.id), templateId: d.templateId, slot: d.slot, preprinted: d.preprinted }; emit(); renderWrite(v); toast(`Check #${chk.number} saved to register and books`); };
  v.querySelector('#wPdf').onclick = async () => {
    if (!allow('checks')) return;
    const amt = validate(); if (amt == null) return; const a = acct(), t = tpl(); const dd = { ...d, amount: amt };
    toast('Building PDF…'); await checksPDF([job(dd, a, t)], { printer: activePrinter(), preprinted: dd.preprinted, name: `check-${dd.number}.pdf` });
    after(record(dd, a, t));
  };
  v.querySelector('#wPrint').onclick = () => { if (!allow('checks')) return; const amt = validate(); if (amt == null) return; const a = acct(), t = tpl(); const dd = { ...d, amount: amt }; const j = job(dd, a, t); after(record(dd, a, t)); printJobs([j], activePrinter(), `check-${dd.number}.pdf`); };
  v.querySelector('#wBatch').onclick = () => {
    if (!allow('checks')) return;
    const amt = validate(); if (amt == null) return; const a = acct(), t = tpl(); const dd = { ...d, amount: amt };
    batch.push(job(dd, a, t)); record(dd, a, t); S.draft = { ...newDraft(a.id), templateId: d.templateId, preprinted: d.preprinted }; S.draft.number = a.nextCheck; emit(); renderWrite(v); toast(`Added #${dd.number} — ${batch.length} in batch`);
  };
  v.querySelector('#wBatchPrint').onclick = async () => { toast('Building batch PDF…'); await checksPDF(batch.map((j, i) => ({ ...j, slot: j.slot })), { printer: activePrinter(), name: `check-batch-${todayISO()}.pdf` }); batch.length = 0; renderWrite(v); };
  v.querySelector('#wSig').onclick = () => signatureDialog(acct(), (sig) => { acct().signature = sig; emit(); preview(); });
  v.querySelector('#wAcct').onclick = () => accountDialog(acct(), () => renderWrite(v));
  v.querySelector('#wDesign').onclick = () => window.cfGo('designer', d.templateId);
  wRO?.disconnect(); const ro = new ResizeObserver(() => preview()); wRO = ro; ro.observe(v.querySelector('#wStage'));
  preview();
  return () => { ro.disconnect(); if (wRO === ro) wRO = null; };
}
