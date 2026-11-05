// Renders a check template + data into an SVG string. 1 SVG unit = 0.01 inch.
import { esc, money, amountToWords, fmtDate } from './util.js';
import { measure } from './fonts.js';

export const U = 100;
const PT = U / 72; // units per point
// E-13B: 8 characters per inch, GnuMICR advance = 751/1000 em
export const MICR_PITCH = 0.125;
export const MICR_SIZE_IN = MICR_PITCH / 0.751; // em size in inches (~11.98pt)

export function buildContext(account, check = {}, opts = {}) {
  const a = account || {};
  const num = check.number ?? a.nextCheck ?? '';
  const amt = check.amount === '' || check.amount == null ? null : Number(check.amount);
  return {
    'owner.name': a.ownerName || '', 'owner.address1': a.address1 || '', 'owner.address2': a.address2 || '', 'owner.phone': a.phone || '',
    'bank.name': a.bankName || '', 'bank.address': a.bankAddress || '', 'bank.fractional': a.fractional || '', 'bank.routing': a.routing || '',
    'account.last4': (a.account || '').slice(-4), 'account.label': a.label || '',
    'check.number': String(num), 'check.date': fmtDate(check.date, opts.dateStyle),
    'check.payee': check.payee || '', 'check.payeeAddress': check.payeeAddress || '', 'check.memo': check.memo || '',
    'check.amount': amt == null ? '' : '**' + money(amt), 'check.amountWords': amt == null ? '' : amountToWords(amt, opts.wordsStyle),
    'check.amountPlain': amt == null ? '' : money(amt),
    _account: a, _check: check,
  };
}
export const TOKENS = ['owner.name', 'owner.address1', 'owner.address2', 'owner.phone', 'bank.name', 'bank.address', 'bank.fractional', 'bank.routing', 'account.last4', 'account.label',
  'check.number', 'check.date', 'check.payee', 'check.payeeAddress', 'check.memo', 'check.amount', 'check.amountWords', 'check.amountPlain'];

export const resolve = (text, ctx) => String(text || '').replace(/\{([\w.]+)\}/g, (m, k) => (k in ctx ? ctx[k] : m));

// ---------- MICR ----------
export function micrString(el, account, checkNumber) {
  const routing = String(account?.routing || '').replace(/\D/g, '');
  const acct = String(account?.account || '').replace(/[^\dD]/g, '');
  const num = String(checkNumber ?? '').replace(/\D/g, '').padStart(el.checkDigits || 0, '0');
  const pos = {}; // position -> char ; position 1 is rightmost
  const place = (str, rightPos) => { for (let i = 0; i < str.length; i++) pos[rightPos + (str.length - 1 - i)] = str[i]; };
  if (el.layout === 'custom' && el.custom) {
    place(el.custom.toUpperCase().replace(/[^0-9ABCD ]/g, ''), 14);
  } else {
    place('A' + routing.padEnd(9, ' ').slice(0, 9) + 'A', 33);           // transit field: positions 33–43
    if (el.layout === 'personal') {
      place(acct + 'C' + (num ? ' ' + num : ''), 14);                    // on-us: account⑈ check#
    } else {
      place(acct + 'C', 14);                                            // on-us field ends at 14
      if (num) place('C' + num + 'C', 45);                             // auxiliary on-us (business)
    }
  }
  return pos;
}
export function micrPreviewText(pos) {
  const keys = Object.keys(pos).map(Number); if (!keys.length) return '';
  const max = Math.max(...keys); let s = '';
  for (let p = max; p >= 1; p--) s += pos[p] || ' ';
  return s.replace(/\s+$/, '');
}

function renderMicr(el, tpl, ctx, out, design) {
  const pos = micrString(el, ctx._account, ctx['check.number']);
  const right = tpl.w - 5 / 16 + (el.nudgeX || 0);
  const baseline = tpl.h - 0.1875 + (el.nudgeY || 0);
  const size = MICR_SIZE_IN * U;
  let minX = Infinity, maxX = -Infinity;
  for (const [p, ch] of Object.entries(pos)) {
    if (ch === ' ') continue;
    const left = right - Number(p) * MICR_PITCH;
    minX = Math.min(minX, left); maxX = Math.max(maxX, left + MICR_PITCH);
    out.push(`<text x="${(left * U).toFixed(2)}" y="${(baseline * U).toFixed(2)}" font-family="GnuMICR" font-size="${size.toFixed(3)}" fill="${el.color || '#000'}">${esc(ch)}</text>`);
  }
  if (minX === Infinity) { minX = right - 3; maxX = right; }
  return { x: minX, y: baseline - 0.117, w: maxX - minX, h: 0.117 };
}

// ---------- Background ----------
function bgPattern(tpl, out) {
  const b = tpl.background || {}; const W = tpl.w * U, H = tpl.h * U;
  const c = b.patternColor || '#1f6f5c', op = b.patternOpacity ?? 0.15;
  const p = b.pattern;
  if (p === 'guilloche') {
    const n = 30, steps = 260; let d = '';
    for (let i = 0; i < n; i++) {
      const ph = (i / n) * Math.PI * 2;
      for (let s = 0; s <= steps; s++) {
        const x = (s / steps) * W;
        const y = H / 2 + H * 0.36 * Math.sin((x / W) * Math.PI * 6 + ph) * Math.cos((x / W) * Math.PI * 1.6 + ph / 2) + H * 0.06 * Math.sin((x / W) * Math.PI * 22 + ph * 3);
        d += (s ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }
    }
    out.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="0.35" opacity="${op}"/>`);
    let d2 = '';
    for (let i = 0; i < 16; i++) {
      const ph = (i / 16) * Math.PI * 2;
      for (let s = 0; s <= steps; s++) {
        const x = (s / steps) * W;
        const y = H * 0.12 + H * 0.06 * Math.sin((x / W) * Math.PI * 40 + ph);
        d2 += (s ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }
    }
    out.push(`<path d="${d2}" fill="none" stroke="${c}" stroke-width="0.3" opacity="${op * 0.9}"/>`);
  } else if (p === 'waves') {
    let d = '';
    for (let y0 = 4; y0 < H; y0 += 7) {
      for (let x = 0; x <= W; x += 6) {
        const y = y0 + 2.6 * Math.sin(x / 14 + y0 / 9);
        d += (x ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }
    }
    out.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="0.4" opacity="${op}"/>`);
  } else if (p === 'crosshatch') {
    let d = ''; const s = 8;
    for (let k = -H; k < W + H; k += s) { d += `M${k} 0L${k + H} ${H}M${k} ${H}L${k + H} 0`; }
    out.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="0.3" opacity="${op}"/>`);
  } else if (p === 'dots') {
    let d = ''; const s = 9, r = 0.7;
    for (let y = s / 2; y < H; y += s) for (let x = ((y / s) % 2 ? s : s / 2); x < W; x += s) d += `M${(x - r).toFixed(1)} ${y.toFixed(1)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
    out.push(`<path d="${d}" fill="${c}" opacity="${op}"/>`);
  } else if (p === 'ledger') {
    let d = '';
    for (let y = 25; y < H; y += 25) d += `M0 ${y}L${W} ${y}`;
    out.push(`<path d="${d}" stroke="${c}" stroke-width="0.4" opacity="${op}"/>`);
  } else if (p === 'microprint') {
    const txt = (b.microprintText || 'ORIGINALDOCUMENT').toUpperCase().replace(/\s/g, '');
    const fs = 1.6 * PT; const rep = Math.ceil(W / (txt.length * fs * 0.62)) + 1;
    const line = (txt + ' ').repeat(rep);
    for (let y = 4; y < H; y += 4.5) out.push(`<text x="0" y="${y.toFixed(1)}" font-family="LibreFranklin" font-size="${fs.toFixed(2)}" fill="${c}" opacity="${op}">${esc(line)}</text>`);
  } else if (p === 'gradient') {
    out.push(`<defs><linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${b.color}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs>`);
    out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="url(#bgGrad)" opacity="${op * 2}"/>`);
  }
}

function border(tpl, out) {
  const b = tpl.border || {}; if (!b.style || b.style === 'none') return;
  const W = tpl.w * U, H = tpl.h * U, i = (b.inset ?? 0.1) * U, r = (b.radius ?? 0) * U, sw = (b.width ?? 1) * PT;
  const c = b.color || '#1b2430';
  const rect = (ins, w, extra = '') => `<rect x="${ins}" y="${ins}" width="${W - 2 * ins}" height="${H - 2 * ins}" rx="${r}" fill="none" stroke="${c}" stroke-width="${w}" ${extra}/>`;
  if (b.style === 'solid') out.push(rect(i, sw));
  else if (b.style === 'double') { out.push(rect(i, sw)); out.push(rect(i + sw * 2.4, sw * 0.5)); }
  else if (b.style === 'dashed') out.push(rect(i, sw, `stroke-dasharray="${sw * 4} ${sw * 2.5}"`));
  else if (b.style === 'wavy') {
    let d = ''; const a = 2.2, per = 10;
    const edge = (x0, y0, x1, y1) => { const len = Math.hypot(x1 - x0, y1 - y0), n = Math.round(len / 2); const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      for (let k = 0; k <= n; k++) { const t = k / n, s = Math.sin((t * len / per) * Math.PI * 2) * a; d += (d && k === 0 ? 'L' : (k ? 'L' : 'M')) + (x0 + (x1 - x0) * t + nx * s).toFixed(1) + ' ' + (y0 + (y1 - y0) * t + ny * s).toFixed(1); } };
    edge(i, i, W - i, i); edge(W - i, i, W - i, H - i); edge(W - i, H - i, i, H - i); edge(i, H - i, i, i);
    out.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="${sw * 0.6}"/>`); out.push(rect(i + 5, sw * 0.4));
  } else if (b.style === 'microprint') {
    const fs = 1.8 * PT, txt = ('SECURITY PAPER ').repeat(80);
    out.push(`<text x="${i}" y="${i + fs * 0.8}" font-family="LibreFranklin" font-size="${fs}" fill="${c}">${txt}</text>`);
    out.push(`<text x="${i}" y="${H - i - 1}" font-family="LibreFranklin" font-size="${fs}" fill="${c}">${txt}</text>`);
    out.push(rect(i + fs * 1.2, sw * 0.5));
  }
}

// ---------- Elements ----------
function fitText(lines, el) {
  let pt = el.size;
  if (el.fit && el.w > 0) {
    const wU = el.w * U;
    while (pt > 4 && Math.max(...lines.map((l) => measure(l, el.font, pt, el.bold, el.italic, el.letterSpacing))) > wU) pt -= 0.25;
  }
  return pt;
}
function padFill(line, el, pt) {
  if (!line || el.fill === 'none' || !el.fill) return line;
  const ch = el.fill === 'stars' ? '*' : el.fill === 'dash' ? '-' : '~';
  const wU = el.w * U; let s = line + ' ';
  const cw = measure(ch, el.font, pt, el.bold) || 1;
  const have = measure(s, el.font, pt, el.bold, el.italic, el.letterSpacing);
  const n = Math.max(0, Math.floor((wU - have) / cw) - 1);
  return s + ch.repeat(n);
}

function renderText(el, ctx, out) {
  let txt = resolve(el.text, ctx); if (el.upper) txt = txt.toUpperCase();
  const lines = txt.split('\n').filter((l, i, arr) => l.trim() !== '' || arr.length === 1);
  const pt = fitText(lines, el);
  const filled = lines.map((l) => padFill(l, el, pt));
  const sU = pt * PT, lh = sU * (el.lineHeight || 1.2);
  const anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
  const ax = (el.x + (el.align === 'center' ? el.w / 2 : el.align === 'right' ? el.w : 0)) * U;
  const y0 = el.y * U + sU * 0.8;
  const ls = el.letterSpacing ? ` letter-spacing="${(el.letterSpacing * PT).toFixed(2)}"` : '';
  const tr = el.rotate ? ` transform="rotate(${el.rotate} ${(el.x + el.w / 2) * U} ${el.y * U})"` : '';
  const spans = filled.map((l, i) => `<tspan x="${ax.toFixed(2)}" y="${(y0 + i * lh).toFixed(2)}">${esc(l)}</tspan>`).join('');
  if (spans) out.push(`<text font-family="${el.font}" font-size="${sU.toFixed(2)}" font-weight="${el.bold ? 'bold' : 'normal'}" font-style="${el.italic ? 'italic' : 'normal'}" fill="${el.color}" text-anchor="${anchor}" opacity="${el.opacity ?? 1}"${ls}${tr}>${spans}</text>`);
  return { x: el.x, y: el.y, w: el.w, h: Math.max(0.12, (lines.length * lh) / U) };
}

function renderLine(el, ctx, out) {
  const x1 = el.x * U, y = el.y * U, x2 = (el.x + el.w) * U;
  if (el.microText) {
    const fs = 1.5 * PT; const cw = measure('A', 'LibreFranklin', 1.5) || 1.1;
    const n = Math.ceil((x2 - x1) / (cw * el.microText.length)) + 1;
    const str = el.microText.repeat(n);
    // clip to the line length
    const id = 'mc' + el.id;
    out.push(`<defs><clipPath id="${id}"><rect x="${x1}" y="${y - fs}" width="${x2 - x1}" height="${fs * 1.4}"/></clipPath></defs>`);
    out.push(`<g clip-path="url(#${id})"><text x="${x1}" y="${(y + fs * 0.1).toFixed(2)}" font-family="LibreFranklin" font-size="${fs.toFixed(2)}" fill="${el.microColor || el.stroke}" opacity="${el.opacity ?? 1}">${esc(str)}</text></g>`);
  } else {
    const dash = el.dash === 'dashed' ? ` stroke-dasharray="${el.strokeWidth * PT * 4} ${el.strokeWidth * PT * 3}"` : el.dash === 'dotted' ? ` stroke-dasharray="${el.strokeWidth * PT} ${el.strokeWidth * PT * 2}" stroke-linecap="round"` : '';
    out.push(`<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${el.stroke}" stroke-width="${(el.strokeWidth * PT).toFixed(2)}" opacity="${el.opacity ?? 1}"${dash}/>`);
  }
  return { x: el.x, y: el.y - 0.04, w: el.w, h: 0.08 };
}

function renderRect(el, out) {
  const dash = el.dash === 'dashed' ? ` stroke-dasharray="${el.strokeWidth * PT * 4} ${el.strokeWidth * PT * 3}"` : '';
  const stroke = el.strokeWidth > 0 ? `stroke="${el.stroke}" stroke-width="${(el.strokeWidth * PT).toFixed(2)}"` : 'stroke="none"';
  out.push(`<rect x="${el.x * U}" y="${el.y * U}" width="${el.w * U}" height="${el.h * U}" rx="${(el.radius || 0) * U}" fill="${el.fillColor === 'transparent' ? 'none' : el.fillColor}" fill-opacity="${el.fillOpacity ?? 1}" ${stroke}${dash} opacity="${el.opacity ?? 1}"/>`);
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

function renderImage(el, ctx, out, design) {
  const a = ctx._account || {};
  let src = el.src;
  const box = { x: el.x, y: el.y, w: el.w, h: el.h };
  if (src === 'account.signature') {
    const sig = a.signature || {};
    if (sig.mode === 'image' && sig.image) src = sig.image;
    else if (sig.mode === 'typed' && sig.text) {
      const pseudo = { ...el, kind: 'text', text: sig.text, font: sig.font || 'Allura', size: 40, bold: false, italic: false, fit: true, fill: 'none', align: 'center', color: sig.color || '#14233f', lineHeight: 1, letterSpacing: 0 };
      // fit to height too
      pseudo.size = Math.min(40, (el.h * 72) * 0.95);
      const r = { ...pseudo, y: el.y + el.h * 0.12 };
      renderText(r, {}, out);
      return box;
    } else src = '';
  }
  if (src === 'account.logo') src = a.logo || '';
  if (!src) {
    if (design) out.push(`<rect x="${el.x * U}" y="${el.y * U}" width="${el.w * U}" height="${el.h * U}" fill="none" stroke="#9aa3ad" stroke-dasharray="3 3" stroke-width="0.6" data-guide="1"/><text x="${(el.x + el.w / 2) * U}" y="${(el.y + el.h / 2) * U + 3}" font-family="LibreFranklin" font-size="8" fill="#9aa3ad" text-anchor="middle" data-guide="1">${esc(el.name)}</text>`);
    return box;
  }
  const par = el.fitMode === 'stretch' ? 'none' : el.fitMode === 'cover' ? 'xMidYMid slice' : (el.alignH === 'left' ? 'xMinYMid meet' : el.alignH === 'right' ? 'xMaxYMid meet' : 'xMidYMid meet');
  out.push(`<image x="${el.x * U}" y="${el.y * U}" width="${el.w * U}" height="${el.h * U}" preserveAspectRatio="${par}" href="${src}" opacity="${el.opacity ?? 1}"/>`);
  return box;
}

/**
 * opts: { design: bool, output: 'screen'|'print', preprinted: bool }
 * returns { svg, boxes: {id: {x,y,w,h}} }
 */
export function renderCheck(tpl, ctx, opts = {}) {
  const out = []; const boxes = {};
  const W = tpl.w * U, H = tpl.h * U;
  const pre = opts.preprinted ?? tpl.preprinted;
  const print = opts.output === 'print';
  const b = tpl.background || {};
  out.push(`<defs><clipPath id="chkClip"><rect x="0" y="0" width="${W}" height="${H}"/></clipPath></defs><g clip-path="url(#chkClip)">`);
  if (!pre) {
    out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${b.color || '#fff'}"/>`);
  } else if (!print) out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`);
  const showImage = b.image && (!pre || !print) && !(print && b.imageGuideOnly);
  if (showImage) {
    const par = b.imageFit === 'contain' ? 'xMidYMid meet' : b.imageFit === 'cover' ? 'xMidYMid slice' : 'none';
    out.push(`<image x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="${par}" href="${b.image}" opacity="${(pre || b.imageGuideOnly) && !print ? Math.min(0.55, b.imageOpacity ?? 1) : (b.imageOpacity ?? 1)}"/>`);
  }
  if (!pre) {
    bgPattern(tpl, out);
    const wm = tpl.watermark || {};
    if (wm.text) out.push(`<text x="${W / 2}" y="${H / 2 + wm.size * PT * 0.35}" font-family="${wm.font || 'Cinzel'}" font-size="${wm.size * PT}" font-weight="bold" fill="${wm.color}" opacity="${wm.opacity}" text-anchor="middle" transform="rotate(${wm.rotate || 0} ${W / 2} ${H / 2})">${esc(wm.text)}</text>`);
    if (wm.image) out.push(`<image x="${W * 0.3}" y="${H * 0.15}" width="${W * 0.4}" height="${H * 0.7}" href="${wm.image}" opacity="${wm.opacity}" preserveAspectRatio="xMidYMid meet"/>`);
    border(tpl, out);
  }
  if (opts.design && !print) {
    // MICR clear band (bottom 5/8")
    out.push(`<rect x="0" y="${H - 62.5}" width="${W}" height="62.5" fill="#d64545" opacity="0.05" data-guide="1"/><line x1="0" y1="${H - 62.5}" x2="${W}" y2="${H - 62.5}" stroke="#d64545" stroke-width="0.4" stroke-dasharray="2 2" opacity="0.5" data-guide="1"/>`);
  }
  for (const el of tpl.elements) {
    if (!el.visible) continue;
    if (print && el.printable === false) continue;
    if (pre && !el.dataField) { if (print) continue; }
    if (pre && print && el.kind === 'micr') continue;
    const dim = pre && !el.dataField && !print;
    const group = [];
    let bx;
    if (el.kind === 'text') bx = renderText(el, ctx, group);
    else if (el.kind === 'line') bx = renderLine(el, ctx, group);
    else if (el.kind === 'rect') bx = renderRect(el, group);
    else if (el.kind === 'image') bx = renderImage(el, ctx, group, opts.design);
    else if (el.kind === 'micr') bx = renderMicr(el, tpl, ctx, group, opts.design);
    boxes[el.id] = bx;
    out.push(dim ? `<g opacity="0.25">${group.join('')}</g>` : group.join(''));
  }
  out.push('</g>');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${tpl.w}in" height="${tpl.h}in">${out.join('')}</svg>`;
  return { svg, boxes };
}

export function renderStub(tpl, ctx, check, w, h, label = 'Payee copy') {
  const out = []; const W = w * U, H = h * U;
  const t = (x, y, s, txt, o = '') => out.push(`<text x="${x}" y="${y}" font-family="${o.includes('mono') ? 'CourierPrime' : 'LibreFranklin'}" font-size="${s * PT}" ${o.includes('bold') ? 'font-weight="bold"' : ''} ${o.includes('end') ? 'text-anchor="end"' : ''} fill="#1b2430">${esc(txt)}</text>`);
  t(35, 40, 10, resolve(tpl.stub?.title || '{owner.name}', ctx), 'bold');
  t(W - 35, 40, 10, 'Check #' + ctx['check.number'], 'bold end');
  t(35, 58, 7.5, label.toUpperCase());
  out.push(`<line x1="35" y1="68" x2="${W - 35}" y2="68" stroke="#1b2430" stroke-width="0.6"/>`);
  const rows = [['Date', ctx['check.date']], ['Pay to', ctx['check.payee']], ['Amount', '$' + ctx['check.amountPlain']], ['Memo', ctx['check.memo']], ['Account', (ctx['account.label'] || '') + ' ····' + ctx['account.last4']]];
  rows.forEach(([k, v], i) => { t(35, 92 + i * 20, 7.5, k.toUpperCase()); t(120, 92 + i * 20, 10, v || '—', 'mono'); });
  const items = (check?.lineItems || []).filter((li) => li.desc || li.amount);
  if (items.length) {
    const x0 = W * 0.52; t(x0, 92, 7.5, 'DESCRIPTION'); t(W - 35, 92, 7.5, 'AMOUNT', 'end');
    items.slice(0, 8).forEach((li, i) => { t(x0, 112 + i * 18, 9, li.desc || '', 'mono'); t(W - 35, 112 + i * 18, 9, money(li.amount), 'mono end'); });
  }
  if (check?.stubNote) t(35, H - 40, 9, check.stubNote, 'mono');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${w}in" height="${h}in"><rect width="${W}" height="${H}" fill="#fff"/>${out.join('')}</svg>`;
}
