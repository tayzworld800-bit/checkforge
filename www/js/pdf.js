// PDF output at exact physical size with printer calibration applied.
import { FONTS, fontBase64 } from './fonts.js';
import { renderCheck, renderStub } from './render.js';
import { downloadBlob } from './util.js';

const P = 72; // points per inch

async function newDoc() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'portrait', compress: true });
  for (const f of FONTS) {
    for (const [w, file] of Object.entries(f.files)) {
      const b = await fontBase64(file);
      doc.addFileToVFS(file, b);
      const styles = w === 'bold' ? ['bold', 'bolditalic'] : ['normal', 'italic'];
      for (const st of styles) doc.addFont(file, f.family, st);
      if (!f.files.bold) { doc.addFont(file, f.family, 'bold'); doc.addFont(file, f.family, 'bolditalic'); }
    }
  }
  return doc;
}

function toEl(svg) {
  const el = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:-9999px;top:0;width:0;height:0;overflow:hidden';
  host.appendChild(el); document.body.appendChild(host);
  return { el, done: () => host.remove() };
}

// Map intended paper position → position to send to the printer, so ink lands where intended.
function cal(printer, xIn, yIn, wIn, hIn) {
  const p = printer || {}; const sx = p.scaleX || 1, sy = p.scaleY || 1;
  return { x: ((xIn - (p.offsetX || 0)) / sx) * P, y: ((yIn - (p.offsetY || 0)) / sy) * P, w: (wIn / sx) * P, h: (hIn / sy) * P };
}

async function place(doc, svg, xIn, yIn, wIn, hIn, printer) {
  const { el, done } = toEl(svg);
  const r = cal(printer, xIn, yIn, wIn, hIn);
  try { await doc.svg(el, { x: r.x, y: r.y, width: r.w, height: r.h }); } finally { done(); }
}

/** jobs: [{ tpl, ctx, check, slot }] ; one page per tpl unless 3-up formats */
export async function checksPDF(jobs, { printer, preprinted = false, stubs = true, name = 'checks.pdf', returnDoc = false } = {}) {
  const doc = await newDoc();
  let first = true;
  const pages = [];
  // group sequentially: 3-up formats fill slots, voucher formats = one per page
  let cur = null;
  for (const j of jobs) {
    const perPage = j.tpl.format === 'biz-voucher' || j.tpl.format === 'custom' ? 1 : 3;
    if (!cur || cur.items.length >= perPage || cur.tplId !== j.tpl.id) { cur = { tplId: j.tpl.id, perPage, items: [] }; pages.push(cur); }
    cur.items.push(j);
  }
  for (const pg of pages) {
    if (!first) doc.addPage('letter', 'portrait'); first = false;
    for (let i = 0; i < pg.items.length; i++) {
      const j = pg.items[i];
      const slots = j.tpl.slots || [{ x: 0, y: 0 }];
      const slotIdx = pg.perPage === 1 ? (j.slot || 0) : i;
      const slot = slots[slotIdx] || slots[0];
      const pre = preprinted || j.tpl.preprinted;
      const { svg } = renderCheck(j.tpl, j.ctx, { output: 'print', preprinted: pre });
      await place(doc, svg, slot.x, slot.y, j.tpl.w, j.tpl.h, printer);
      if (pg.perPage === 1 && stubs && j.tpl.stub?.enabled && j.tpl.format === 'biz-voucher') {
        const others = slots.filter((_, k) => k !== slotIdx);
        const labels = ['Payee copy', 'Office copy'];
        for (let k = 0; k < others.length && k < 2; k++) {
          const s = others[k]; const nextY = slots.map((x) => x.y).filter((y) => y > s.y).sort((a, b) => a - b)[0] ?? 11;
          const h = Math.min(nextY, 11) - s.y;
          await place(doc, renderStub(j.tpl, j.ctx, j.check, 8.5, h, labels[k]), 0, s.y, 8.5, h, printer);
        }
      }
    }
  }
  if (returnDoc) return doc;
  downloadBlob(doc.output('blob'), name);
}

export async function checksPDFBlobUrl(jobs, opts) {
  const doc = await checksPDF(jobs, { ...opts, returnDoc: true });
  return URL.createObjectURL(doc.output('blob'));
}

// ---------- Calibration sheet ----------
export function calibrationSVG(tpl, slotIdx = 0) {
  const W = 850, H = 1100; const o = [];
  const tick = (x1, y1, x2, y2, w = 0.4) => o.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#000" stroke-width="${w}"/>`);
  const txt = (x, y, s, t, a = 'start', b = false) => o.push(`<text x="${x}" y="${y}" font-family="LibreFranklin" font-size="${s}" text-anchor="${a}" ${b ? 'font-weight="bold"' : ''} fill="#000">${t}</text>`);
  // rulers along top and left (1/16")
  for (let i = 0; i <= 136; i++) { const x = i * 6.25; const l = i % 16 === 0 ? 22 : i % 8 === 0 ? 15 : i % 4 === 0 ? 10 : 6; tick(x, 0, x, l); if (i % 16 === 0 && i) txt(x + 2, 30, 8, i / 16); }
  for (let i = 0; i <= 176; i++) { const y = i * 6.25; const l = i % 16 === 0 ? 22 : i % 8 === 0 ? 15 : i % 4 === 0 ? 10 : 6; tick(0, y, l, y); if (i % 16 === 0 && i) txt(25, y + 3, 8, i / 16); }
  const cross = (cx, cy, label) => { tick(cx - 30, cy, cx + 30, cy, 0.5); tick(cx, cy - 30, cx, cy + 30, 0.5); o.push(`<circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="#000" stroke-width="0.5"/>`); txt(cx + 14, cy - 14, 11, label, 'start', true); };
  cross(100, 100, 'A'); cross(750, 1000, 'B');
  txt(425, 180, 18, 'CheckForge printer calibration', 'middle', true);
  const lines = ['Print this page at 100% / Actual size (no “Fit to page”), on plain letter paper.',
    'Measure with a ruler, from the LEFT paper edge and the TOP paper edge, to the center of each crosshair.',
    'Crosshair A should measure 1.000" from left and 1.000" from top.',
    'Crosshair B should measure 7.500" from left and 10.000" from top.',
    'Enter your four measurements in CheckForge → Printer setup. Fractions like 1 1/16 are fine.',
    'The rulers on the top and left edges also show how much your printer trims or shifts the page.'];
  lines.forEach((l, i) => txt(425, 215 + i * 18, 10.5, l, 'middle'));
  if (tpl) {
    const s = (tpl.slots || [])[slotIdx] || { x: 0, y: 0 };
    o.push(`<rect x="${s.x * 100}" y="${s.y * 100}" width="${tpl.w * 100}" height="${tpl.h * 100}" fill="none" stroke="#000" stroke-width="0.6" stroke-dasharray="6 4"/>`);
    txt(s.x * 100 + 10, s.y * 100 + tpl.h * 100 - 10, 8, `Check position outline (${tpl.name}, ${(s.label || 'slot').toLowerCase()})`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="8.5in" height="11in">${o.join('')}</svg>`;
}
export async function calibrationPDF(tpl, slotIdx = 0) {
  const doc = await newDoc();
  const { el, done } = toEl(calibrationSVG(tpl, slotIdx));
  try { await doc.svg(el, { x: 0, y: 0, width: 612, height: 792 }); } finally { done(); }
  downloadBlob(doc.output('blob'), 'checkforge-calibration.pdf');
}

// Generic full-page SVG → PDF (invoices, tax worksheets)
export async function pagesPDF(svgPages, name) {
  const doc = await newDoc();
  for (let i = 0; i < svgPages.length; i++) {
    if (i) doc.addPage('letter', 'portrait');
    const { el, done } = toEl(svgPages[i]);
    try { await doc.svg(el, { x: 0, y: 0, width: 612, height: 792 }); } finally { done(); }
  }
  downloadBlob(doc.output('blob'), name);
}
