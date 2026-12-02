import { uid, clone, todayISO } from './util.js';

export const FORMATS = {
  'biz-voucher': { label: 'Business voucher — 1 check + 2 stubs', w: 8.5, h: 3.5, perPage: 1, stubs: true,
    slots: [{ label: 'Top', x: 0, y: 0 }, { label: 'Middle', x: 0, y: 3.667 }, { label: 'Bottom', x: 0, y: 7.333 }] },
  'biz-3up': { label: 'Business — 3 checks per page', w: 8.5, h: 3.5, perPage: 3, stubs: false,
    slots: [{ label: 'Top', x: 0, y: 0 }, { label: 'Middle', x: 0, y: 3.667 }, { label: 'Bottom', x: 0, y: 7.333 }] },
  'personal-3up': { label: 'Personal wallet — 3 per page, stub left', w: 6, h: 2.75, perPage: 3, stubs: false,
    slots: [{ label: 'Top', x: 2.5, y: 0.458 }, { label: 'Middle', x: 2.5, y: 4.125 }, { label: 'Bottom', x: 2.5, y: 7.792 }] },
  'custom': { label: 'Custom size', w: 8.5, h: 3.5, perPage: 1, stubs: false, slots: [{ label: 'Top', x: 0, y: 0 }] },
};

const baseText = { kind: 'text', font: 'LibreFranklin', size: 9, bold: false, italic: false, color: '#1b2430', align: 'left', lineHeight: 1.2,
  letterSpacing: 0, upper: false, fit: true, fill: 'none', opacity: 1, visible: true, locked: false, printable: true, dataField: false, rotate: 0 };
const T = (name, x, y, w, text, o = {}) => ({ id: uid('el'), name, ...baseText, x, y, w, h: 0.2, text, ...o });
const L = (name, x, y, w, o = {}) => ({ id: uid('el'), name, kind: 'line', x, y, w, h: 0, stroke: '#1b2430', strokeWidth: 0.6, dash: 'solid', microText: '', microColor: '#1b2430', opacity: 1, visible: true, locked: false, printable: true, dataField: false, rotate: 0, ...o });
const R = (name, x, y, w, h, o = {}) => ({ id: uid('el'), name, kind: 'rect', x, y, w, h, stroke: '#1b2430', strokeWidth: 0.7, fillColor: '#ffffff', fillOpacity: 0.85, radius: 0.03, dash: 'solid', opacity: 1, visible: true, locked: false, printable: true, dataField: false, rotate: 0, ...o });
const IMG = (name, x, y, w, h, src, o = {}) => ({ id: uid('el'), name, kind: 'image', x, y, w, h, src, fitMode: 'contain', opacity: 1, visible: true, locked: false, printable: true, dataField: false, rotate: 0, ...o });
const MICR = (o = {}) => ({ id: uid('el'), name: 'MICR line', kind: 'micr', x: 0, y: 0, w: 0, h: 0, layout: 'business', nudgeX: 0, nudgeY: 0, checkDigits: 6, custom: '', color: '#000000', opacity: 1, visible: true, locked: false, printable: true, dataField: true, rotate: 0, ...o });

export function makeBusinessTemplate(name = 'Business Classic', o = {}) {
  const ink = o.ink || '#1b2430', accent = o.accent || '#1f6f5c';
  const els = [
    IMG('Logo', 0.35, 0.28, 0.72, 0.72, 'account.logo'),
    T('Company name', 1.17, 0.28, 2.6, '{owner.name}', { size: 12, bold: true, color: ink, font: o.nameFont || 'LibreFranklin', upper: !!o.upperName }),
    T('Company address', 1.17, 0.5, 2.6, '{owner.address1}\n{owner.address2}\n{owner.phone}', { size: 7.5, color: ink }),
    T('Bank', 3.95, 0.28, 2.2, '{bank.name}\n{bank.address}', { size: 7.5, align: 'center', color: ink }),
    T('Fractional routing', 6.2, 0.58, 1, '{bank.fractional}', { size: 7, align: 'center', color: ink }),
    T('Check number', 6.95, 0.26, 1.25, '{check.number}', { size: 12, bold: true, align: 'right', color: ink, dataField: true }),
    T('Date label', 5.8, 0.98, 0.5, 'DATE', { size: 7, color: ink, letterSpacing: 0.6 }),
    T('Date', 6.32, 0.9, 1.3, '{check.date}', { size: 10, font: 'CourierPrime', dataField: true }),
    L('Date line', 6.28, 1.1, 1.4, { stroke: ink }),
    T('Pay label', 0.35, 1.24, 0.8, 'PAY TO THE\nORDER OF', { size: 6.5, color: ink, letterSpacing: 0.4 }),
    T('Payee', 1.16, 1.27, 5.3, '{check.payee}', { size: 11, font: 'CourierPrime', bold: true, dataField: true }),
    L('Payee line', 1.12, 1.5, 5.45, { stroke: ink }),
    T('Dollar sign', 6.7, 1.27, 0.18, '$', { size: 12, bold: true, color: ink }),
    R('Amount box', 6.88, 1.2, 1.32, 0.34, { stroke: ink }),
    T('Amount', 6.92, 1.28, 1.24, '{check.amount}', { size: 11, bold: true, font: 'CourierPrime', align: 'right', dataField: true }),
    T('Amount in words', 0.35, 1.74, 6.85, '{check.amountWords}', { size: 10, font: 'CourierPrime', fill: 'stars', dataField: true }),
    L('Words line', 0.35, 1.95, 6.95, { stroke: ink }),
    T('Dollars label', 7.38, 1.84, 0.8, 'DOLLARS', { size: 7, color: ink, letterSpacing: 0.6 }),
    T('Payee address', 1.0, 2.1, 3.2, '{check.payeeAddress}', { size: 8, font: 'CourierPrime', dataField: true }),
    T('Memo label', 0.35, 2.72, 0.45, 'MEMO', { size: 7, color: ink, letterSpacing: 0.6 }),
    T('Memo', 0.82, 2.62, 3.1, '{check.memo}', { size: 9, font: 'CourierPrime', dataField: true }),
    L('Memo line', 0.78, 2.84, 3.25, { stroke: ink }),
    IMG('Signature', 5.1, 2.26, 2.8, 0.56, 'account.signature', { dataField: true }),
    L('Signature line', 4.9, 2.84, 3.3, { stroke: ink, microText: 'AUTHORIZEDSIGNATURE', microColor: ink }),
    T('Signature label', 4.9, 2.88, 3.3, 'AUTHORIZED SIGNATURE', { size: 5.5, align: 'center', color: ink, letterSpacing: 0.8 }),
    MICR({ layout: 'business' }),
  ];
  return { id: uid('tpl'), name, format: 'biz-voucher', w: 8.5, h: 3.5, slots: clone(FORMATS['biz-voucher'].slots),
    background: { color: o.paper || '#f3f6f1', pattern: o.pattern || 'guilloche', patternColor: accent, patternOpacity: 0.16, image: '', imageOpacity: 1, imageFit: 'stretch', microprintText: '' },
    border: { style: o.border || 'double', color: accent, width: 1.2, inset: 0.12, radius: 0.04 },
    watermark: { text: o.watermark || '', color: accent, opacity: 0.08, size: 54, rotate: -12, font: 'Cinzel' },
    stub: { enabled: true, showLines: true, title: '{owner.name}' },
    preprinted: false,
    elements: els, createdAt: Date.now(), updatedAt: Date.now() };
}

export function makePersonalTemplate(name = 'Personal Wallet', o = {}) {
  const ink = o.ink || '#1d2a44', accent = o.accent || '#3a5a9b';
  const els = [
    T('Name', 0.3, 0.2, 3, '{owner.name}', { size: 10, bold: true, color: ink, font: o.nameFont || 'LibreBaskerville' }),
    T('Address', 0.3, 0.38, 3, '{owner.address1}\n{owner.address2}', { size: 7, color: ink }),
    T('Check number', 4.9, 0.2, 0.85, '{check.number}', { size: 10, bold: true, align: 'right', color: ink, dataField: true }),
    T('Fractional routing', 4.75, 0.42, 1, '{bank.fractional}', { size: 6, align: 'right', color: ink }),
    T('Date label', 3.65, 0.78, 0.5, 'DATE', { size: 6.5, color: ink, letterSpacing: 0.5 }),
    T('Date', 4.12, 0.71, 1.5, '{check.date}', { size: 9, font: 'CourierPrime', dataField: true }),
    L('Date line', 4.08, 0.9, 1.65, { stroke: ink }),
    T('Pay label', 0.3, 1.04, 0.7, 'PAY TO THE\nORDER OF', { size: 6, color: ink }),
    T('Payee', 1.0, 1.05, 3.65, '{check.payee}', { size: 10, font: 'CourierPrime', bold: true, dataField: true }),
    L('Payee line', 0.96, 1.25, 3.8, { stroke: ink }),
    T('Dollar sign', 4.86, 1.05, 0.15, '$', { size: 10, bold: true, color: ink }),
    R('Amount box', 5.0, 0.99, 0.8, 0.3, { stroke: ink }),
    T('Amount', 5.03, 1.06, 0.74, '{check.amount}', { size: 9.5, bold: true, font: 'CourierPrime', align: 'right', dataField: true }),
    T('Amount in words', 0.3, 1.42, 4.85, '{check.amountWords}', { size: 9, font: 'CourierPrime', fill: 'stars', dataField: true }),
    L('Words line', 0.3, 1.6, 5.05, { stroke: ink }),
    T('Dollars label', 5.4, 1.5, 0.6, 'DOLLARS', { size: 6, color: ink }),
    T('Bank', 0.3, 1.7, 2.6, '{bank.name}', { size: 7, bold: true, color: ink }),
    T('Memo label', 0.3, 2.12, 0.4, 'FOR', { size: 6.5, color: ink }),
    T('Memo', 0.66, 2.02, 2.2, '{check.memo}', { size: 8.5, font: 'CourierPrime', dataField: true }),
    L('Memo line', 0.62, 2.22, 2.3, { stroke: ink }),
    IMG('Signature', 3.4, 1.74, 2.25, 0.47, 'account.signature', { dataField: true }),
    L('Signature line', 3.3, 2.22, 2.45, { stroke: ink, microText: 'AUTHORIZEDSIGNATURE', microColor: ink }),
    MICR({ layout: 'personal', checkDigits: 4 }),
  ];
  return { id: uid('tpl'), name, format: 'personal-3up', w: 6, h: 2.75, slots: clone(FORMATS['personal-3up'].slots),
    background: { color: o.paper || '#eef2f9', pattern: o.pattern || 'waves', patternColor: accent, patternOpacity: 0.18, image: '', imageOpacity: 1, imageFit: 'stretch', microprintText: '' },
    border: { style: o.border || 'solid', color: accent, width: 0.8, inset: 0.08, radius: 0.06 },
    watermark: { text: '', color: accent, opacity: 0.08, size: 40, rotate: -10, font: 'Cinzel' },
    stub: { enabled: false, showLines: true, title: '{owner.name}' },
    preprinted: false,
    elements: els, createdAt: Date.now(), updatedAt: Date.now() };
}

function makeSeedTemplates() {
  const a = makeBusinessTemplate('Business Classic');
  const b = makeBusinessTemplate('Executive Navy', { ink: '#13233f', accent: '#1d3b6e', paper: '#f2f4f8', pattern: 'crosshatch', border: 'solid', nameFont: 'Cinzel', upperName: false, watermark: '' });
  const c = makePersonalTemplate('Personal Wallet');
  const d = makeBusinessTemplate('Blank-stock Minimal', { ink: '#222222', accent: '#555555', paper: '#ffffff', pattern: 'none', border: 'none' });
  const e = makeBusinessTemplate('Pre-printed Stock (data only)', { pattern: 'none', border: 'none', paper: '#ffffff' });
  e.preprinted = true;
  return [a, b, c, d, e];
}

function seedAccounts() {
  return [
    { id: uid('acct'), type: 'business', label: 'Operating', ownerName: 'Coastline Builders LLC', address1: '1820 Shadowridge Dr, Suite 4', address2: 'Vista, CA 92081', phone: '(760) 555-0142',
      bankName: 'Pacific Harbor Bank', bankAddress: 'Vista Branch · Vista, CA', routing: '122000247', account: '004417820193', fractional: '90-4024/1220', nextCheck: 1043,
      logo: '', signature: { mode: 'typed', image: '', text: 'J. Rivera', font: 'Allura' }, defaultTemplate: null, color: '#1f6f5c', kind: 'checking', openingBalance: 24500, openingDate: `${new Date().getFullYear()}-01-01` },
    { id: uid('acct'), type: 'personal', label: 'Household', ownerName: 'Jordan & Alex Rivera', address1: '455 Hillside Terrace', address2: 'Vista, CA 92084', phone: '',
      bankName: 'North County Credit Union', bankAddress: 'San Diego, CA', routing: '322271627', account: '7730018842', fractional: '90-7162/3222', nextCheck: 2187,
      logo: '', signature: { mode: 'typed', image: '', text: 'Jordan Rivera', font: 'HomemadeApple' }, defaultTemplate: null, color: '#3a5a9b', kind: 'checking', openingBalance: 6200, openingDate: `${new Date().getFullYear()}-01-01` },
    { id: uid('acct'), kind: 'savings', type: 'business', label: 'Tax reserve', ownerName: 'Coastline Builders LLC', bankName: 'Pacific Harbor Bank', account: '004417820551', openingBalance: 8000, openingDate: `${new Date().getFullYear()}-01-01`, color: '#1f6f5c' },
    { id: uid('acct'), kind: 'credit', type: 'business', label: 'Business Visa', ownerName: 'Coastline Builders LLC', bankName: 'Pacific Harbor Bank', account: '4417', openingBalance: 0, openingDate: `${new Date().getFullYear()}-01-01`, creditLimit: 15000, color: '#8a5a1f' },
    { id: uid('acct'), kind: 'cash', type: 'business', label: 'Petty cash', ownerName: 'Coastline Builders LLC', bankName: '', account: '', openingBalance: 300, openingDate: `${new Date().getFullYear()}-01-01`, color: '#55606b' },
  ];
}

function seedChecks(accts) {
  const p = ['Granite Supply Co.', 'SDG&E', 'Mesa Lumber', 'County of San Diego', 'Rancho Plumbing', 'Avery Electric'];
  const out = []; const now = new Date();
  for (let i = 0; i < 9; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i * 4);
    const acct = accts[i % 3 === 2 ? 1 : 0];
    out.push({ id: uid('chk'), accountId: acct.id, templateId: null, number: (i % 3 === 2 ? 2186 : 1042) - i, payee: i % 3 === 2 ? ['Vista Irrigation District', 'Palomar Family Dental', 'Little Sprouts Preschool'][(i - 2) / 3] : p[i % p.length], payeeAddress: '',
      amount: Math.round((180 + ((i * 7919) % 4200)) * 100 + (i * 37) % 100) / 100, date: d.toISOString().slice(0, 10), memo: i % 3 === 2 ? ['Water bill', 'Cleaning', 'November tuition'][(i - 2) / 3] : ['Invoice 4471', 'Utilities', 'Framing lumber', 'Permit fee', 'Rough-in', 'Panel upgrade'][i % 6],
      status: i === 4 ? 'void' : 'printed', createdAt: d.getTime() });
  }
  return out;
}

export const ACCOUNT_KINDS = [
  { id: 'checking', name: 'Checking', icon: 'landmark', group: 'Bank accounts', liability: false, checks: true },
  { id: 'savings', name: 'Savings', icon: 'piggy-bank', group: 'Bank accounts', liability: false },
  { id: 'credit', name: 'Credit card', icon: 'credit-card', group: 'Credit cards', liability: true },
  { id: 'cash', name: 'Cash', icon: 'wallet', group: 'Cash', liability: false },
  { id: 'loan', name: 'Loan / line of credit', icon: 'hand-coins', group: 'Loans', liability: true },
];
export const kindOf = (a) => ACCOUNT_KINDS.find((k) => k.id === (a?.kind || 'checking')) || ACCOUNT_KINDS[0];
export const checkingAccounts = () => S.accounts.filter((a) => (a.kind || 'checking') === 'checking');

export const SCHEDULE_C = [
  { id: 'inc_sales', name: 'Sales & services', type: 'income', line: '1' },
  { id: 'inc_other', name: 'Other income', type: 'income', line: '6' },
  { id: 'exp_adv', name: 'Advertising', type: 'expense', line: '8' },
  { id: 'exp_car', name: 'Car & truck', type: 'expense', line: '9' },
  { id: 'exp_comm', name: 'Commissions & fees', type: 'expense', line: '10' },
  { id: 'exp_contract', name: 'Contract labor', type: 'expense', line: '11' },
  { id: 'exp_depr', name: 'Depreciation / equipment', type: 'expense', line: '13' },
  { id: 'exp_ins', name: 'Insurance', type: 'expense', line: '15' },
  { id: 'exp_int', name: 'Interest', type: 'expense', line: '16b' },
  { id: 'exp_legal', name: 'Legal & professional', type: 'expense', line: '17' },
  { id: 'exp_office', name: 'Office expense', type: 'expense', line: '18' },
  { id: 'exp_rent_eq', name: 'Rent — vehicles & equipment', type: 'expense', line: '20a' },
  { id: 'exp_rent', name: 'Rent — property', type: 'expense', line: '20b' },
  { id: 'exp_repairs', name: 'Repairs & maintenance', type: 'expense', line: '21' },
  { id: 'exp_supplies', name: 'Supplies & materials', type: 'expense', line: '22' },
  { id: 'exp_taxes', name: 'Taxes & licenses', type: 'expense', line: '23' },
  { id: 'exp_travel', name: 'Travel', type: 'expense', line: '24a' },
  { id: 'exp_meals', name: 'Meals (50% deductible)', type: 'expense', line: '24b' },
  { id: 'exp_util', name: 'Utilities', type: 'expense', line: '25' },
  { id: 'exp_wages', name: 'Wages', type: 'expense', line: '26' },
  { id: 'exp_other', name: 'Other expenses', type: 'expense', line: '27a' },
  { id: 'exp_cogs', name: 'Cost of goods sold', type: 'expense', line: '4' },
  { id: 'nonded', name: 'Owner draw / personal (not deductible)', type: 'expense', line: '' },
];

const accounts = seedAccounts();
const templates = makeSeedTemplates();
accounts[0].defaultTemplate = templates[0].id;
accounts[1].defaultTemplate = templates[2].id;

export const S = {
  accounts,
  templates,
  checks: seedChecks(accounts),
  payees: [
    { id: uid('p'), name: 'Granite Supply Co.', address: '400 Industrial Way\nEscondido, CA 92029', entity: 'corp', is1099: false, w9: true, tin: '', email: '' },
    { id: uid('p'), name: 'Mesa Lumber', address: '22 Mission Rd\nSan Marcos, CA 92069', entity: 'corp', is1099: false, w9: true, tin: '', email: '' },
    { id: uid('p'), name: 'Rancho Plumbing', address: '1410 E Vista Way\nVista, CA 92084', entity: 'individual', is1099: true, w9: true, tin: '***-**-4471', email: 'office@ranchoplumbing.example' },
    { id: uid('p'), name: 'Avery Electric', address: '77 Olive Ave\nVista, CA 92083', entity: 'llc', is1099: true, w9: false, tin: '', email: 'avery@example.com' },
    { id: uid('p'), name: 'SDG&E', address: '', entity: 'corp', is1099: false, w9: false, tin: '', email: '' },
    { id: uid('p'), name: 'County of San Diego', address: '', entity: 'gov', is1099: false, w9: false, tin: '', email: '' },
  ],
  categories: SCHEDULE_C.map((c) => ({ id: c.id, name: c.name, type: c.type, line: c.line })),
  transactions: [],
  transfers: [],
  ach: { payments: [], batches: [], fileSeq: {} },
  customers: [
    { id: uid('cus'), name: 'Harbor View HOA', email: 'board@harborviewhoa.org', address: '12 Harbor View Ln\nOceanside, CA 92054' },
    { id: uid('cus'), name: 'Lena Ortiz', email: 'lena.ortiz@example.com', address: '908 Palomar Ave\nVista, CA 92083' },
  ],
  invoices: [],
  mileage: [],
  scans: [],
  tax: { year: new Date().getFullYear(), entity: 'single-llc', filingStatus: 'single', incomeRate: 12, stateRate: 4, otherWages: 0, estPaid: [0, 0, 0, 0], businessName: '', ein: '', state: 'CA' },
  printers: [
    { id: uid('prn'), name: 'Default printer', model: '', type: 'unknown', offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, calibrated: false, notes: '' },
  ],
  activePrinterId: null,
  draft: null,
  dirty: false,
};
S.activePrinterId = S.printers[0].id;
seedBooks();

function seedBooks() {
  const catFor = { 'Granite Supply Co.': 'exp_supplies', 'SDG&E': 'exp_util', 'Mesa Lumber': 'exp_supplies', 'County of San Diego': 'exp_taxes', 'Rancho Plumbing': 'exp_contract', 'Avery Electric': 'exp_contract' };
  for (const c of S.checks) {
    if (c.status === 'void') continue;
    S.transactions.push({ id: uid('tx'), date: c.date, type: 'expense', amount: c.amount, party: c.payee, categoryId: c.accountId === S.accounts[1].id ? 'nonded' : catFor[c.payee] || 'exp_other', accountId: c.accountId, method: 'check', checkId: c.id, memo: c.memo });
    c.categoryId = S.transactions.at(-1).categoryId;
  }
  const now = new Date(); const y = now.getFullYear();
  const mk = (m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const extra = [
    [1, 12, 'income', 18400, 'Harbor View HOA', 'inc_sales', 'ach'], [2, 3, 'income', 9650, 'Lena Ortiz', 'inc_sales', 'check'], [3, 20, 'income', 22100, 'Harbor View HOA', 'inc_sales', 'ach'],
    [4, 18, 'income', 14200, 'Palomar Dental', 'inc_sales', 'ach'], [5, 9, 'income', 11800, 'Lena Ortiz', 'inc_sales', 'card'], [6, 28, 'income', 26500, 'Harbor View HOA', 'inc_sales', 'ach'],
    [7, 15, 'income', 17300, 'Shadowridge Golf Club', 'inc_sales', 'ach'], [8, 22, 'income', 19900, 'Palomar Dental', 'inc_sales', 'ach'], [9, 30, 'income', 24750, 'Harbor View HOA', 'inc_sales', 'ach'],
    [10, 14, 'income', 15600, 'Lena Ortiz', 'inc_sales', 'check'],
    [1, 5, 'expense', 2150, 'State Farm', 'exp_ins', 'ach'], [2, 14, 'expense', 1800, 'Rancho Plumbing', 'exp_contract', 'check'], [3, 2, 'expense', 640, 'Google Ads', 'exp_adv', 'card'],
    [4, 11, 'expense', 3200, 'Mesa Lumber', 'exp_supplies', 'card'], [5, 21, 'expense', 950, 'Avery Electric', 'exp_contract', 'check'], [6, 6, 'expense', 1200, 'Vista Self Storage', 'exp_rent', 'ach'],
    [7, 19, 'expense', 425, 'Home Depot', 'exp_supplies', 'card'], [8, 8, 'expense', 312.4, 'Shell', 'exp_car', 'card'], [9, 12, 'expense', 186.75, 'Board & Brew', 'exp_meals', 'card'],
    [10, 1, 'expense', 1500, 'Kessler CPA', 'exp_legal', 'ach'], [10, 25, 'expense', 89.99, 'Intuit', 'exp_office', 'card'], [8, 30, 'expense', 2400, 'Rancho Plumbing', 'exp_contract', 'ach'],
    [9, 4, 'expense', 274.12, 'Amazon', '', 'card'], [10, 9, 'expense', 58.4, 'Chevron', '', 'card'],
  ];
  for (const [m, d, type, amount, party, cat, method] of extra) {
    if (new Date(y, m - 1, d) > now) continue;
    S.transactions.push({ id: uid('tx'), date: mk(m, d), type, amount, party, categoryId: cat, accountId: method === 'card' && type === 'expense' ? S.accounts[3].id : S.accounts[0].id, method, checkId: null, memo: '' });
  }
  S.invoices = [
    { id: uid('inv'), number: 'INV-1031', customerId: S.customers[0].id, date: mk(Math.max(1, now.getMonth()), 3), due: mk(now.getMonth() + 1, 3), items: [{ desc: 'Clubhouse deck repair — labor', qty: 32, rate: 95 }, { desc: 'Materials', qty: 1, rate: 2860 }], taxRate: 0, status: 'sent', paidDate: '' },
    { id: uid('inv'), number: 'INV-1032', customerId: S.customers[1].id, date: mk(now.getMonth() + 1, Math.max(1, now.getDate() - 2)), due: mk(now.getMonth() + 1, 28), items: [{ desc: 'Kitchen cabinet install', qty: 1, rate: 4200 }], taxRate: 0, status: 'draft', paidDate: '' },
  ];
  S.mileage = [{ id: uid('mi'), date: mk(3, 10), miles: 412, purpose: 'Job sites — March' }, { id: uid('mi'), date: mk(8, 31), miles: 538, purpose: 'Job sites — August' }];
  S.tax.businessName = S.accounts[0].ownerName;
  for (const [m, d, amt, from, to, memo] of [[6, 1, 4000, 0, 3, 'Card payment'], [4, 15, 6000, 0, 2, 'Set aside for taxes'], [9, 15, 6000, 0, 2, 'Set aside for taxes']]) {
    if (new Date(y, m - 1, d) > now) continue;
    S.transfers.push({ id: uid('xfer'), date: mk(m, d), amount: amt, fromId: S.accounts[from].id, toId: S.accounts[to].id, memo });
  }
  // ACH demo: Operating is set up with sample (non-bank) values; two vendors and one customer have bank details.
  S.accounts[0].ach = { enabled: true, demo: true, companyName: 'COASTLINE BUILDE', companyId: '1871234567', immOrigin: '1871234567', immOriginName: 'COASTLINE BUILDERS LLC', immDest: '122000247', immDestName: 'PACIFIC HARBOR BANK', odfi: '12200024', balanced: false, sameDay: true, dailyLimit: 50000 };
  const rp = S.payees.find((p) => p.name === 'Rancho Plumbing'); if (rp) rp.bank = { routing: '322271627', account: '5512004471', acctType: 'checking', holder: 'business', changedAt: new Date(y - 1, 5, 1).toISOString() };
  const ae = S.payees.find((p) => p.name === 'Avery Electric'); if (ae) ae.bank = { routing: '121000358', account: '33018820', acctType: 'checking', holder: 'business', changedAt: new Date(now - 3 * 864e5).toISOString() };
  const lo = S.customers.find((c) => c.name === 'Lena Ortiz'); if (lo) lo.bank = { routing: '322271627', account: '889900112', acctType: 'checking', holder: 'individual', auth: { on: true, date: mk(2, 1), method: 'signed' } };
}

const listeners = new Set();
export const subscribe = (fn) => (listeners.add(fn), () => listeners.delete(fn));
export function emit(reason = '') { S.dirty = true; listeners.forEach((fn) => fn(reason)); persist(); }
export const catById = (id) => S.categories.find((c) => c.id === id);

export const getAccount = (id) => S.accounts.find((a) => a.id === id);
export const getTemplate = (id) => S.templates.find((t) => t.id === id);
export const activePrinter = () => S.printers.find((p) => p.id === S.activePrinterId) || S.printers[0];

export function newDraft(accountId) {
  const acct = getAccount(accountId) || S.accounts[0];
  return { accountId: acct?.id, templateId: acct?.defaultTemplate || S.templates[0]?.id, number: acct?.nextCheck || 1001, date: todayISO(),
    payee: '', payeeAddress: '', amount: '', memo: '', slot: 0, preprinted: false, stubNote: '', lineItems: [] };
}

// ---------- Persistence ----------
// In a browser preview the workspace lives in memory and is saved/loaded as a .checkforge file.
// In the native app build (Capacitor), the Preferences plugin is used automatically when present.
const native = () => window.Capacitor?.Plugins?.Preferences;
let persistTimer = null;
export const API = { base: '', remote: false };
let _apiFetch = null; export const setApiFetch = (f) => { _apiFetch = f; };
let remoteTimer = null;
function persist() {
  if (API.remote && _apiFetch) {
    clearTimeout(remoteTimer);
    remoteTimer = setTimeout(() => _apiFetch('/api/workspace', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(serialize()) }).then((r) => { if (r.ok) { S.dirty = false; S.savedAt = Date.now(); listeners.forEach((fn) => fn('saved')); } }).catch(() => {}), 700);
  }
  const P = native(); if (!P) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => P.set({ key: 'checkforge.workspace', value: JSON.stringify(serialize()) }), 400);
}
export async function restoreRemote() {
  if (!API.remote || !_apiFetch) return false;
  try { const r = await _apiFetch('/api/workspace'); if (!r.ok) return false; const w = await r.json(); if (w && w.app) { applyWorkspace(w); return true; } } catch (e) {}
  return false;
}
export async function restoreNative() {
  const P = native(); if (!P) return false;
  const r = await P.get({ key: 'checkforge.workspace' });
  if (r?.value) { applyWorkspace(JSON.parse(r.value)); return true; }
  return false;
}
export const serialize = () => ({ app: 'CheckForge', version: 1, savedAt: new Date().toISOString(),
  accounts: S.accounts, templates: S.templates, checks: S.checks, payees: S.payees, printers: S.printers, activePrinterId: S.activePrinterId,
  categories: S.categories, transactions: S.transactions, customers: S.customers, invoices: S.invoices, mileage: S.mileage, transfers: S.transfers, ach: S.ach, tax: S.tax, scans: S.scans });
export function applyWorkspace(w) {
  if (!w || w.app !== 'CheckForge') throw new Error('Not a CheckForge workspace file');
  for (const k of ['accounts', 'templates', 'checks', 'payees', 'printers', 'categories', 'transactions', 'customers', 'invoices', 'mileage', 'transfers']) if (Array.isArray(w[k])) S[k] = w[k];
  S.scans = Array.isArray(w.scans) ? w.scans : [];
  if (!Array.isArray(w.transfers)) S.transfers = [];
  S.ach = w.ach && Array.isArray(w.ach.payments) ? { batches: [], fileSeq: {}, ...w.ach } : { payments: [], batches: [], fileSeq: {} };
  for (const a of S.accounts) if (!a.kind) a.kind = 'checking';
  const ids = new Set(S.accounts.map((a) => a.id)); S.transfers = S.transfers.filter((x) => ids.has(x.fromId) && ids.has(x.toId));
  if (w.tax) S.tax = { ...S.tax, ...w.tax };
  S.activePrinterId = w.activePrinterId || S.printers[0]?.id;
  S.dirty = false;
  listeners.forEach((fn) => fn('import'));
}

// Start a brand-new business with empty books (keeps check designs, categories and printer setup).
export function startFresh(businessName = '') {
  const t = S.templates[0];
  S.accounts = [{ id: uid('acct'), type: 'business', label: 'Checking', ownerName: businessName, address1: '', address2: '', phone: '', bankName: '', bankAddress: '',
    routing: '', account: '', fractional: '', nextCheck: 1001, logo: '', signature: { mode: 'typed', image: '', text: '', font: 'Allura' },
    defaultTemplate: t?.id || null, color: '#1f6f5c', kind: 'checking', openingBalance: 0, openingDate: todayISO() }];
  for (const k of ['checks', 'payees', 'transactions', 'transfers', 'customers', 'invoices', 'mileage']) S[k] = [];
  S.scans = [];
  S.ach = { payments: [], batches: [], fileSeq: {} };
  S.tax = { ...S.tax, businessName, ein: '', estPaid: [0, 0, 0, 0] };
  S.draft = null;
}
