// Bookkeeping math: P&L, Schedule C, self-employment tax, 1099 tracking.
import { S, catById, kindOf } from './state.js';

export const SS_WAGE_BASE = { 2025: 176100, 2026: 184500, 2027: 192300 };
export const NEC_THRESHOLD = (y) => (y >= 2026 ? 2000 : 600);
export const MILEAGE = (iso) => { const [y, m] = iso.split('-').map(Number); if (y === 2026) return m <= 6 ? 0.725 : 0.76; if (y === 2025) return 0.70; return 0.725; };
export const EST_DUE = (y) => [`${y}-04-15`, `${y}-06-15`, `${y}-09-15`, `${y + 1}-01-15`];
export const NEC_DUE = (y) => (y === 2026 ? '2027-02-01' : `${y + 1}-01-31`);

export const inYear = (iso, y) => String(iso || '').startsWith(String(y));

export function yearSummary(year = S.tax.year) {
  const tx = S.transactions.filter((t) => inYear(t.date, year));
  const byCat = {}; let income = 0, expenses = 0, uncategorized = 0, nonded = 0;
  for (const t of tx) {
    const amt = Number(t.amount) || 0;
    if (!t.categoryId) { uncategorized++; }
    const c = catById(t.categoryId);
    if (t.type === 'income') income += amt;
    else { if (t.categoryId === 'nonded') nonded += amt; else expenses += amt; }
    const k = t.categoryId || (t.type === 'income' ? '_uninc' : '_unexp');
    byCat[k] = (byCat[k] || 0) + amt;
  }
  const miles = S.mileage.filter((m) => inYear(m.date, year));
  const mileageDed = miles.reduce((s, m) => s + (Number(m.miles) || 0) * MILEAGE(m.date), 0);
  const totalMiles = miles.reduce((s, m) => s + (Number(m.miles) || 0), 0);
  // Schedule C lines
  const lines = {};
  for (const c of S.categories) {
    if (!c.line) continue;
    let v = byCat[c.id] || 0;
    if (c.id === 'exp_meals') v = v * 0.5;
    if (c.id === 'exp_car') v += mileageDed;
    if (v) lines[c.line] = (lines[c.line] || 0) + v;
  }
  if (byCat._unexp) lines['27a'] = (lines['27a'] || 0) + byCat._unexp;
  if (byCat._uninc) lines['1'] = (lines['1'] || 0) + byCat._uninc;
  const gross = (lines['1'] || 0) + (lines['6'] || 0);
  const cogs = lines['4'] || 0;
  const deductible = Object.entries(lines).filter(([l]) => !['1', '6', '4'].includes(l)).reduce((s, [, v]) => s + v, 0);
  const net = gross - cogs - deductible;
  return { year, tx, income, expenses, nonded, uncategorized, byCat, lines, gross, cogs, deductible, net, mileageDed, totalMiles };
}

export function taxEstimate(sum = yearSummary()) {
  const t = S.tax; const net = Math.max(0, sum.net);
  const nese = net * 0.9235;
  const base = Math.max(0, (SS_WAGE_BASE[sum.year] || 184500) - (Number(t.otherWages) || 0));
  const se = nese >= 400 ? Math.min(nese, base) * 0.124 + nese * 0.029 : 0;
  const halfSE = se / 2;
  const taxable = Math.max(0, net - halfSE);
  const income = taxable * (Number(t.incomeRate) || 0) / 100;
  const state = net * (Number(t.stateRate) || 0) / 100;
  const total = se + income + state;
  const fed = se + income;
  const paid = (t.estPaid || []).reduce((s, v) => s + (Number(v) || 0), 0);
  return { net, nese, se, halfSE, taxable, income, state, total, fed, quarterly: fed / 4, paid, remaining: Math.max(0, fed - paid), effective: net ? total / net : 0 };
}

export function vendors1099(year = S.tax.year) {
  const thr = NEC_THRESHOLD(year); const map = {};
  for (const t of S.transactions) {
    if (t.type !== 'expense' || !inYear(t.date, year) || t.categoryId === 'nonded') continue;
    const k = (t.party || '').trim(); if (!k) continue;
    map[k] = map[k] || { name: k, total: 0, reportable: 0, card: 0, count: 0 };
    map[k].total += Number(t.amount) || 0; map[k].count++;
    if (t.method === 'card') map[k].card += Number(t.amount) || 0; else map[k].reportable += Number(t.amount) || 0;
  }
  return Object.values(map).map((v) => {
    const vendor = S.payees.find((p) => p.name.toLowerCase() === v.name.toLowerCase());
    const excluded = vendor && ['corp', 'gov'].includes(vendor.entity);
    const likely = vendor ? vendor.is1099 || ['individual', 'llc', 'attorney', 'partnership'].includes(vendor.entity) && !excluded : false;
    const needs = (vendor?.entity === 'attorney' || (likely && !excluded)) && v.reportable >= thr;
    return { ...v, vendor, needs, near: likely && !needs && v.reportable >= thr * 0.7, threshold: thr };
  }).sort((a, b) => b.reportable - a.reportable);
}

export function monthly(year = S.tax.year) {
  const m = Array.from({ length: 12 }, () => ({ inc: 0, exp: 0 }));
  for (const t of S.transactions) {
    if (!inYear(t.date, year) || t.categoryId === 'nonded') continue;
    const i = Number(t.date.slice(5, 7)) - 1; if (t.type === 'income') m[i].inc += Number(t.amount) || 0; else m[i].exp += Number(t.amount) || 0;
  }
  return m;
}

export function arSummary() {
  const total = (inv) => inv.items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.rate) || 0), 0) * (1 + (Number(inv.taxRate) || 0) / 100);
  const open = S.invoices.filter((i) => i.status === 'sent');
  return { open: open.reduce((s, i) => s + total(i), 0), count: open.length, total };
}

export function snapshot() {
  const sum = yearSummary(); const est = taxEstimate(sum);
  const lines = Object.fromEntries(Object.entries(sum.lines).map(([k, v]) => [k, Math.round(v)]));
  return {
    business: S.tax.businessName, entity: S.tax.entity, filingStatus: S.tax.filingStatus, state: S.tax.state, taxYear: sum.year, today: new Date().toISOString().slice(0, 10),
    grossReceipts: Math.round(sum.gross), cogs: Math.round(sum.cogs), deductibleExpenses: Math.round(sum.deductible), netProfit: Math.round(sum.net),
    scheduleCLines: lines, businessMiles: sum.totalMiles, mileageDeduction: Math.round(sum.mileageDed), nonDeductibleOwnerDraws: Math.round(sum.nonded), uncategorizedTransactions: sum.uncategorized,
    estimate: { seTax: Math.round(est.se), incomeTaxAtUserRate: Math.round(est.income), userIncomeRatePct: S.tax.incomeRate, stateAtUserRatePct: S.tax.stateRate, stateTax: Math.round(est.state), estimatedPaid: est.paid, quarterlyFederal: Math.round(est.quarterly) },
    contractors: vendors1099().slice(0, 12).map((v) => ({ name: v.name, paidByCheckOrBank: Math.round(v.reportable), paidByCard: Math.round(v.card), entity: v.vendor?.entity || 'unknown', w9OnFile: !!v.vendor?.w9, needs1099: v.needs })),
    openInvoices: Math.round(arSummary().open),
  };
}

// ---------- Account balances ----------
export function accountActivity(a, upTo = '9999-12-31') {
  const since = a.openingDate || '0000-01-01';
  let inflow = 0, outflow = 0, n = 0;
  for (const t of S.transactions) { if (t.accountId !== a.id || t.date < since || t.date > upTo) continue; n++; if (t.type === 'income') inflow += +t.amount || 0; else outflow += +t.amount || 0; }
  for (const x of S.transfers || []) { if (x.date < since || x.date > upTo) continue; if (x.toId === a.id) { inflow += +x.amount || 0; n++; } if (x.fromId === a.id) { outflow += +x.amount || 0; n++; } }
  return { inflow, outflow, n };
}
// Assets: money you have. Liabilities (cards, loans): amount you owe.
export function accountBalance(a) {
  const { inflow, outflow } = accountActivity(a); const open = +a.openingBalance || 0;
  return kindOf(a).liability ? open + outflow - inflow : open + inflow - outflow;
}
export function balanceSheet() {
  let cash = 0, cards = 0, loans = 0;
  for (const a of S.accounts) { const b = accountBalance(a); const k = kindOf(a); if (!k.liability) cash += b; else if (k.id === 'credit') cards += b; else loans += b; }
  return { cash, cards, loans, net: cash - cards - loans };
}
