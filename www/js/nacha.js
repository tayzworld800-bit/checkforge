// NACHA ACH file builder (PPD / CCD / WEB). Pure functions — no DOM — so it can be unit-tested.
// Record layouts follow the Nacha Operating Rules, Appendix Three (94-character fixed-width records, blocking factor 10).

export const TXN = { checking: { credit: '22', debit: '27', prenoteCredit: '23', prenoteDebit: '28' }, savings: { credit: '32', debit: '37', prenoteCredit: '33', prenoteDebit: '38' } };
export const RETURN_CODES = [
  ['R01', 'Insufficient funds'], ['R02', 'Account closed'], ['R03', 'No account / unable to locate'], ['R04', 'Invalid account number'],
  ['R05', 'Unauthorized debit to consumer account (corporate SEC code)'], ['R07', 'Authorization revoked by customer'], ['R08', 'Payment stopped'],
  ['R10', 'Customer advises not authorized'], ['R16', 'Account frozen'], ['R20', 'Non-transaction account'], ['R29', 'Corporate customer advises not authorized'],
];

// ---------- banking days (Federal Reserve holiday schedule) ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nth = (y, m, dow, n) => { const d = new Date(y, m, 1); const add = (dow - d.getDay() + 7) % 7; return new Date(y, m, 1 + add + (n - 1) * 7); };
const last = (y, m, dow) => { const d = new Date(y, m + 1, 0); return new Date(y, m, d.getDate() - ((d.getDay() - dow + 7) % 7)); };
export function fedHolidays(y) {
  const fixed = [[0, 1], [5, 19], [6, 4], [10, 11], [11, 25]].map(([m, d]) => new Date(y, m, d));
  const out = new Set();
  // Fed rule: a holiday on Sunday is observed Monday; a holiday on Saturday is NOT moved (banks open Friday).
  for (const d of fixed) { if (d.getDay() === 0) out.add(iso(new Date(y, d.getMonth(), d.getDate() + 1))); else if (d.getDay() !== 6) out.add(iso(d)); }
  [nth(y, 0, 1, 3), nth(y, 1, 1, 3), last(y, 4, 1), nth(y, 8, 1, 1), nth(y, 9, 1, 2), nth(y, 10, 4, 4)].forEach((d) => out.add(iso(d)));
  return out;
}
export function isBankingDay(s) { const d = new Date(s + 'T12:00:00'); const w = d.getDay(); return w !== 0 && w !== 6 && !fedHolidays(d.getFullYear()).has(s); }
export function nextBankingDay(s, skip = 1) { const d = new Date(s + 'T12:00:00'); let n = 0; while (n < skip || !isBankingDay(iso(d))) { d.setDate(d.getDate() + 1); if (isBankingDay(iso(d))) n++; } return iso(d); }
export const sameDayLimit = (s) => (s >= '2027-09-17' ? 10_000_000 : 1_000_000);

// ---------- field helpers ----------
const clean = (s) => String(s ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9 &'(),\-./#*@:;+]/g, ' ');
export const alpha = (s, n) => clean(s).slice(0, n).padEnd(n, ' ');
export const num = (v, n) => { const s = String(v ?? '').replace(/\D/g, ''); if (s.length > n) throw new Error(`Value ${s} longer than ${n} digits`); return s.padStart(n, '0'); };
const rjust = (s, n) => clean(s).slice(0, n).padStart(n, ' ');
const yymmdd = (s) => s.replace(/-/g, '').slice(2);
const cents = (amt) => Math.round(Number(amt) * 100);

export function validABA(r) {
  if (!/^\d{9}$/.test(r || '')) return false;
  const d = r.split('').map(Number);
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])) % 10 === 0;
}

/**
 * Build a NACHA file.
 * cfg: { immDest, immDestName, immOrigin, immOriginName, companyName, companyId, odfi (8 digits), fileIdModifier, balanced, offset: {routing, account, acctType}, refCode, crlf }
 * batches: [{ sec, description, effectiveDate, discretionary, entries: [{ direction: 'credit'|'debit', prenote, acctType, routing, account, amount, idNumber, name, addenda, paymentType }] }]
 * Returns { text, lines, summary }.
 */
export function buildNACHA(cfg, batches, now = new Date()) {
  if (!validABA(cfg.immDest)) throw new Error('Immediate destination must be a valid 9-digit routing number');
  const odfi = num(cfg.odfi, 8);
  const lines = [];
  const date = iso(now);
  const hhmm = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  // 1 — File Header
  lines.push('1' + '01' + ' ' + num(cfg.immDest, 9) + rjust(cfg.immOrigin, 10) + yymmdd(date) + hhmm + alpha(cfg.fileIdModifier || 'A', 1) + '094' + '10' + '1' + alpha(cfg.immDestName, 23) + alpha(cfg.immOriginName, 23) + alpha(cfg.refCode || '', 8));
  let fileEntries = 0, fileHash = 0, fileDebit = 0, fileCredit = 0, trace = 0;
  const summary = [];
  batches.forEach((b, bi) => {
    const batchNo = num(bi + 1, 7);
    const entries = [...b.entries];
    const realDebits = entries.filter((e) => e.direction === 'debit' && !e.prenote).reduce((s, e) => s + cents(e.amount), 0);
    const realCredits = entries.filter((e) => e.direction === 'credit' && !e.prenote).reduce((s, e) => s + cents(e.amount), 0);
    if (cfg.balanced && cfg.offset && (realDebits || realCredits)) {
      const net = realCredits - realDebits; // positive: we must debit our own account
      if (net !== 0) entries.push({ direction: net > 0 ? 'debit' : 'credit', acctType: cfg.offset.acctType || 'checking', routing: cfg.offset.routing, account: cfg.offset.account, amount: Math.abs(net) / 100, idNumber: 'OFFSET', name: cfg.companyName, offset: true });
    }
    const hasD = entries.some((e) => e.direction === 'debit'), hasC = entries.some((e) => e.direction === 'credit');
    const scc = hasD && hasC ? '200' : hasD ? '225' : '220';
    // 5 — Batch Header
    lines.push('5' + scc + alpha(cfg.companyName, 16) + alpha(b.discretionary || '', 20) + rjust(cfg.companyId, 10) + alpha(b.sec, 3) + alpha(b.description, 10) + alpha(b.descriptiveDate || '', 6) + yymmdd(b.effectiveDate) + '   ' + '1' + odfi + batchNo);
    let count = 0, hash = 0, debit = 0, credit = 0;
    for (const e of entries) {
      if (!validABA(e.routing)) throw new Error(`Invalid routing number for ${e.name}`);
      const codes = TXN[e.acctType === 'savings' ? 'savings' : 'checking'];
      const code = e.prenote ? (e.direction === 'credit' ? codes.prenoteCredit : codes.prenoteDebit) : codes[e.direction];
      const amt = e.prenote ? 0 : cents(e.amount);
      if (amt > 9999999999) throw new Error('Amount too large for an ACH entry');
      trace++;
      const addenda = e.addenda ? 1 : 0;
      const disc = b.sec === 'WEB' ? alpha(e.paymentType || 'S', 2) : alpha(e.discretionary || '', 2);
      // 6 — Entry Detail
      lines.push('6' + code + e.routing.slice(0, 8) + e.routing[8] + alpha(String(e.account).replace(/[^0-9A-Za-z-]/g, ''), 17) + num(amt, 10) + alpha(e.idNumber || '', 15) + alpha(e.name, 22) + disc + String(addenda) + odfi + num(trace, 7));
      if (addenda) lines.push('7' + '05' + alpha(e.addenda, 80) + '0001' + num(trace, 7)); // 7 — Addenda (type 05)
      count += 1 + addenda; hash += Number(e.routing.slice(0, 8));
      if (e.direction === 'debit') debit += amt; else credit += amt;
    }
    const h10 = String(hash).slice(-10);
    // 8 — Batch Control
    lines.push('8' + scc + num(count, 6) + num(h10, 10) + num(debit, 12) + num(credit, 12) + rjust(cfg.companyId, 10) + ' '.repeat(19) + ' '.repeat(6) + odfi + batchNo);
    fileEntries += count; fileHash += hash; fileDebit += debit; fileCredit += credit;
    summary.push({ batch: bi + 1, sec: b.sec, description: b.description, effectiveDate: b.effectiveDate, entries: entries.length, debit: debit / 100, credit: credit / 100, serviceClass: scc });
  });
  const blockCount = Math.ceil((lines.length + 1) / 10);
  // 9 — File Control
  lines.push('9' + num(batches.length, 6) + num(blockCount, 6) + num(fileEntries, 8) + num(String(fileHash).slice(-10), 10) + num(fileDebit, 12) + num(fileCredit, 12) + ' '.repeat(39));
  while (lines.length % 10) lines.push('9'.repeat(94));
  for (const l of lines) if (l.length !== 94) throw new Error(`Internal error: record length ${l.length}`);
  return { text: lines.join(cfg.crlf === false ? '\n' : '\r\n') + (cfg.crlf === false ? '\n' : '\r\n'), lines, summary, totals: { debit: fileDebit / 100, credit: fileCredit / 100, entries: fileEntries, blocks: blockCount } };
}

// Independent parser used to self-check every generated file before it's offered for download.
export function verifyNACHA(text) {
  const L = text.split(/\r?\n/).filter(Boolean); const errs = [];
  if (L.some((l) => l.length !== 94)) errs.push('Every record must be 94 characters');
  if (L.length % 10) errs.push('Line count must be a multiple of 10');
  if (L[0]?.[0] !== '1') errs.push('First record must be a File Header (1)');
  let b = null, fileCount = 0, fileHash = 0, fd = 0, fc = 0, batches = 0;
  for (const l of L) {
    const t = l[0];
    if (t === '5') { b = { count: 0, hash: 0, d: 0, c: 0, no: l.slice(87, 94) }; batches++; }
    else if (t === '6') { b.count++; b.hash += +l.slice(3, 11); const code = l.slice(1, 3); const a = +l.slice(29, 39); if (['22', '23', '32', '33'].includes(code)) b.c += a; else b.d += a; }
    else if (t === '7') b.count++;
    else if (t === '8') {
      if (+l.slice(4, 10) !== b.count) errs.push(`Batch ${b.no}: entry count mismatch`);
      if (l.slice(10, 20) !== String(b.hash).slice(-10).padStart(10, '0')) errs.push(`Batch ${b.no}: entry hash mismatch`);
      if (+l.slice(20, 32) !== b.d || +l.slice(32, 44) !== b.c) errs.push(`Batch ${b.no}: totals mismatch`);
      if (l.slice(87, 94) !== b.no) errs.push(`Batch ${b.no}: batch number mismatch`);
      fileCount += b.count; fileHash += b.hash; fd += b.d; fc += b.c; b = null;
    } else if (t === '9' && !/^9+$/.test(l)) {
      if (+l.slice(1, 7) !== batches) errs.push('File control: batch count mismatch');
      if (+l.slice(7, 13) !== L.length / 10) errs.push('File control: block count mismatch');
      if (+l.slice(13, 21) !== fileCount) errs.push('File control: entry count mismatch');
      if (l.slice(21, 31) !== String(fileHash).slice(-10).padStart(10, '0')) errs.push('File control: hash mismatch');
      if (+l.slice(31, 43) !== fd || +l.slice(43, 55) !== fc) errs.push('File control: totals mismatch');
    }
  }
  return errs;
}
