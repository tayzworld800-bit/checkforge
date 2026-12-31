// Logo cleanup, palette extraction, signature pad, scan auto-crop.
import { loadImage } from './util.js';
import { modal, toast } from './ui.js';
import { FONTS } from './fonts.js';
import { readFileAsDataURL } from './util.js';

export async function processLogo(src, { removeBg = true, tolerance = 28, trim = true, maxSize = 900 } = {}) {
  const img = await loadImage(src);
  const sc = Math.min(1, maxSize / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height); const p = d.data;
  if (removeBg) {
    // background = average of the four corners
    const cs = [[0, 0], [c.width - 1, 0], [0, c.height - 1], [c.width - 1, c.height - 1]].map(([i, j]) => { const k = (j * c.width + i) * 4; return [p[k], p[k + 1], p[k + 2]]; });
    const bg = [0, 1, 2].map((ch) => cs.reduce((s, v) => s + v[ch], 0) / 4);
    for (let k = 0; k < p.length; k += 4) {
      const dist = Math.hypot(p[k] - bg[0], p[k + 1] - bg[1], p[k + 2] - bg[2]);
      if (dist < tolerance) p[k + 3] = 0; else if (dist < tolerance * 1.6) p[k + 3] = Math.round(p[k + 3] * (dist - tolerance) / (tolerance * 0.6));
    }
    x.putImageData(d, 0, 0);
  }
  if (!trim) return c.toDataURL('image/png');
  let minX = c.width, minY = c.height, maxX = 0, maxY = 0;
  for (let j = 0; j < c.height; j++) for (let i = 0; i < c.width; i++) if (p[(j * c.width + i) * 4 + 3] > 20) { if (i < minX) minX = i; if (i > maxX) maxX = i; if (j < minY) minY = j; if (j > maxY) maxY = j; }
  if (maxX <= minX || maxY <= minY) return c.toDataURL('image/png');
  const o = document.createElement('canvas'); o.width = maxX - minX + 1; o.height = maxY - minY + 1;
  o.getContext('2d').drawImage(c, minX, minY, o.width, o.height, 0, 0, o.width, o.height);
  return o.toDataURL('image/png');
}

// k-means-lite palette from opaque, non-white pixels
export async function palette(src, k = 5) {
  const img = await loadImage(src);
  const c = document.createElement('canvas'); const s = 80; c.width = s; c.height = Math.max(1, Math.round(s * img.height / img.width));
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height);
  let px = [];
  try { const d = x.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; const [r, g, b] = [d[i], d[i + 1], d[i + 2]]; if (r > 238 && g > 238 && b > 238) continue; px.push([r, g, b]); } } catch (e) { return []; }
  if (!px.length) return [];
  let cents = Array.from({ length: k }, (_, i) => px[Math.floor((i + 0.5) * px.length / k)]);
  for (let it = 0; it < 8; it++) {
    const acc = cents.map(() => [0, 0, 0, 0]);
    for (const p of px) { let bi = 0, bd = Infinity; cents.forEach((c2, i) => { const dd = (p[0] - c2[0]) ** 2 + (p[1] - c2[1]) ** 2 + (p[2] - c2[2]) ** 2; if (dd < bd) { bd = dd; bi = i; } }); const a = acc[bi]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++; }
    cents = acc.map((a, i) => (a[3] ? [a[0] / a[3], a[1] / a[3], a[2] / a[3], a[3]] : [...cents[i].slice(0, 3), 0]));
  }
  const hex = (c2) => '#' + c2.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  return cents.filter((c2) => c2[3] > 0).sort((a, b) => b[3] - a[3]).map((c2) => ({ hex: hex(c2), lum: (0.299 * c2[0] + 0.587 * c2[1] + 0.114 * c2[2]) / 255, sat: (Math.max(...c2.slice(0, 3)) - Math.min(...c2.slice(0, 3))) / 255 }));
}

export function tint(hex, amt) { // amt 0..1 toward white
  const n = parseInt(hex.slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const f = (v) => Math.round(v + (255 - v) * amt).toString(16).padStart(2, '0');
  return '#' + f(r) + f(g) + f(b);
}

export function containRect(srcW, srcH, dstW, dstH) {
  const scale = Math.min(dstW / srcW, dstH / srcH);
  const w = srcW * scale, h = srcH * scale;
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h };
}

// Apply logo colors to a template (ink = darkest, accent = most saturated)
export function matchTemplateToPalette(tpl, pal) {
  if (!pal.length) return;
  const dark = [...pal].sort((a, b) => a.lum - b.lum)[0].hex;
  const accent = ([...pal].filter((p) => p.lum > 0.12 && p.lum < 0.85).sort((a, b) => b.sat - a.sat)[0] || pal[0]).hex;
  tpl.background.patternColor = accent; tpl.border.color = accent; tpl.watermark.color = accent;
  tpl.background.color = tint(accent, 0.94);
  for (const el of tpl.elements) {
    if (el.kind === 'text' && !el.dataField) el.color = dark;
    if (el.kind === 'line' || el.kind === 'rect') { el.stroke = dark; if (el.microColor) el.microColor = dark; }
  }
  return { dark, accent };
}

/** Logo upload dialog: returns processed data URL via onDone */
export function logoDialog(onDone, initial = '') {
  let raw = initial, out = initial;
  modal({ title: 'Upload & match logo', wide: true,
    body: `<div class="grid g2">
      <div class="stack">
        <label class="btn" style="width:max-content"><i data-lucide="upload"></i> Choose image<input type="file" accept="image/*" hidden id="lgFile"></label>
        <label class="check-inline"><input type="checkbox" id="lgBg" checked> Remove background</label>
        <label class="field"><span>Background tolerance</span><input type="range" id="lgTol" min="5" max="90" value="28"></label>
        <label class="check-inline"><input type="checkbox" id="lgTrim" checked> Trim empty edges</label>
        <div><div class="lbl" style="margin-bottom:6px">Colors found in logo</div><div class="swatches" id="lgPal"><span class="hint">Upload a logo to extract its colors.</span></div></div>
        <label class="check-inline"><input type="checkbox" id="lgMatch" checked> Match check colors to this logo</label>
        <p class="hint">PNG or JPG works best. Transparent PNGs are kept as-is.</p>
      </div>
      <div class="scan-canvas-wrap" style="min-height:220px;align-items:center;background:repeating-conic-gradient(#e6e3da 0 25%, #f4f2ec 0 50%) 0 0/16px 16px"><img id="lgPrev" alt="Logo preview" style="max-width:100%;max-height:260px;${out ? '' : 'display:none'}" src="${out || ''}"></div>
    </div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="lgOk">Use logo</button>`,
    onMount: (m, close) => {
      let pal = [];
      const run = async () => {
        if (!raw) return;
        out = await processLogo(raw, { removeBg: m.querySelector('#lgBg').checked, tolerance: +m.querySelector('#lgTol').value, trim: m.querySelector('#lgTrim').checked });
        const im = m.querySelector('#lgPrev'); im.src = out; im.style.display = '';
        pal = await palette(out);
        m.querySelector('#lgPal').innerHTML = pal.map((p) => `<span class="swatch" title="${p.hex}" style="background:${p.hex}"></span>`).join('') || '<span class="hint">No strong colors found.</span>';
      };
      m.querySelector('#lgFile').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; raw = await readFileAsDataURL(f); run(); };
      ['#lgBg', '#lgTrim'].forEach((s) => (m.querySelector(s).onchange = run));
      m.querySelector('#lgTol').onchange = run;
      m.querySelector('#lgOk').onclick = async () => { if (!out) { toast('Choose an image first'); return; } if (!pal.length) pal = await palette(out); onDone(out, m.querySelector('#lgMatch').checked ? pal : null); close(); };
      if (raw) run();
    } });
}

export function signatureDialog(account, onDone) {
  const sig = { mode: 'typed', text: account.ownerName?.split(/[ &]/)[0] || '', font: 'Allura', image: '', color: '#14233f', ...(account.signature || {}) };
  const scripts = FONTS.filter((f) => f.script);
  modal({ title: 'Signature', wide: true,
    body: `<div class="stack">
      <div class="seg" id="sgMode">${['typed', 'draw', 'image', 'none'].map((m) => `<button data-m="${m}" class="${(sig.mode === m || (m === 'draw' && sig.mode === 'image' && sig.drawn)) ? 'on' : ''}">${{ typed: 'Type it', draw: 'Draw it', image: 'Upload image', none: 'No signature' }[m]}</button>`).join('')}</div>
      <div data-p="typed" class="stack"><div class="row2"><label class="field"><span>Signature text</span><input class="input" id="sgText" value="${sig.text || ''}"></label>
        <label class="field"><span>Style</span><select class="input" id="sgFont">${scripts.map((f) => `<option value="${f.family}" ${f.family === sig.font ? 'selected' : ''}>${f.label}</option>`).join('')}</select></label></div>
        <div id="sgTypedPrev" style="font-size:44px;padding:10px 16px;border:1px solid var(--line);border-radius:8px;background:#fff;min-height:84px"></div></div>
      <div data-p="draw" class="stack"><canvas class="sigpad" id="sgPad" width="1200" height="320"></canvas><div class="hstack"><button class="btn sm" id="sgClear">Clear</button><span class="hint">Sign with your mouse, trackpad or finger.</span></div></div>
      <div data-p="image" class="stack"><label class="btn" style="width:max-content"><i data-lucide="upload"></i> Upload signature<input type="file" accept="image/*" hidden id="sgFile"></label><img id="sgImg" alt="Signature preview" style="max-height:120px;max-width:100%;${sig.image ? '' : 'display:none'}" src="${sig.image || ''}"><p class="hint">Sign on white paper and photograph it — the background is removed automatically.</p></div>
      <label class="field" style="max-width:200px"><span>Ink color</span><input type="color" id="sgColor" value="${sig.color}"></label>
    </div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="sgOk">Save signature</button>`,
    onMount: (m, close) => {
      let mode = sig.mode === 'image' && sig.drawn ? 'draw' : sig.mode;
      const show = () => { m.querySelectorAll('[data-p]').forEach((p) => (p.style.display = p.dataset.p === mode ? '' : 'none')); m.querySelectorAll('#sgMode button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode)); };
      m.querySelectorAll('#sgMode button').forEach((b) => (b.onclick = () => { mode = b.dataset.m; show(); }));
      const tp = () => { const el = m.querySelector('#sgTypedPrev'); el.style.fontFamily = `'${m.querySelector('#sgFont').value}'`; el.style.color = m.querySelector('#sgColor').value; el.textContent = m.querySelector('#sgText').value; };
      m.querySelector('#sgText').oninput = tp; m.querySelector('#sgFont').onchange = tp; m.querySelector('#sgColor').oninput = tp; tp();
      const pad = m.querySelector('#sgPad'); const g = pad.getContext('2d'); let drawing = false, drew = false, last = null;
      g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 5;
      const pos = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; };
      pad.onpointerdown = (e) => { drawing = true; last = pos(e); pad.setPointerCapture(e.pointerId); };
      pad.onpointermove = (e) => { if (!drawing) return; const p = pos(e); g.strokeStyle = m.querySelector('#sgColor').value; g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke(); last = p; drew = true; };
      pad.onpointerup = () => { drawing = false; };
      m.querySelector('#sgClear').onclick = () => { g.clearRect(0, 0, pad.width, pad.height); drew = false; };
      let up = sig.image;
      m.querySelector('#sgFile').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; up = await processLogo(await readFileAsDataURL(f), { tolerance: 60 }); const im = m.querySelector('#sgImg'); im.src = up; im.style.display = ''; };
      show();
      m.querySelector('#sgOk').onclick = async () => {
        const color = m.querySelector('#sgColor').value;
        if (mode === 'typed') onDone({ mode: 'typed', text: m.querySelector('#sgText').value, font: m.querySelector('#sgFont').value, color, image: '' });
        else if (mode === 'draw') { if (!drew) { toast('Draw your signature first'); return; } onDone({ mode: 'image', drawn: true, image: await processLogo(pad.toDataURL('image/png'), { removeBg: false }), color }); }
        else if (mode === 'image') { if (!up) { toast('Upload an image first'); return; } onDone({ mode: 'image', image: up, color }); }
        else onDone({ mode: 'none' });
        close();
      };
    } });
}

// Find the check inside a scanned/photographed image: bounding box of pixels that differ from the surrounding background.
export function autoCropBox(canvas) {
  const s = 300 / Math.max(canvas.width, canvas.height);
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(canvas.width * s)); c.height = Math.max(1, Math.round(canvas.height * s));
  const x = c.getContext('2d'); x.drawImage(canvas, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const at = (i, j) => { const k = (j * c.width + i) * 4; return [d[k], d[k + 1], d[k + 2]]; };
  const edge = []; for (let i = 0; i < c.width; i++) { edge.push(at(i, 0), at(i, c.height - 1)); } for (let j = 0; j < c.height; j++) { edge.push(at(0, j), at(c.width - 1, j)); }
  const bg = [0, 1, 2].map((ch) => edge.reduce((a, v) => a + v[ch], 0) / edge.length);
  const rows = new Array(c.height).fill(0), cols = new Array(c.width).fill(0);
  for (let j = 0; j < c.height; j++) for (let i = 0; i < c.width; i++) { const p = at(i, j); if (Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]) > 40) { rows[j]++; cols[i]++; } }
  const thrR = c.width * 0.25, thrC = c.height * 0.25;
  let top = rows.findIndex((v) => v > thrR), bottom = rows.length - 1 - [...rows].reverse().findIndex((v) => v > thrR);
  let left = cols.findIndex((v) => v > thrC), right = cols.length - 1 - [...cols].reverse().findIndex((v) => v > thrC);
  if (top < 0 || left < 0 || bottom - top < c.height * 0.2 || right - left < c.width * 0.2) return null;
  return { x: left / s, y: top / s, w: (right - left + 1) / s, h: (bottom - top + 1) / s };
}
