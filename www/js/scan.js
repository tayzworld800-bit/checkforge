import { S, emit, makeBusinessTemplate, makePersonalTemplate, FORMATS } from './state.js';
import { esc, clone, readFileAsDataURL, loadImage } from './util.js';
import { icons, ic, toast, opt } from './ui.js';
import { autoCropBox, containRect, palette, matchTemplateToPalette } from './imagetools.js';
import { header } from './app.js';
import { allow } from './plan.js';
import { openCheckCamera, cameraErrorToast } from './camera.js';
import { uid } from './util.js';

let tessPromise = null;
const FIELD_KEYS = ['payer', 'number', 'date', 'payee', 'amount', 'words', 'bank', 'fractional', 'memo', 'signature', 'micr'];
const countFound = (f) => FIELD_KEYS.filter((k) => f && f[k]).length;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tessPromise) tessPromise = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'; s.onload = () => res(window.Tesseract); s.onerror = () => rej(new Error('Could not load OCR engine')); document.head.appendChild(s); });
  return tessPromise;
}

// Paper colour: a high-median sample along a row (ignores ink, borders and white boxes).
function paperColor(g, w, y) {
  const px = [];
  for (let i = 1; i < 60; i++) { const d = g.getImageData(Math.round((w * i) / 60), Math.max(0, Math.round(y)), 1, 1).data; px.push([d[0], d[1], d[2], d[0] + d[1] + d[2]]); }
  px.sort((a, b) => a[3] - b[3]); const m = px[Math.floor(px.length * 0.6)]; // paper dominates the row; skip ink & white boxes
  return `rgb(${m[0]},${m[1]},${m[2]})`;
}
function edgeColor(img) {
  try { const c = document.createElement('canvas'); c.width = 8; c.height = 8; const g = c.getContext('2d'); g.drawImage(img, 0, 0, 8, 8); const d = g.getImageData(0, 0, 1, 1).data; return `rgb(${d[0]},${d[1]},${d[2]})`; } catch (e) { return '#fff'; }
}

// Find printed rule lines and the amount box on a cropped check (inches). Works without OCR.
export function findRules(canvas, fw, fh) {
  const W = Math.min(1275, canvas.width), k = W / canvas.width, H = Math.round(canvas.height * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data;
  const L = new Uint8Array(W * H); const hist = new Array(256).fill(0);
  for (let i = 0; i < W * H; i++) { const v = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000 | 0; L[i] = v; hist[v]++; }
  // Otsu threshold, capped so faint background patterns don't count as ink
  let sum = 0, sumB = 0, wB = 0, best = 0, t = 110; for (let i = 0; i < 256; i++) sum += i * hist[i];
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = W * H - wB; if (!wF) break; sumB += i * hist[i]; const mB = sumB / wB, mF = (sum - sumB) / wF, b = wB * wF * (mB - mF) ** 2; if (b > best) { best = b; t = i; } }
  t = Math.min(t, 150);
  const ppi = W / fw, minLen = 0.45 * ppi, gap = 2;
  const runs = [];
  for (let y = 0; y < H; y++) {
    let x0 = -1, last = -10;
    for (let x = 0; x <= W; x++) {
      const dark = x < W && L[y * W + x] < t;
      if (dark) { if (x0 < 0 || x - last > gap + 1) { if (x0 >= 0 && last - x0 >= minLen) runs.push({ x0, x1: last, y }); x0 = x; } last = x; }
      else if (x0 >= 0 && x - last > gap) { if (last - x0 >= minLen) runs.push({ x0, x1: last, y }); x0 = -1; }
    }
  }
  // merge runs on neighbouring rows into segments
  const segs = [];
  for (const r of runs) {
    const s = segs.find((q) => r.y - q.y1 <= 2 && r.y >= q.y1 && Math.min(r.x1, q.x1) - Math.max(r.x0, q.x0) > 0.8 * Math.min(r.x1 - r.x0, q.x1 - q.x0));
    if (s) { s.y1 = r.y; s.x0 = Math.min(s.x0, r.x0); s.x1 = Math.max(s.x1, r.x1); s.n++; } else segs.push({ x0: r.x0, x1: r.x1, y0: r.y, y1: r.y, n: 1 });
  }
  const edge = 0.1 * ppi;
  const lines = segs.filter((s) => s.y1 - s.y0 <= 6 && s.x1 - s.x0 < W * 0.92 && s.y0 > edge && s.y1 < H - edge && s.x0 > edge * 0.5 && s.x1 < W - edge * 0.5)
    .map((s) => ({ x0: s.x0 / ppi, x1: s.x1 / ppi, y: (s.y0 + s.y1) / 2 / ppi, len: (s.x1 - s.x0) / ppi }));
  // amount box: two matching horizontal edges on the right side
  let box = null;
  for (const a of lines) for (const b of lines) {
    const hgt = b.y - a.y;
    if (hgt < 0.18 || hgt > 0.6 || a.len < 0.7 || a.len > 2.3 || a.x0 < fw * 0.55 || a.y > fh * 0.65) continue;
    if (Math.abs(a.x0 - b.x0) > 0.07 || Math.abs(a.x1 - b.x1) > 0.07) continue;
    if (!box || a.y < box.y) box = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y: a.y, y1: b.y };
  }
  const free = lines.filter((l) => !box || !(Math.abs(l.x0 - box.x0) < 0.08 && (Math.abs(l.y - box.y) < 0.03 || Math.abs(l.y - box.y1) < 0.03)));
  return { lines: free, box };
}

// Turn rule lines into field positions (top-left of each fill-in, in inches) using the standard check layout.
export function fieldsFromRules({ lines, box }, fw, fh) {
  const f = {}; const by = (fn, sort) => lines.filter(fn).sort(sort)[0];
  if (box) f.amount = { x: box.x0 + 0.04, y: (box.y + box.y1) / 2 - 0.09, w: +(box.x1 - box.x0 - 0.08).toFixed(3), via: 'box' };
  const date = by((l) => l.x0 > fw * 0.55 && l.y > fh * 0.1 && l.y < fh * 0.45 && l.len > 0.6 && l.len < fw * 0.4, (a, b) => a.y - b.y);
  if (date) f.date = { x: date.x0 + 0.04, y: date.y - 0.2, w: +(date.len - 0.08).toFixed(3), via: 'line' };
  const payee = by((l) => l.x0 > fw * 0.08 && l.x0 < fw * 0.45 && l.y > fh * 0.25 && l.y < fh * 0.58 && l.len > fw * 0.3, (a, b) => a.y - b.y);
  if (payee) f.payee = { x: payee.x0 + 0.04, y: payee.y - 0.23, w: +(payee.len - 0.15).toFixed(3), via: 'line' };
  const words = by((l) => l.x0 < fw * 0.2 && l.len > fw * 0.5 && l.y < fh * 0.75 && (!payee || l.y > payee.y + 0.18), (a, b) => a.y - b.y);
  if (words) f.words = { x: words.x0 + 0.04, y: words.y - 0.2, x1: words.x1 - 0.04, via: 'line' };
  const memo = by((l) => l.y > fh * 0.6 && l.x0 < fw * 0.35 && l.x1 < fw * 0.62 && l.len > 1, (a, b) => b.y - a.y);
  if (memo) f.memo = { x: memo.x0 + 0.04, y: memo.y - 0.22, w: +(memo.len - 0.15).toFixed(3), via: 'line' };
  const sig = by((l) => l.y > fh * 0.6 && l.x0 > fw * 0.45 && l.len > fw * 0.2, (a, b) => b.y - a.y);
  if (sig) f.signature = { x: sig.x0 + 0.2, y: sig.y - 0.58, w: +Math.min(2.8, sig.len - 0.4).toFixed(3), via: 'line' };
  return f;
}

export function renderScan(v) {
  const st = { src: null, img: null, rot: 0, fine: 0, crop: null, bright: 0, contrast: 0, fade: 0, gray: false, maskMicr: true, mode: 'background', format: 'biz-voucher', name: 'Scanned check', found: null, out: null };
  v.innerHTML = header('Scan a check into a template', 'Point your camera at a check like a mobile deposit: CheckForge finds the check, takes the picture by itself, saves it, then crops it and finds every field.') + `
  <div class="steps" id="sSteps">${['Capture', 'Crop & clean', 'Detect fields', 'Create template'].map((s, i) => `<span class="step" data-s="${i}">${i + 1}. ${s}</span>`).join('')}</div>
  <div class="split scan-split">
    <div class="stack"><div class="scan-canvas-wrap" id="sWrap" style="min-height:260px;align-items:center">
      <div class="empty" id="sEmpty">${ic('scan-line')}<div style="margin-top:8px">Lay the check flat on a dark, plain surface in good light. The camera snaps it automatically when it's lined up and steady.</div>
        <div class="hstack" style="justify-content:center;margin-top:14px;flex-wrap:wrap"><button class="btn primary" id="sLive">${ic('camera')} Scan with camera</button><label class="btn">${ic('upload')} Upload a photo or scan<input type="file" accept="image/*" hidden id="sFile"></label><input type="file" accept="image/*" capture="environment" hidden id="sCam"></div></div>
      <div class="scan-stage"><canvas id="sOut" style="display:none"></canvas><div class="scan-marks" id="sMarks" aria-hidden="true"></div></div></div>
      <div class="card" id="sFound" style="display:none"></div>
      <div class="card" id="sSaved"></div>
    </div>
    <div class="card" id="sCtl" style="opacity:.5;pointer-events:none"><div class="card-b stack">
      <h3>Crop & clean</h3>
      <div class="hstack"><button class="btn sm" id="sAuto">${ic('scan')} Auto-crop</button><button class="btn sm" id="sAgain">${ic('camera')} Rescan</button><button class="btn sm" id="sRotL">${ic('rotate-ccw')} 90°</button><button class="btn sm" id="sRotR">${ic('rotate-cw')} 90°</button><label class="btn sm">${ic('replace')} Replace<input type="file" accept="image/*" hidden id="sFile2"></label></div>
      <label class="field"><span>Straighten (°)</span><input type="range" min="-10" max="10" step="0.25" id="sFine" value="0"></label>
      <div class="row2"><label class="field"><span>Trim left %</span><input type="range" min="0" max="40" step="0.25" id="cL" value="0"></label><label class="field"><span>Trim right %</span><input type="range" min="0" max="40" step="0.25" id="cR" value="0"></label></div>
      <div class="row2"><label class="field"><span>Trim top %</span><input type="range" min="0" max="40" step="0.25" id="cT" value="0"></label><label class="field"><span>Trim bottom %</span><input type="range" min="0" max="40" step="0.25" id="cB" value="0"></label></div>
      <div class="row2"><label class="field"><span>Brightness</span><input type="range" min="-60" max="60" id="sBr" value="0"></label><label class="field"><span>Contrast</span><input type="range" min="-60" max="60" id="sCo" value="0"></label></div>
      <label class="field"><span>Fade toward white (lighter background print)</span><input type="range" min="0" max="80" id="sFa" value="0"></label>
      <div class="hstack"><label class="check-inline"><input type="checkbox" id="sGr"> Grayscale</label><label class="check-inline"><input type="checkbox" id="sMi" checked> Blank out old MICR band</label><label class="check-inline"><input type="checkbox" id="sEr"> Erase old fill-ins (payee, amount, date…)</label></div>
      <p class="hint" style="margin:0">Best results: a blank or voided check. If it's already filled in, tick "Erase old fill-ins" after detecting fields.</p>
      <h3 style="margin-top:6px">Template</h3>
      <label class="field"><span>Name</span><input class="input" id="sName" value="Scanned check"></label>
      <label class="field"><span>Check size</span><select class="input" id="sFmt">${Object.entries(FORMATS).filter(([k]) => k !== 'custom').map(([k, f]) => opt(k, `${f.label} (${f.w}" × ${f.h}")`, st.format)).join('')}</select></label>
      <label class="field"><span>How will you print?</span><select class="input" id="sMode">${opt('background', 'Blank check stock — print this design plus my data', 'background')}${opt('guide', 'Pre-printed checks — use the scan only to line up fill-ins', '')}</select></label>
      <div class="hstack"><button class="btn" id="sOcr">${ic('scan-text')} Detect fields</button><button class="btn primary" id="sMake">${ic('check')} Create template</button></div>
      <p class="hint">Only scan checks you're authorized to reproduce — your own or your business's.</p>
    </div></div>
  </div>`;
  const out = v.querySelector('#sOut');
  const setStep = (n) => v.querySelectorAll('.step').forEach((s) => { const i = +s.dataset.s; s.className = 'step' + (i < n ? ' done' : i === n ? ' on' : ''); });
  setStep(0);

  const rotated = (img = st.img, deg = st.rot + st.fine) => {
    const ang = deg * Math.PI / 180;
    const sw = img.width, sh = img.height; const c = Math.abs(Math.cos(ang)), s = Math.abs(Math.sin(ang));
    const W = Math.round(sw * c + sh * s), H = Math.round(sw * s + sh * c);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d', { willReadFrequently: true });
    g.fillStyle = edgeColor(img); g.fillRect(0, 0, W, H); g.translate(W / 2, H / 2); g.rotate(ang); g.drawImage(img, -sw / 2, -sh / 2); return cv;
  };
  // Try small angles and keep the one with the tightest check outline.
  const autoStraighten = () => {
    const k = 360 / Math.max(st.img.width, st.img.height); const sm = document.createElement('canvas');
    sm.width = Math.round(st.img.width * k); sm.height = Math.round(st.img.height * k); sm.getContext('2d').drawImage(st.img, 0, 0, sm.width, sm.height);
    let best = { a: 0, area: Infinity };
    for (let a = -8; a <= 8; a += 0.5) { const b = autoCropBox(rotated(sm, st.rot + a)); if (b && b.w * b.h < best.area) best = { a, area: b.w * b.h }; }
    st.fine = best.a; v.querySelector('#sFine').value = best.a;
  };
  const recrop = () => { st.crop = autoCropBox(rotated()); ['cL', 'cR', 'cT', 'cB'].forEach((id) => (v.querySelector('#' + id).value = 0)); return st.crop; };
  const trims = () => ['cL', 'cR', 'cT', 'cB'].map((id) => +v.querySelector('#' + id).value / 100);
  const process = () => {
    if (!st.img) return;
    const r = rotated();
    const base = st.crop || { x: 0, y: 0, w: r.width, h: r.height };
    const [l, rr, t, b] = trims();
    const cx = base.x + base.w * l, cy = base.y + base.h * t, cw = base.w * (1 - l - rr), ch = base.h * (1 - t - b);
    const f = FORMATS[st.format]; const outW = Math.min(2550, Math.round(f.w * 300)); const outH = Math.round(outW * f.h / f.w);
    out.width = outW; out.height = outH; const g = out.getContext('2d', { willReadFrequently: true });
    g.filter = `brightness(${100 + st.bright}%) contrast(${100 + st.contrast}%) ${st.gray ? 'grayscale(1)' : ''}`;
    const fit = containRect(cw, ch, outW, outH);
    g.fillStyle = '#fff'; g.fillRect(0, 0, outW, outH);
    g.drawImage(r, cx, cy, cw, ch, fit.x, fit.y, fit.w, fit.h); g.filter = 'none';
    if (st.fade) { g.fillStyle = `rgba(255,255,255,${st.fade / 100})`; g.fillRect(0, 0, outW, outH); }
    if (st.maskMicr) {
      const bandH = outH * (0.625 / f.h);
      g.fillStyle = paperColor(g, outW, outH - bandH - 8); g.fillRect(0, outH - bandH, outW, bandH);
    }
    out.style.display = ''; v.querySelector('#sEmpty').style.display = 'none';
  };
  const load = async (file) => { if (file) await loadSrc(await readFileAsDataURL(file)); };
  const loadSrc = async (src) => {
    st.src = src; st.img = await loadImage(st.src); st.rot = 0; st.fine = 0; st.found = null;
    v.querySelector('#sCtl').style.cssText = ''; setStep(1);
    autoStraighten(); if (!recrop()) toast('Could not find the check edges — trim with the sliders');
    process(); renderFound();
  };
  ['#sFile', '#sCam', '#sFile2'].forEach((s) => (v.querySelector(s).onchange = (e) => load(e.target.files[0])));

  // ---- live camera capture (mobile-deposit style) + saved scans ----
  const saveScan = async (src) => {
    // Keep a compact copy (max 1800px wide) of the 8 most recent captures with the workspace.
    const im = await loadImage(src); const k = Math.min(1, 1800 / im.width); const c = document.createElement('canvas');
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const thumb = document.createElement('canvas'); const tk = 240 / im.width; thumb.width = 240; thumb.height = Math.round(im.height * tk); thumb.getContext('2d').drawImage(im, 0, 0, thumb.width, thumb.height);
    S.scans = [{ id: uid('scan'), at: Date.now(), img: c.toDataURL('image/jpeg', 0.82), thumb: thumb.toDataURL('image/jpeg', 0.7), format: st.format }, ...(S.scans || [])].slice(0, 8);
    emit(); renderSaved();
  };
  const startCamera = async () => {
    const f = FORMATS[st.format];
    try {
      await openCheckCamera({ aspect: f.w / f.h, onCapture: async (url, info) => {
        toast(info.auto ? 'Check captured and saved' : 'Picture taken and saved');
        await saveScan(url); await loadSrc(url); detect(true);
      } });
    } catch (err) { cameraErrorToast(err); if (err?.message !== 'denied') v.querySelector('#sCam').click(); }
  };
  v.querySelector('#sLive').onclick = startCamera;
  v.querySelector('#sAgain').onclick = startCamera;
  function renderSaved() {
    const box = v.querySelector('#sSaved'); const list = S.scans || [];
    if (!list.length) { box.style.display = 'none'; return; }
    box.style.display = '';
    box.innerHTML = `<div class="card-h"><h3>Saved scans</h3><span class="xs muted">${list.length} of 8 kept</span></div><div class="card-b scan-saved">${list.map((x) => `<div class="scan-thumb"><img src="${x.thumb || x.img}" alt="Scanned check from ${new Date(x.at).toLocaleString()}"><div class="xs muted">${new Date(x.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${new Date(x.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</div>
      <div class="hstack" style="gap:4px"><button class="btn sm" data-use="${x.id}">Use</button><button class="btn sm icon danger" data-rm="${x.id}" aria-label="Delete scan">${ic('trash-2')}</button></div></div>`).join('')}</div>`;
    box.querySelectorAll('[data-use]').forEach((b) => (b.onclick = async () => { const x = S.scans.find((y) => y.id === b.dataset.use); if (x) { await loadSrc(x.img); window.scrollTo({ top: 0, behavior: 'smooth' }); } }));
    box.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { S.scans = S.scans.filter((y) => y.id !== b.dataset.rm); emit(); renderSaved(); }));
    icons();
  }
  renderSaved();
  v.querySelector('#sAuto').onclick = () => { autoStraighten(); toast(recrop() ? `Straightened ${st.fine}° and cropped to the check edges` : 'No clear edges found'); process(); };
  v.querySelector('#sRotL').onclick = () => { st.rot -= 90; recrop(); process(); };
  v.querySelector('#sRotR').onclick = () => { st.rot += 90; recrop(); process(); };
  let fineT; v.querySelector('#sFine').oninput = (e) => { st.fine = +e.target.value; process(); clearTimeout(fineT); fineT = setTimeout(() => { recrop(); process(); }, 250); };
  ['cL', 'cR', 'cT', 'cB'].forEach((id) => (v.querySelector('#' + id).oninput = process));
  v.querySelector('#sBr').oninput = (e) => { st.bright = +e.target.value; process(); };
  v.querySelector('#sCo').oninput = (e) => { st.contrast = +e.target.value; process(); };
  v.querySelector('#sFa').oninput = (e) => { st.fade = +e.target.value; process(); };
  v.querySelector('#sGr').onchange = (e) => { st.gray = e.target.checked; process(); };
  v.querySelector('#sMi').onchange = (e) => { st.maskMicr = e.target.checked; process(); };
  v.querySelector('#sFmt').onchange = (e) => { st.format = e.target.value; process(); renderMarks(); };
  v.querySelector('#sMode').onchange = (e) => { st.mode = e.target.value; };
  v.querySelector('#sName').oninput = (e) => { st.name = e.target.value; };

  const MARK = { payer: [2.2, 0.32], number: [0.8, 0.22], date: [1.3, 0.2], payee: [4, 0.22], amount: [1.2, 0.22], words: [6, 0.2], bank: [1.8, 0.2], fractional: [1, 0.18], memo: [3, 0.2], signature: [2.8, 0.56], micr: [5.6, 0.22] };
  const SHORT = { payer: 'Name', number: 'No.', date: 'Date', payee: 'Payee', amount: 'Amount', words: 'Words', bank: 'Bank', fractional: 'Fraction', memo: 'Memo', signature: 'Signature', micr: 'MICR' };
  function renderMarks() {
    const m = v.querySelector('#sMarks'); const fd = st.found; const f = FORMATS[st.format];
    if (!fd || out.style.display === 'none') { m.innerHTML = ''; return; }
    m.innerHTML = FIELD_KEYS.filter((k) => fd[k]).map((k) => { const p = fd[k]; const w = p.x1 ? p.x1 - p.x : p.w || MARK[k][0]; const h = MARK[k][1];
      return `<div class="scan-mark" data-mk="${k}" style="left:${(p.x / f.w) * 100}%;top:${(p.y / f.h) * 100}%;width:${(Math.min(w, f.w - p.x) / f.w) * 100}%;height:${(h / f.h) * 100}%"><span>${SHORT[k]}</span></div>`; }).join('');
    // keep the little labels from piling on top of each other: try above, below, then inside-right
    const placed = [];
    const hit = (r) => placed.some((q) => r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top);
    m.querySelectorAll('.scan-mark span').forEach((t) => {
      for (const cls of ['', 'below', 'inside']) { t.className = cls; const r = t.getBoundingClientRect(); if (!hit(r) || cls === 'inside') { placed.push(r); break; } }
    });
  }
  function renderFound() {
    const box = v.querySelector('#sFound');
    renderMarks();
    if (!st.found) { box.style.display = 'none'; return; }
    box.style.display = '';
    const rows = ['payer', 'number', 'date', 'payee', 'amount', 'words', 'bank', 'fractional', 'memo', 'signature', 'micr'];
    const label = { payer: 'Name & address', number: 'Check number', date: 'Date', payee: 'Pay to the order of', amount: 'Amount box', words: 'Amount in words', bank: 'Bank name', fractional: 'Fractional routing number', memo: 'Memo', signature: 'Signature line', micr: 'MICR line (routing, account, check #)' };
    const n = rows.filter((k) => st.found[k]).length;
    box.innerHTML = `<div class="card-h"><h3>Check elements</h3><span class="xs muted">${n} of ${rows.length} found · ${st.found.wordCount} words read</span></div><div class="card-b stack" style="gap:6px">${rows.map((k) => { const f = st.found[k]; return `<div class="hstack found-row" data-row="${k}" style="justify-content:space-between;gap:8px"><span class="small">${label[k]}${f?.value ? ` <span class="mono xs muted">${esc(f.value)}</span>` : ''}</span>${f ? `<span class="pill green">${f.via === 'box' ? 'matched to box' : f.via === 'line' ? 'matched to line' : 'found'} at ${f.x.toFixed(2)}", ${f.y.toFixed(2)}"</span>` : '<span class="pill">standard position</span>'}</div>`; }).join('')}
      <p class="hint" style="margin:6px 0 0">Outlines on the scan show where each field will print. You can fine-tune every field in the designer after creating the template.</p></div>`;
    box.querySelectorAll('[data-row]').forEach((r) => { const hl = (on) => v.querySelector(`[data-mk="${r.dataset.row}"]`)?.classList.toggle('hl', on);
      r.onmouseenter = () => hl(true); r.onmouseleave = () => hl(false); r.onclick = () => { hl(true); setTimeout(() => hl(false), 1200); }; });
  }

  v.querySelector('#sOcr').onclick = () => detect(false);
  async function detect(quiet) {
    if (!st.img) return toast('Scan or upload a check first');
    if (!quiet && !allow('designs')) return;
    const btn = v.querySelector('#sOcr'); btn.disabled = true; btn.innerHTML = `${ic('loader')} Reading check…`; icons(); setStep(2);
    try {
      const T = await loadTesseract();
      // read the unmasked crop for best results
      const keep = st.maskMicr; st.maskMicr = false; process();
      const f0 = FORMATS[st.format]; let rules = { lines: [], box: null };
      try { rules = findRules(out, f0.w, f0.h); } catch (e) {}
      st.rules = rules;
      const res = await T.recognize(out.toDataURL('image/png'), 'eng');
      st.maskMicr = keep; process();
      const f = FORMATS[st.format]; const k = f.w / out.width;
      const words = (res.data.words || []).map((w) => ({ t: w.text.toUpperCase().replace(/[^A-Z0-9$]/g, ''), raw: w.text, x: w.bbox.x0 * k, y: w.bbox.y0 * k, x1: w.bbox.x1 * k, y1: w.bbox.y1 * k }));
      const find = (...keys) => words.find((w) => keys.some((key) => w.t === key || w.t.startsWith(key)));
      const found = { wordCount: words.length };
      const order = find('ORDER'), pay = find('PAY'), date = find('DATE'), dollar = words.find((w) => w.raw.includes('$')), dollars = find('DOLLARS', 'DOLLAR'), memo = find('MEMO', 'FOR'), sig = find('AUTHORIZED', 'SIGNATURE', 'SIGNATURES');
      const after = (w, ...keys) => words.find((o) => keys.includes(o.t) && o.x > w.x && o.x - w.x1 < 0.4 && Math.abs(o.y - w.y) < 0.1) || w;
      if (order || pay) { const w = order ? after(order, 'OF') : after(pay, 'TO', 'THE'); found.payee = { x: w.x1 + 0.12, y: (w.y + w.y1) / 2 - 0.12 }; }
      if (date) found.date = { x: date.x1 + 0.1, y: (date.y + date.y1) / 2 - 0.13 };
      if (dollar) found.amount = { x: dollar.x1 + 0.06, y: (dollar.y + dollar.y1) / 2 - 0.1 };
      if (dollars) found.words = { x: 0.35, y: (dollars.y + dollars.y1) / 2 - 0.12, x1: dollars.x - 0.1 };
      if (memo && memo.y > f.h * 0.55) found.memo = { x: memo.x1 + 0.08, y: (memo.y + memo.y1) / 2 - 0.13 };
      if (sig) found.signature = { x: Math.max(f.w * 0.5, sig.x - 0.6), y: sig.y - 0.5 };
      const num = words.filter((w) => /^\d{3,6}$/.test(w.t) && w.y < f.h * 0.3 && w.x > f.w * 0.65).sort((a, b) => a.y - b.y)[0];
      if (num) found.number = { x: num.x1 - 1.2, y: num.y - 0.02, value: num.t };
      // Fractional routing number (e.g. 90-4024/1220), usually top right; OCR may split it across words.
      for (let i = 0; i < words.length && !found.fractional; i++) {
        const w = words[i], nx = words[i + 1], nn = words[i + 2];
        const sameLine = (a, b) => b && Math.abs(a.y - b.y) < 0.12 && b.x - a.x1 < 0.25;
        let txt = w.raw, end = w;
        if (sameLine(w, nx)) { txt += nx.raw; end = nx; if (sameLine(nx, nn)) { txt += nn.raw; end = nn; } }
        const m = txt.replace(/\s/g, '').match(/(\d{1,2}-\d{1,4}\/\d{3,4})/);
        if (m && w.y < f.h * 0.5) found.fractional = { x: w.x, y: w.y, value: m[1] };
      }
      const bank = words.find((w) => /^(BANK|CREDIT|UNION|FEDERAL|SAVINGS|TRUST|FCU|NA)$/.test(w.t) && w.y < f.h * 0.45 && w.x > f.w * 0.25);
      if (bank) found.bank = { x: bank.x, y: bank.y };
      const payer = words.filter((w) => w.y < f.h * 0.3 && w.x < f.w * 0.45 && /[A-Z]{2,}/.test(w.t) && !['PAY', 'TO', 'THE', 'ORDER', 'OF'].includes(w.t)).sort((a, b) => a.y - b.y || a.x - b.x)[0];
      if (payer) found.payer = { x: payer.x, y: payer.y };
      // MICR band: bottom 5/8". Look for a 9-digit routing number that passes the ABA checksum.
      const aba = (r) => r.length === 9 && (3 * (+r[0] + +r[3] + +r[6]) + 7 * (+r[1] + +r[4] + +r[7]) + (+r[2] + +r[5] + +r[8])) % 10 === 0;
      const band = words.filter((w) => w.y > f.h - 0.7);
      const rt = band.map((w) => ({ w, d: w.raw.replace(/\D/g, '') })).find((o) => o.d.length >= 9 && [...Array(o.d.length - 8).keys()].some((s0) => aba(o.d.slice(s0, s0 + 9))));
      if (rt) { const d = rt.d; const s0 = [...Array(d.length - 8).keys()].find((q) => aba(d.slice(q, q + 9))); found.micr = { x: rt.w.x, y: rt.w.y, value: 'routing ' + d.slice(s0, s0 + 9) }; }
      else if (band.some((w) => /\d{6,}/.test(w.raw))) { const w = band.find((o) => /\d{6,}/.test(o.raw)); found.micr = { x: w.x, y: w.y }; }
      // Printed lines and the amount box give exact positions; they win over label guesses.
      Object.assign(found, fieldsFromRules(rules, f.w, f.h));
      st.found = found; renderFound(); toast(`Found ${countFound(found)} of 11 check elements`);
    } catch (err) {
      const f = FORMATS[st.format]; let byLines = {};
      try { if (!st.rules) st.rules = findRules(out, f.w, f.h); byLines = fieldsFromRules(st.rules, f.w, f.h); } catch (e) {}
      if (st.maskMicr === false) { st.maskMicr = true; process(); }
      st.found = { wordCount: 0, ...byLines }; renderFound();
      toast(countFound(st.found) ? `Text reader unavailable — found ${countFound(st.found)} fields from the printed lines` : 'Text reader unavailable — standard field positions will be used');
    }
    btn.disabled = false; btn.innerHTML = `${ic('scan-text')} Detect fields`; icons();
  }

  v.querySelector('#sMake').onclick = async () => {
    if (!st.img) return toast('Scan or upload a check first');
    if (!allow('designs')) return;
    process(); setStep(3);
    const f = FORMATS[st.format];
    const tpl = st.format === 'personal-3up' ? makePersonalTemplate(st.name) : makeBusinessTemplate(st.name);
    tpl.format = st.format; tpl.w = f.w; tpl.h = f.h; tpl.slots = clone(f.slots); if (st.format !== 'biz-voucher') tpl.stub.enabled = false;
    tpl.background = { ...tpl.background, color: '#ffffff', pattern: 'none', image: '', imageOpacity: 1, imageFit: 'stretch', imageGuideOnly: st.mode === 'guide' };
    tpl.border.style = 'none'; tpl.watermark.text = '';
    tpl.preprinted = st.mode === 'guide';
    // keep fill-in fields (+ MICR when reprinting on blank stock); the scan already shows labels & lines
    tpl.elements = tpl.elements.filter((e) => e.dataField && (e.kind !== 'micr' || st.mode === 'background'));
    const fd = st.found || {};
    const byName = (n) => tpl.elements.find((e) => e.name === n);
    const put = (n, p, extra = {}) => { const e = byName(n); if (e && p) Object.assign(e, { x: +p.x.toFixed(3), y: +p.y.toFixed(3) }, p.w > 0.3 && e.kind !== 'micr' ? { w: p.w } : {}, extra); };
    put('Payee', fd.payee); put('Date', fd.date); put('Amount', fd.amount, fd.amount?.via === 'box' ? { align: 'right' } : { align: 'left', w: 1.28 });
    if (fd.words) put('Amount in words', fd.words, { w: +(fd.words.x1 - fd.words.x).toFixed(3) });
    put('Memo', fd.memo); put('Signature', fd.signature); put('Check number', fd.number);
    if (!fd.number && st.mode === 'guide') tpl.elements = tpl.elements.filter((e) => e.name !== 'Check number');
    // optionally paint paper colour over the old handwriting / typed fill-ins
    const ec = document.createElement('canvas'); ec.width = out.width; ec.height = out.height; const eg = ec.getContext('2d', { willReadFrequently: true }); eg.drawImage(out, 0, 0);
    if (v.querySelector('#sEr').checked) {
      const k = out.width / f.w;
      for (const e of tpl.elements) {
        if (e.kind === 'micr') continue;
        const h = e.kind === 'image' ? e.h : ((e.size || 10) / 72) * 1.25;
        eg.fillStyle = paperColor(eg, out.width, (e.y - 0.08) * k);
        eg.fillRect((e.x - 0.04) * k, (e.y - 0.02) * k, (e.w + 0.1) * k, (h + 0.02) * k);
      }
    }
    const img = ec.toDataURL('image/jpeg', 0.9); tpl.background.image = img;
    try { const pal = await palette(img); const p = pal.filter((x) => x.sat > 0.15); if (p.length) { tpl.border.color = p[0].hex; } } catch (e) {}
    tpl.custom = true; S.templates.push(tpl); emit(); toast('Template created — fine-tune it in the designer'); window.cfGo('designer', tpl.id);
  };
}
