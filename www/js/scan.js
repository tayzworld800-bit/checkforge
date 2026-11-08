import { S, emit, makeBusinessTemplate, makePersonalTemplate, FORMATS } from './state.js';
import { esc, clone, readFileAsDataURL, loadImage } from './util.js';
import { icons, ic, toast, opt } from './ui.js';
import { autoCropBox, palette, matchTemplateToPalette } from './imagetools.js';
import { header } from './app.js';
import { allow } from './plan.js';

let tessPromise = null;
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

export function renderScan(v) {
  const st = { src: null, img: null, rot: 0, fine: 0, crop: null, bright: 0, contrast: 0, fade: 0, gray: false, maskMicr: true, mode: 'background', format: 'biz-voucher', name: 'Scanned check', found: null, out: null };
  v.innerHTML = header('Scan a check into a template', 'Upload a scan or photo of a check. CheckForge crops it, cleans it up and finds the fields, so you can print on blank stock or line up pre-printed checks.') + `
  <div class="steps" id="sSteps">${['Upload', 'Crop & clean', 'Detect fields', 'Create template'].map((s, i) => `<span class="step" data-s="${i}">${i + 1}. ${s}</span>`).join('')}</div>
  <div class="split scan-split">
    <div class="stack"><div class="scan-canvas-wrap" id="sWrap" style="min-height:260px;align-items:center">
      <div class="empty" id="sEmpty">${ic('scan-line')}<div style="margin-top:8px">Scan at 300 dpi or take a straight-on photo on a dark, plain surface.</div>
        <div class="hstack" style="justify-content:center;margin-top:14px"><label class="btn primary">${ic('upload')} Upload scan<input type="file" accept="image/*" hidden id="sFile"></label><label class="btn">${ic('camera')} Take photo<input type="file" accept="image/*" capture="environment" hidden id="sCam"></label></div></div>
      <canvas id="sOut" style="display:none"></canvas></div>
      <div class="card" id="sFound" style="display:none"></div>
    </div>
    <div class="card" id="sCtl" style="opacity:.5;pointer-events:none"><div class="card-b stack">
      <h3>Crop & clean</h3>
      <div class="hstack"><button class="btn sm" id="sAuto">${ic('scan')} Auto-crop</button><button class="btn sm" id="sRotL">${ic('rotate-ccw')} 90°</button><button class="btn sm" id="sRotR">${ic('rotate-cw')} 90°</button><label class="btn sm">${ic('replace')} Replace<input type="file" accept="image/*" hidden id="sFile2"></label></div>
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
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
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
    out.width = outW; out.height = outH; const g = out.getContext('2d');
    g.filter = `brightness(${100 + st.bright}%) contrast(${100 + st.contrast}%) ${st.gray ? 'grayscale(1)' : ''}`;
    g.drawImage(r, cx, cy, cw, ch, 0, 0, outW, outH); g.filter = 'none';
    if (st.fade) { g.fillStyle = `rgba(255,255,255,${st.fade / 100})`; g.fillRect(0, 0, outW, outH); }
    if (st.maskMicr) {
      const bandH = outH * (0.625 / f.h);
      g.fillStyle = paperColor(g, outW, outH - bandH - 8); g.fillRect(0, outH - bandH, outW, bandH);
    }
    out.style.display = ''; v.querySelector('#sEmpty').style.display = 'none';
  };
  const load = async (file) => {
    if (!file) return;
    st.src = await readFileAsDataURL(file); st.img = await loadImage(st.src); st.rot = 0; st.fine = 0; st.found = null;
    v.querySelector('#sCtl').style.cssText = ''; setStep(1);
    autoStraighten(); if (!recrop()) toast('Could not find the check edges — trim with the sliders');
    process(); renderFound();
  };
  ['#sFile', '#sCam', '#sFile2'].forEach((s) => (v.querySelector(s).onchange = (e) => load(e.target.files[0])));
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
  v.querySelector('#sFmt').onchange = (e) => { st.format = e.target.value; process(); };
  v.querySelector('#sMode').onchange = (e) => { st.mode = e.target.value; };
  v.querySelector('#sName').oninput = (e) => { st.name = e.target.value; };

  function renderFound() {
    const box = v.querySelector('#sFound');
    if (!st.found) { box.style.display = 'none'; return; }
    box.style.display = '';
    const rows = ['payee', 'date', 'amount', 'words', 'memo', 'signature', 'number'];
    const label = { payee: 'Pay to the order of', date: 'Date', amount: 'Amount box', words: 'Amount in words', memo: 'Memo', signature: 'Signature line', number: 'Check number' };
    box.innerHTML = `<div class="card-h"><h3>Fields found</h3><span class="xs muted">${st.found.wordCount} words read</span></div><div class="card-b stack" style="gap:6px">${rows.map((k) => `<div class="hstack" style="justify-content:space-between"><span class="small">${label[k]}</span>${st.found[k] ? `<span class="pill green">found at ${st.found[k].x.toFixed(2)}", ${st.found[k].y.toFixed(2)}"</span>` : '<span class="pill">default position</span>'}</div>`).join('')}
      <p class="hint" style="margin:6px 0 0">You can fine-tune every field in the designer after creating the template.</p></div>`;
  }

  v.querySelector('#sOcr').onclick = async () => {
    if (!st.img) return toast('Upload a check first');
    if (!allow('designs')) return;
    const btn = v.querySelector('#sOcr'); btn.disabled = true; btn.innerHTML = `${ic('loader')} Reading check…`; icons(); setStep(2);
    try {
      const T = await loadTesseract();
      // read the unmasked crop for best results
      const keep = st.maskMicr; st.maskMicr = false; process();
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
      st.found = found; renderFound(); toast(`Found ${Object.keys(found).length - 1} fields`);
    } catch (err) { toast('OCR is unavailable right now — default field positions will be used'); st.found = { wordCount: 0 }; renderFound(); }
    btn.disabled = false; btn.innerHTML = `${ic('scan-text')} Detect fields`; icons();
  };

  v.querySelector('#sMake').onclick = async () => {
    if (!st.img) return toast('Upload a check first');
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
    const put = (n, p, extra = {}) => { const e = byName(n); if (e && p) Object.assign(e, { x: +p.x.toFixed(3), y: +p.y.toFixed(3) }, extra); };
    put('Payee', fd.payee); put('Date', fd.date); put('Amount', fd.amount, { align: 'left', w: 1.28 });
    if (fd.words) put('Amount in words', fd.words, { w: +(fd.words.x1 - fd.words.x).toFixed(3) });
    put('Memo', fd.memo); put('Signature', fd.signature); put('Check number', fd.number);
    if (!fd.number && st.mode === 'guide') tpl.elements = tpl.elements.filter((e) => e.name !== 'Check number');
    // optionally paint paper colour over the old handwriting / typed fill-ins
    const ec = document.createElement('canvas'); ec.width = out.width; ec.height = out.height; const eg = ec.getContext('2d'); eg.drawImage(out, 0, 0);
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
