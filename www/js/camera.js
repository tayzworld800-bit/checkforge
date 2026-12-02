// Mobile-deposit style check capture: live camera, finds the check inside the guide, waits until it's
// steady and in focus, then takes the picture automatically. A manual shutter is always available.
import { ic, icons, toast } from './ui.js';

const clampN = (v, a, b) => Math.max(a, Math.min(b, v));

// Otsu threshold on a 256-bin histogram.
function otsu(hist, total) {
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue; const wF = total - wB; if (!wF) break;
    sumB += i * hist[i]; const mB = sumB / wB, mF = (sum - sumB) / wF; const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = i; }
  }
  return thr;
}

// Finds a bright rectangle (the check) against a darker surface in a small grayscale frame.
// Returns the box in frame pixels plus contrast and sharpness scores.
export function findCheck(gray, w, h) {
  const hist = new Array(256).fill(0); for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const t = otsu(hist, gray.length);
  let nB = 0, sB = 0, nD = 0, sD = 0;
  for (let i = 0; i < gray.length; i++) { if (gray[i] > t) { nB++; sB += gray[i]; } else { nD++; sD += gray[i]; } }
  if (!nB || !nD) return null;
  const contrast = sB / nB - sD / nD;
  const rows = new Float32Array(h), cols = new Float32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (gray[y * w + x] > t) { rows[y]++; cols[x]++; }
  // First pass: rough extents, then measure columns only inside those rows (ignores bright clutter elsewhere).
  const ext = (arr, n, frac) => { let a = -1, b = -1; for (let i = 0; i < arr.length; i++) if (arr[i] > n * frac) { if (a < 0) a = i; b = i; } return [a, b]; };
  let [top, bottom] = ext(rows, w, 0.35); if (top < 0) return null;
  cols.fill(0); for (let y = top; y <= bottom; y++) for (let x = 0; x < w; x++) if (gray[y * w + x] > t) cols[x]++;
  const [left, right] = ext(cols, bottom - top + 1, 0.6); if (left < 0) return null;
  rows.fill(0); for (let y = 0; y < h; y++) for (let x = left; x <= right; x++) if (gray[y * w + x] > t) rows[y]++;
  [top, bottom] = ext(rows, right - left + 1, 0.6); if (top < 0) return null;
  // Fill ratio: a real check is a solid bright rectangle.
  let inside = 0, glare = 0, bsum = 0; for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) { const v = gray[y * w + x]; if (v > t) { inside++; bsum += v; if (v >= 250) glare++; } }
  const area = (right - left + 1) * (bottom - top + 1); const fill = inside / area;
  // Keystone: a tilted phone makes one end of the check taller than the other.
  const colH = (x0, x1) => { let a = -1, b = -1; for (let y = 0; y < h; y++) { let n = 0; for (let x = x0; x <= x1; x++) if (gray[y * w + x] > t) n++; if (n > (x1 - x0 + 1) * 0.6) { if (a < 0) a = y; b = y; } } return a < 0 ? 0 : b - a + 1; };
  const strip = Math.max(2, Math.round((right - left) * 0.08));
  const hl = colH(left + 1, left + strip), hr = colH(right - strip, right - 1);
  const keystone = Math.max(hl, hr) ? Math.abs(hl - hr) / Math.max(hl, hr) : 0;
  // Sharpness: mean gradient inside the check (printing and lines give strong edges when focused).
  let g = 0, n = 0;
  for (let y = top + 2; y < bottom - 2; y += 2) for (let x = left + 2; x < right - 2; x += 2) { const i = y * w + x; g += Math.abs(gray[i + 1] - gray[i - 1]) + Math.abs(gray[i + w] - gray[i - w]); n++; }
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1, contrast, fill, sharp: n ? g / n : 0, bright: inside ? bsum / inside : 0, glare: inside ? glare / inside : 0, keystone };
}

export async function openCheckCamera({ aspect = 8.5 / 3.5, onCapture }) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-camera');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  } catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'denied' : 'no-camera'); }

  const bg = document.createElement('div'); bg.className = 'cam-bg'; bg.setAttribute('role', 'dialog'); bg.setAttribute('aria-label', 'Scan a check with the camera');
  bg.innerHTML = `<video playsinline muted autoplay></video>
    <div class="cam-shade"><div class="cam-frame"><i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i><div class="cam-ring"><i></i></div></div></div>
    <div class="cam-top"><button class="cam-btn" data-x aria-label="Close camera">${ic('x')}</button><div class="cam-msg" aria-live="polite">Starting camera…</div><button class="cam-btn" data-torch aria-label="Flashlight" hidden>${ic('flashlight')}</button></div>
    <div class="cam-bottom"><div class="cam-tip">Front of the check, flat on a dark surface. It takes the picture by itself.</div>
      <div class="cam-row"><label class="cam-auto"><input type="checkbox" checked data-auto> Auto-capture</label><button class="cam-shutter" data-shoot aria-label="Take picture"></button><span class="cam-auto" style="visibility:hidden">Auto-capture</span></div></div>
    <div class="cam-flash"></div>`;
  document.body.appendChild(bg); icons();
  const video = bg.querySelector('video'), frame = bg.querySelector('.cam-frame'), msg = bg.querySelector('.cam-msg'), ring = bg.querySelector('.cam-ring i');
  video.srcObject = stream; await video.play().catch(() => {});
  const track = stream.getVideoTracks()[0];
  try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) {}
  const caps = track.getCapabilities?.() || {};
  let torch = false; const tb = bg.querySelector('[data-torch]');
  if (caps.torch) { tb.hidden = false; tb.onclick = async () => { torch = !torch; try { await track.applyConstraints({ advanced: [{ torch }] }); tb.classList.toggle('on', torch); } catch (e) {} }; }

  // Guide frame sized to the check's shape, as large as fits the screen.
  const layout = () => {
    const W = window.innerWidth, H = window.innerHeight; const maxW = W * 0.9, maxH = H * 0.62;
    let fw = maxW, fh = fw / aspect; if (fh > maxH) { fh = maxH; fw = fh * aspect; }
    Object.assign(frame.style, { width: fw + 'px', height: fh + 'px' });
    bg.classList.toggle('portrait', H > W);
  };
  layout(); window.addEventListener('resize', layout);

  // Map the on-screen guide to video pixels (video uses object-fit: cover).
  const guideInVideo = () => {
    const vw = video.videoWidth, vh = video.videoHeight; if (!vw) return null;
    const r = video.getBoundingClientRect(), f = frame.getBoundingClientRect();
    const s = Math.max(r.width / vw, r.height / vh); const ox = (r.width - vw * s) / 2, oy = (r.height - vh * s) / 2;
    return { x: (f.left - r.left - ox) / s, y: (f.top - r.top - oy) / s, w: f.width / s, h: f.height / s, vw, vh };
  };

  const small = document.createElement('canvas'); const sg = small.getContext('2d', { willReadFrequently: true });
  let stable = 0, last = null, done = false, timer = null, bestSharp = 0, auto = true;
  const NEED = 9; // ~1 second of steady frames
  const say = (t, state = '') => { msg.textContent = t; bg.dataset.state = state; };
  bg.querySelector('[data-auto]').onchange = (e) => { auto = e.target.checked; stable = 0; };

  const close = () => { done = true; clearTimeout(timer); window.removeEventListener('resize', layout); stream.getTracks().forEach((t) => t.stop()); bg.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  bg.querySelector('[data-x]').onclick = close;

  const capture = (box) => {
    if (done) return; done = true;
    const G = guideInVideo(); const vw = video.videoWidth, vh = video.videoHeight;
    // Crop: detected check (with a little dark margin so later straightening can find the edges), else the guide.
    let r = box || { x: G.x, y: G.y, w: G.w, h: G.h };
    const m = 0.05; r = { x: r.x - r.w * m, y: r.y - r.h * m * aspect, w: r.w * (1 + 2 * m), h: r.h * (1 + 2 * m * aspect) };
    const x = clampN(Math.round(r.x), 0, vw - 1), y = clampN(Math.round(r.y), 0, vh - 1), w = clampN(Math.round(r.w), 1, vw - x), h = clampN(Math.round(r.h), 1, vh - y);
    const out = document.createElement('canvas'); const k = Math.min(1, 2400 / w); out.width = Math.round(w * k); out.height = Math.round(h * k);
    out.getContext('2d', { willReadFrequently: true }).drawImage(video, x, y, w, h, 0, 0, out.width, out.height);
    bg.classList.add('shot'); navigator.vibrate?.(40);
    const url = out.toDataURL('image/jpeg', 0.9);
    setTimeout(() => { close(); onCapture(url, { width: out.width, height: out.height, auto: !!box }); }, 260);
  };
  bg.querySelector('[data-shoot]').onclick = () => { const G = guideInVideo(); if (G) capture(lastBox()); };
  let lastFound = null; const lastBox = () => lastFound;

  const tick = () => {
    if (done) return;
    const G = guideInVideo();
    if (!G || video.readyState < 2) { timer = setTimeout(tick, 150); return; }
    // Analyse the guide plus a 20% margin so we can tell "too close" from "just right".
    const mx = G.w * 0.2, my = G.h * 0.2;
    const ax = clampN(G.x - mx, 0, G.vw), ay = clampN(G.y - my, 0, G.vh), aw = clampN(G.w + 2 * mx, 1, G.vw - ax), ah = clampN(G.h + 2 * my, 1, G.vh - ay);
    const SW = 220, sc = SW / aw; small.width = SW; small.height = Math.max(1, Math.round(ah * sc));
    sg.drawImage(video, ax, ay, aw, ah, 0, 0, small.width, small.height);
    const d = sg.getImageData(0, 0, small.width, small.height).data; const gray = new Uint8Array(small.width * small.height);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) gray[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    const f = findCheck(gray, small.width, small.height);
    let ok = false;
    if (!f || f.contrast < 35 || f.fill < 0.75) { say('Place the check on a dark, plain surface', 'search'); lastFound = null; }
    else {
      // Back to video pixels.
      const b = { x: ax + f.x / sc, y: ay + f.y / sc, w: f.w / sc, h: f.h / sc };
      const cover = b.w / G.w, ar = b.w / b.h, off = Math.hypot((b.x + b.w / 2) - (G.x + G.w / 2), (b.y + b.h / 2) - (G.y + G.h / 2)) / G.w;
      const touches = f.x <= 1 || f.y <= 1 || f.x + f.w >= small.width - 1 || f.y + f.h >= small.height - 1;
      lastFound = b;
      if (touches || cover > 1.12) say('Move the phone back a little', 'adjust');
      else if (cover < 0.72) say('Move closer to the check', 'adjust');
      else if (Math.abs(ar / aspect - 1) > 0.22 || f.keystone > 0.09) say('Hold the phone flat, straight above the check', 'adjust');
      else if (off > 0.09) say('Center the check in the frame', 'adjust');
      else if (f.bright < 95) say(caps.torch && !torch ? 'Too dark — tap the flashlight or add light' : 'Too dark — find more light', 'adjust');
      else if (f.glare > 0.06 && f.glare < 0.55) say(torch ? 'Glare — turn off the flashlight' : 'Glare — tilt slightly away from the light', 'adjust');
      else {
        const moved = last ? Math.max(Math.abs(b.x - last.x), Math.abs(b.y - last.y), Math.abs(b.w - last.w)) / G.w : 1;
        bestSharp = Math.max(bestSharp * 0.995, f.sharp);
        if (moved < 0.015 && f.sharp >= bestSharp * 0.8) { stable++; ok = true; } else stable = Math.max(0, stable - 2);
        say(stable >= NEED ? 'Got it' : auto ? 'Hold steady…' : 'Looks good — tap the button', 'good');
      }
      last = b;
    }
    if (!ok) stable = Math.max(0, stable - 1);
    ring.style.setProperty('--p', Math.min(1, stable / NEED));
    if (auto && stable >= NEED && lastFound) return capture(lastFound);
    timer = setTimeout(tick, 110);
  };
  video.onloadedmetadata = () => { layout(); };
  say('Place the check on a dark, plain surface', 'search');
  timer = setTimeout(tick, 400);
  return close;
}

export function cameraErrorToast(err) {
  if (err?.message === 'denied') toast('Camera permission is off. Allow camera access for CheckForge in your phone settings, or upload a photo instead.');
  else toast('Live camera isn\'t available here, so the regular camera will open instead.');
}
