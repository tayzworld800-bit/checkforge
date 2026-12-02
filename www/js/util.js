// Small shared helpers
export const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
export const clone = (o) => JSON.parse(JSON.stringify(o));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function money(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Parse measurements like "1 1/16", "1.0625", "17/16", '1-1/8"'
export function parseInches(str) {
  if (str == null) return NaN;
  const s = String(str).replace(/["in]/g, '').trim().replace('-', ' ');
  if (!s) return NaN;
  const parts = s.split(/\s+/);
  let total = 0;
  for (const p of parts) {
    if (p.includes('/')) {
      const [a, b] = p.split('/').map(Number);
      if (!b) return NaN;
      total += a / b;
    } else total += Number(p);
  }
  return total;
}

export function fmtInches(v, digits = 3) {
  return (Math.round(v * 1000) / 1000).toFixed(digits);
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function chunk(n) {
  let out = '';
  if (n >= 100) { out += ONES[Math.floor(n / 100)] + ' Hundred'; n %= 100; if (n) out += ' '; }
  if (n >= 20) { out += TENS[Math.floor(n / 10)]; if (n % 10) out += '-' + ONES[n % 10]; }
  else if (n > 0) out += ONES[n];
  return out;
}
export function amountToWords(amount, style = 'fraction') {
  const v = Math.round((Number(amount) || 0) * 100);
  const dollars = Math.floor(v / 100), cents = v % 100;
  const scales = ['', ' Thousand', ' Million', ' Billion'];
  let words = '', n = dollars, i = 0;
  if (n === 0) words = 'Zero';
  while (n > 0) {
    const c = n % 1000;
    if (c) words = chunk(c) + scales[i] + (words ? ' ' + words : '');
    n = Math.floor(n / 1000); i++;
  }
  const c = String(cents).padStart(2, '0');
  if (style === 'cents') return `${words} Dollars and ${cents ? chunk(cents) : 'No'} Cents`;
  return `${words} and ${c}/100`;
}

// ABA routing checksum
export function validRouting(r) {
  const d = String(r || '').replace(/\D/g, '');
  if (d.length !== 9) return false;
  const n = d.split('').map(Number);
  const sum = 3 * (n[0] + n[3] + n[6]) + 7 * (n[1] + n[4] + n[7]) + (n[2] + n[5] + n[8]);
  return sum % 10 === 0 && sum > 0;
}

export function fmtDate(iso, style = 'us') {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (style === 'long') return dt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  if (style === 'iso') return iso;
  return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`;
}
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function readFileAsDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}
export function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
/** Where native PDF output goes: null = Android/iOS print dialog, 'printimp' = the PRINT IMP app. */
export const printRoute = { via: null };
export function downloadBlob(blob, name) {
  // Native app: send PDFs straight to the AirPrint bridge at 100% scale.
  const CP = window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.CheckPrinter;
  if (CP && /pdf/.test(blob.type || name) && printRoute.via === 'printimp' && CP.sendToPrintImp) {
    // Hand the unshifted PDF to the PRINT IMP app, which applies its own per-tray alignment.
    const r = new FileReader(); r.onload = () => CP.sendToPrintImp({ data: String(r.result).split(',')[1], jobName: name }).catch(() => {}); r.readAsDataURL(blob); return;
  }
  if (CP && /pdf/.test(blob.type || name)) {
    const r = new FileReader(); r.onload = () => CP.printPDF({ data: String(r.result).split(',')[1], jobName: name }).catch(() => {}); r.readAsDataURL(blob); return;
  }
  // Native app, other files (e.g. ACH bank files, CSV): save to cache and open the share sheet (Files, AirDrop, email to your bank portal).
  const P = window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins;
  if (P?.Filesystem && P?.Share) {
    const r = new FileReader();
    r.onload = async () => { try { const f = await P.Filesystem.writeFile({ path: name, data: String(r.result).split(',')[1], directory: 'CACHE' }); await P.Share.share({ title: name, url: f.uri }); } catch (e) {} };
    r.readAsDataURL(blob); return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
