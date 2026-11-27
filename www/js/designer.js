import { S, emit, getTemplate, getAccount, activePrinter, FORMATS , checkingAccounts } from './state.js';
import { renderCheck, buildContext, TOKENS, MICR_PITCH } from './render.js';
import { esc, uid, clone, clamp, readFileAsDataURL, todayISO, fmtInches } from './util.js';
import { icons, ic, toast, opt, bindInputs, confirmDialog } from './ui.js';
import { FONTS } from './fonts.js';
import { logoDialog, palette, matchTemplateToPalette, processLogo } from './imagetools.js';
import { checksPDF } from './pdf.js';
import { header } from './app.js';

const KIND_ICON = { text: 'type', line: 'minus', rect: 'square', image: 'image', micr: 'hash' };
const PALETTES = [
  ['Security green', '#1f6f5c', '#1b2430', '#f3f6f1'], ['Navy', '#1d3b6e', '#13233f', '#f2f4f8'], ['Burgundy', '#7a2633', '#2a1418', '#f8f1f1'],
  ['Slate', '#4a5868', '#1e2833', '#f3f4f6'], ['Gold', '#a8792c', '#2b2215', '#faf6ec'], ['Teal', '#127a83', '#10282b', '#eef7f7'], ['Plum', '#5b3a7a', '#221730', '#f5f1f9'], ['Mono', '#555555', '#111111', '#ffffff'],
];

export function renderDesigner(v, id) {
  const tpl = getTemplate(id) || S.templates[0];
  let sel = null, zoom = 'fit', ppi = 96, snap = 1 / 32, grid = false, previewAcct = checkingAccounts().find((a) => a.defaultTemplate === tpl.id) || checkingAccounts()[tpl.format === 'personal-3up' ? 1 : 0] || checkingAccounts()[0];
  let showTokens = false;
  const hist = [clone(tpl)]; let hi = 0;
  const pushHist = () => { hist.splice(hi + 1); hist.push(clone(tpl)); if (hist.length > 80) hist.shift(); hi = hist.length - 1; tpl.updatedAt = Date.now(); emit(); };
  let histTimer = null; const pushSoon = () => { clearTimeout(histTimer); histTimer = setTimeout(pushHist, 350); };
  const restore = (snap0) => { for (const k of Object.keys(tpl)) delete tpl[k]; Object.assign(tpl, clone(snap0)); emit(); };
  const getEl = () => tpl.elements.find((e) => e.id === sel);

  v.innerHTML = header('Check designer', `Drag anything on the check. Select an element to edit every detail, or click empty space for paper, background and security options.`,
    `<button class="btn" id="dBack">${ic('arrow-left')} Designs</button><button class="btn" id="dFocus" aria-pressed="false">${ic('maximize-2')} <span>Bigger workspace</span></button><button class="btn" id="dTest">${ic('file-down')} Test PDF</button><button class="btn primary" id="dUse">${ic('pen-line')} Write with this design</button>`) + `
  <div class="zoombar">
    <div class="hstack"><input class="input" id="dName" style="width:240px" value="${esc(tpl.name)}" aria-label="Design name">
      <button class="btn sm icon" id="dUndo" aria-label="Undo">${ic('undo-2')}</button><button class="btn sm icon" id="dRedo" aria-label="Redo">${ic('redo-2')}</button>
      <div class="seg" id="dAdd">${[['text', 'Text'], ['field', 'Data field'], ['line', 'Line'], ['rect', 'Box'], ['image', 'Image'], ['logo', 'Logo']].map(([k, l]) => `<button data-add="${k}">+ ${l}</button>`).join('')}</div></div>
    <div class="hstack"><select class="input" id="dAcct" style="width:170px" aria-label="Preview account">${checkingAccounts().map((a) => opt(a.id, 'Preview: ' + a.label, previewAcct.id)).join('')}</select>
      <label class="check-inline small"><input type="checkbox" id="dTok"> Show tokens</label><label class="check-inline small"><input type="checkbox" id="dGrid"> Grid</label>
      <select class="input" id="dSnap" style="width:110px" aria-label="Snap">${opt(1 / 16, 'Snap 1/16"', snap)}${opt(1 / 32, 'Snap 1/32"', snap)}${opt(1 / 64, 'Snap 1/64"', snap)}${opt(0, 'No snap', snap)}</select>
      <div class="seg" id="dZoom"><button data-z="fit" class="on">Fit</button><button data-z="1">100%</button><button data-z="1.5">150%</button><button data-z="2">200%</button></div></div>
  </div>
  <div class="designer">
    <div class="stack" style="min-width:0"><div class="stage" id="dStage"><div class="paper" id="dPaper"><div id="dSvg" style="width:100%;height:100%"></div><div class="guide-grid" id="dGridEl" style="display:none"></div><div class="overlay" id="dOv"></div></div></div>
      <div class="hstack small muted" style="justify-content:space-between"><span id="dStatus">${tpl.w}" × ${tpl.h}" · red band = MICR clear zone (bottom 5/8")</span><span>Arrows nudge · Shift = ×4 · Del removes · Ctrl+D duplicates</span></div></div>
    <div class="dside">
      <div class="seg dtabs" id="dTabs" role="tablist"><button data-tab="props" class="on" role="tab">Properties</button><button data-tab="layers" role="tab">Elements <span class="xs" id="dCount"></span></button></div>
      <div class="card inspector" id="dInsp"></div>
      <div class="card layers-card" id="dLayersCard" style="display:none"><div class="layers" id="dLayers" style="padding:6px"></div></div>
    </div>
  </div>`;

  const paper = v.querySelector('#dPaper'), ov = v.querySelector('#dOv'), svgHost = v.querySelector('#dSvg'), stage = v.querySelector('#dStage');
  let boxes = {};
  const sizePaper = () => {
    ppi = zoom === 'fit' ? Math.max(40, Math.min(180, (stage.clientWidth - 44) / tpl.w)) : 96 * Number(zoom);
    paper.style.width = tpl.w * ppi + 'px'; paper.style.height = tpl.h * ppi + 'px';
    const g = v.querySelector('#dGridEl'); g.style.display = grid ? '' : 'none'; g.style.backgroundSize = `${ppi / 4}px ${ppi / 4}px`;
  };
  const ctx = () => {
    if (showTokens) { const c = buildContext(previewAcct, {}); for (const t of TOKENS) c[t] = '{' + t + '}'; return c; }
    return buildContext(previewAcct, { number: previewAcct.nextCheck, date: todayISO(), payee: 'Sample Payee Inc.', amount: 1250.0, memo: 'Invoice 1024', payeeAddress: '123 Main Street\nVista, CA 92083' });
  };
  const drawCanvas = () => {
    sizePaper();
    const r = renderCheck(tpl, ctx(), { design: true });
    boxes = r.boxes;
    svgHost.innerHTML = r.svg.replace(/width="[^"]+in" height="[^"]+in"/, 'width="100%" height="100%"');
    const minHit = matchMedia('(pointer: coarse)').matches ? 30 : 18;
    const area = (e) => boxes[e.id].w * boxes[e.id].h;
    // Larger elements go underneath so small ones (lines, labels) stay easy to grab; selected element always on top.
    const vis = tpl.elements.filter((e) => e.visible && boxes[e.id]).sort((a, b) => (a.id === sel) - (b.id === sel) || area(b) - area(a));
    ov.innerHTML = vis.map((e) => {
      const b = boxes[e.id];
      const w = b.w * ppi, h = b.h * ppi, W = Math.max(minHit, w), H = Math.max(minHit, h);
      return `<div class="ov-box ${e.id === sel ? 'sel' : ''} ${e.locked ? 'locked' : ''}" data-id="${e.id}" title="${esc(e.name)}" style="left:${b.x * ppi - (W - w) / 2}px;top:${b.y * ppi - (H - h) / 2}px;width:${W}px;height:${H}px">${e.id === sel ? `<span class="ov-tag">${esc(e.name)}</span>${!e.locked && e.kind !== 'micr' ? '<span class="ov-handle" data-h="1"></span>' : ''}` : ''}</div>`;
    }).join('');
  };
  const drawLayers = () => {
    v.querySelector('#dCount').textContent = tpl.elements.length;
    v.querySelector('#dLayers').innerHTML = [...tpl.elements].reverse().map((e) => `<div class="layer ${e.id === sel ? 'on' : ''} ${e.visible ? '' : 'hidden-el'}" data-l="${e.id}">${ic(KIND_ICON[e.kind] || 'square')}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.name)}</span><span class="k">${e.dataField ? 'fill-in' : e.kind}</span></div>`).join('');
    v.querySelectorAll('[data-l]').forEach((l) => (l.onclick = () => select(l.dataset.l)));
    icons();
  };
  const showTab = (t) => { v.querySelectorAll('#dTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t)); v.querySelector('#dInsp').style.display = t === 'props' ? '' : 'none'; v.querySelector('#dLayersCard').style.display = t === 'layers' ? '' : 'none'; };
  const select = (id) => { sel = id; drawCanvas(); drawLayers(); drawInspector(); if (id) showTab('props'); };
  const refresh = () => { drawCanvas(); };

  // ---------- pointer interactions ----------
  let drag = null;
  ov.addEventListener('pointerdown', (e) => {
    const box = e.target.closest('.ov-box');
    if (!box) { if (sel) select(null); return; }
    const el = tpl.elements.find((x) => x.id === box.dataset.id); if (!el) return;
    if (sel !== el.id) select(el.id);
    if (el.locked) return;
    e.preventDefault();
    drag = { el, mode: e.target.dataset.h ? 'resize' : 'move', sx: e.clientX, sy: e.clientY, ox: el.kind === 'micr' ? el.nudgeX : el.x, oy: el.kind === 'micr' ? el.nudgeY : el.y, ow: el.w, oh: el.h, moved: false };
    ov.setPointerCapture(e.pointerId);
  });
  ov.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.sx) / ppi, dy = (e.clientY - drag.sy) / ppi;
    const sn = (val) => (snap ? Math.round(val / snap) * snap : Math.round(val * 1000) / 1000);
    const el = drag.el; drag.moved = true;
    if (drag.mode === 'move') {
      if (el.kind === 'micr') { el.nudgeX = sn(drag.ox + dx); el.nudgeY = sn(drag.oy + dy); }
      else { el.x = clamp(sn(drag.ox + dx), -1, tpl.w); el.y = clamp(sn(drag.oy + dy), -1, tpl.h); }
    } else {
      el.w = Math.max(0.1, sn(drag.ow + dx));
      if (el.kind === 'rect' || el.kind === 'image') el.h = Math.max(0.05, sn(drag.oh + dy));
      if (el.kind === 'text' && !el.fit) el.size = Math.max(4, Math.round((el.size * (drag.ow + dx) / drag.ow) * 4) / 4);
    }
    drawCanvas(); updatePosFields();
  });
  const endDrag = () => { if (drag?.moved) pushHist(); drag = null; };
  ov.addEventListener('pointerup', endDrag); ov.addEventListener('pointercancel', endDrag);

  const onKey = (e) => {
    if (!v.isConnected) return;
    const tag = document.activeElement?.tagName; if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || document.querySelector('.modal-bg')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    const el = getEl(); if (!el) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(el); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(el); return; }
    const step = (snap || 1 / 64) * (e.shiftKey ? 4 : 1);
    const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (mv && !el.locked) { e.preventDefault(); if (el.kind === 'micr') { el.nudgeX = +(el.nudgeX + mv[0]).toFixed(4); el.nudgeY = +(el.nudgeY + mv[1]).toFixed(4); } else { el.x = +(el.x + mv[0]).toFixed(4); el.y = +(el.y + mv[1]).toFixed(4); } drawCanvas(); updatePosFields(); pushSoon(); }
  };
  document.addEventListener('keydown', onKey);
  const undo = () => { if (hi > 0) { hi--; restore(hist[hi]); if (!getEl()) sel = null; drawCanvas(); drawLayers(); drawInspector(); } };
  const redo = () => { if (hi < hist.length - 1) { hi++; restore(hist[hi]); drawCanvas(); drawLayers(); drawInspector(); } };
  const duplicate = (el) => { const c = clone(el); c.id = uid('el'); c.name += ' copy'; if (c.kind !== 'micr') { c.x += 0.125; c.y += 0.125; } tpl.elements.push(c); pushHist(); select(c.id); };
  const remove = (el) => { tpl.elements = tpl.elements.filter((x) => x.id !== el.id); pushHist(); select(null); };

  // ---------- inspector ----------
  const posKeys = ['x', 'y', 'w', 'h', 'nudgeX', 'nudgeY', 'size'];
  const updatePosFields = () => { const el = getEl(); if (!el) return; posKeys.forEach((k) => { const i = v.querySelector(`#dInsp [data-k="${k}"]`); if (i && document.activeElement !== i) i.value = el[k]; }); micrSpec(); };
  const micrSpec = () => {
    const el = getEl(); const box = v.querySelector('#micrSpec'); if (!el || el.kind !== 'micr' || !box) return;
    const bottom = 0.1875 - (el.nudgeY || 0); const ok = bottom >= 0.125 && bottom <= 0.25;
    box.className = 'banner ' + (ok ? 'ok' : 'bad');
    box.innerHTML = `${ic(ok ? 'circle-check' : 'triangle-alert')}<div>Character bottoms sit <strong>${fmtInches(bottom)}"</strong> above the check's bottom edge (spec: 0.125"–0.250", nominal 0.1875"). Pitch is fixed at ${MICR_PITCH}" (8 cpi), right margin ${fmtInches(5 / 16 - (el.nudgeX || 0))}".</div>`;
    icons();
  };
  const fontOpts = (cur, scriptOnly = false) => FONTS.filter((f) => !f.micr && (!scriptOnly || f.script)).map((f) => opt(f.family, f.label, cur)).join('');
  const num = (k, label, step = 0.01, extra = '') => `<label class="field"><span>${label}</span><input class="input mono" type="number" step="${step}" data-k="${k}" data-type="num" ${extra}></label>`;
  const color = (k, label) => `<label class="field"><span>${label}</span><input type="color" data-k="${k}"></label>`;
  const sec = (title, body) => `<div class="insp-sec"><h4>${title}</h4>${body}</div>`;

  function drawInspector() {
    const box = v.querySelector('#dInsp'); const el = getEl();
    if (!el) { box.innerHTML = templateInspector(); wireTemplateInspector(box); icons(); return; }
    let h = `<div class="card-h"><div class="hstack">${ic(KIND_ICON[el.kind])}<h3>${esc(el.name)}</h3></div><div class="hstack">
      <button class="btn sm icon" id="iUp" aria-label="Bring forward">${ic('arrow-up-to-line')}</button><button class="btn sm icon" id="iDown" aria-label="Send backward">${ic('arrow-down-to-line')}</button>
      <button class="btn sm icon" id="iDup" aria-label="Duplicate">${ic('copy')}</button><button class="btn sm icon danger" id="iDel" aria-label="Delete">${ic('trash-2')}</button></div></div>`;
    h += sec('Element', `<label class="field"><span>Name</span><input class="input" data-k="name"></label>
      ${el.kind === 'micr' ? `<div class="row2">${num('nudgeX', 'Shift X (in)', 0.0156)}${num('nudgeY', 'Shift Y (in)', 0.0156)}</div>` : `<div class="row2">${num('x', 'X (in)', 0.0156)}${num('y', 'Y (in)', 0.0156)}</div><div class="row2">${num('w', 'Width (in)', 0.0156)}${el.kind === 'rect' || el.kind === 'image' ? num('h', 'Height (in)', 0.0156) : num('rotate', 'Rotate (°)', 1)}</div>`}
      <div class="hstack"><label class="check-inline"><input type="checkbox" data-k="visible"> Visible</label><label class="check-inline"><input type="checkbox" data-k="locked"> Locked</label><label class="check-inline"><input type="checkbox" data-k="printable"> Prints</label></div>
      <label class="check-inline"><input type="checkbox" data-k="dataField"> Fill-in field (prints on pre-printed stock)</label>
      ${num('opacity', 'Opacity (0–1)', 0.05, 'min="0" max="1"')}`);
    if (el.kind === 'text') {
      h += sec('Text', `<label class="field"><span>Content — use {tokens} for live data</span><textarea class="input" rows="3" data-k="text"></textarea></label>
        <label class="field"><span>Insert token</span><select class="input" id="iTok">${opt('', 'Choose…')}${TOKENS.map((t) => opt(t, '{' + t + '}')).join('')}</select></label>`);
      h += sec('Typography', `<label class="field"><span>Font</span><select class="input" data-k="font">${fontOpts(el.font)}</select></label>
        <div class="row2">${num('size', 'Size (pt)', 0.25)}${color('color', 'Color')}</div>
        <div class="hstack"><label class="check-inline"><input type="checkbox" data-k="bold"> Bold</label><label class="check-inline"><input type="checkbox" data-k="italic"> Italic</label><label class="check-inline"><input type="checkbox" data-k="upper"> ALL CAPS</label></div>
        <label class="field"><span>Alignment</span><select class="input" data-k="align">${opt('left', 'Left', el.align)}${opt('center', 'Center', el.align)}${opt('right', 'Right', el.align)}</select></label>
        <div class="row2">${num('lineHeight', 'Line height', 0.05)}${num('letterSpacing', 'Letter spacing (pt)', 0.1)}</div>
        <label class="check-inline"><input type="checkbox" data-k="fit"> Shrink to fit width</label>
        <label class="field"><span>Fill remaining space (fraud protection)</span><select class="input" data-k="fill">${opt('none', 'None', el.fill)}${opt('stars', '******', el.fill)}${opt('dash', '------', el.fill)}${opt('tilde', '~~~~~~', el.fill)}</select></label>`);
    }
    if (el.kind === 'line') h += sec('Line', `<div class="row2">${color('stroke', 'Color')}${num('strokeWidth', 'Weight (pt)', 0.1)}</div>
      <label class="field"><span>Style</span><select class="input" data-k="dash">${opt('solid', 'Solid', el.dash)}${opt('dashed', 'Dashed', el.dash)}${opt('dotted', 'Dotted', el.dash)}</select></label>
      <label class="field"><span>Microprint text (replaces the line with tiny text)</span><input class="input" data-k="microText" placeholder="e.g. AUTHORIZEDSIGNATURE"></label>${color('microColor', 'Microprint color')}`);
    if (el.kind === 'rect') h += sec('Box', `<div class="row2">${color('stroke', 'Border color')}${num('strokeWidth', 'Border (pt)', 0.1)}</div><div class="row2">${color('fillColor', 'Fill')}${num('fillOpacity', 'Fill opacity', 0.05)}</div>
      <div class="row2">${num('radius', 'Corner radius (in)', 0.01)}<label class="field"><span>Style</span><select class="input" data-k="dash">${opt('solid', 'Solid', el.dash)}${opt('dashed', 'Dashed', el.dash)}</select></label></div>
      <p class="hint">Tip: a white box with no border masks old printing on a scanned template.</p>`);
    if (el.kind === 'image') h += sec('Image', `<label class="field"><span>Source</span><select class="input" id="iSrc">${opt('account.logo', 'Account logo', el.src)}${opt('account.signature', 'Account signature', el.src)}${opt('custom', 'Custom image', el.src.startsWith('data:') ? 'custom' : el.src)}</select></label>
      <div class="hstack"><label class="btn sm">${ic('upload')} Upload image<input type="file" accept="image/*" hidden id="iFile"></label>${el.src === 'account.logo' ? `<button class="btn sm" id="iLogo">${ic('wand-sparkles')} Upload & match logo</button>` : ''}</div>
      <label class="field"><span>Fit</span><select class="input" data-k="fitMode">${opt('contain', 'Fit inside', el.fitMode)}${opt('cover', 'Fill & crop', el.fitMode)}${opt('stretch', 'Stretch', el.fitMode)}</select></label>
      <label class="field"><span>Horizontal alignment</span><select class="input" data-k="alignH">${opt('center', 'Center', el.alignH || 'center')}${opt('left', 'Left', el.alignH)}${opt('right', 'Right', el.alignH)}</select></label>`);
    if (el.kind === 'micr') h += sec('MICR line (E-13B)', `<label class="field"><span>Layout</span><select class="input" data-k="layout">${opt('business', 'Business: ⑈check#⑈ ⑆routing⑆ account⑈', el.layout)}${opt('personal', 'Personal: ⑆routing⑆ account⑈ check#', el.layout)}${opt('custom', 'Custom string', el.layout)}</select></label>
      ${num('checkDigits', 'Check number digits (zero-padded)', 1, 'min="0" max="10"')}
      <label class="field"><span>Custom string (A=⑆ transit, C=⑈ on-us, D=⑉ dash, B=⑇ amount)</span><input class="input mono" data-k="custom" placeholder="C001043C A122000247A 004417820193C"></label>
      ${color('color', 'Color (use black for MICR toner)')}<div id="micrSpec" class="banner"></div>`);
    box.innerHTML = h;
    bindInputs(box, el, (k) => { if (k === 'name') drawLayers(); refresh(); pushSoon(); if (k === 'nudgeY') micrSpec(); });
    box.querySelector('#iTok')?.addEventListener('change', (e) => { if (!e.target.value) return; el.text = (el.text || '') + '{' + e.target.value + '}'; box.querySelector('[data-k="text"]').value = el.text; e.target.value = ''; refresh(); pushSoon(); });
    box.querySelector('#iSrc')?.addEventListener('change', (e) => { if (e.target.value !== 'custom') el.src = e.target.value; refresh(); pushHist(); drawInspector(); });
    box.querySelector('#iFile')?.addEventListener('change', async (e) => { const f = e.target.files[0]; if (!f) return; el.src = await processLogo(await readFileAsDataURL(f), { removeBg: false }); refresh(); pushHist(); drawInspector(); });
    box.querySelector('#iLogo')?.addEventListener('click', () => logoFlow());
    box.querySelector('#iUp').onclick = () => { const i = tpl.elements.indexOf(el); if (i < tpl.elements.length - 1) { tpl.elements.splice(i, 1); tpl.elements.splice(i + 1, 0, el); pushHist(); drawCanvas(); drawLayers(); } };
    box.querySelector('#iDown').onclick = () => { const i = tpl.elements.indexOf(el); if (i > 0) { tpl.elements.splice(i, 1); tpl.elements.splice(i - 1, 0, el); pushHist(); drawCanvas(); drawLayers(); } };
    box.querySelector('#iDup').onclick = () => duplicate(el);
    box.querySelector('#iDel').onclick = () => remove(el);
    micrSpec(); icons();
  }

  function templateInspector() {
    const b = tpl.background, bd = tpl.border, wm = tpl.watermark;
    return `<div class="card-h"><h3>Paper & security</h3><span class="xs muted">Nothing selected</span></div>` +
      sec('Size & sheet', `<label class="field"><span>Format</span><select class="input" id="tFmt">${Object.entries(FORMATS).map(([k, f]) => opt(k, f.label, tpl.format)).join('')}</select></label>
        <div class="row2">${num('w', 'Check width (in)', 0.0625)}${num('h', 'Check height (in)', 0.0625)}</div>
        <div class="lbl">Check positions on the sheet (inches from top-left)</div>
        ${(tpl.slots || []).map((s, i) => `<div class="row3"><span class="small" style="align-self:center">${esc(s.label)}</span>${num(`slots.${i}.x`, 'X', 0.0625)}${num(`slots.${i}.y`, 'Y', 0.0625)}</div>`).join('')}
        ${tpl.format === 'biz-voucher' ? `<label class="check-inline"><input type="checkbox" data-k="stub.enabled"> Print voucher stubs</label>` : ''}
        <label class="check-inline"><input type="checkbox" data-k="preprinted"> Pre-printed stock — print fill-in fields only</label>`) +
      sec('Logo', `<button class="btn sm" id="tLogo">${ic('wand-sparkles')} Upload & match logo</button><p class="hint">Removes the background, places it in the logo slot and recolors the check to match.</p>`) +
      sec('Color theme', `<div class="swatches">${PALETTES.map(([n, a, ink, bg], i) => `<button class="swatch" data-pal="${i}" title="${n}" aria-label="${n}" style="background:linear-gradient(135deg,${a} 50%,${bg} 50%)"></button>`).join('')}</div>`) +
      sec('Background', `<div class="row2">${color('background.color', 'Paper color')}<label class="field"><span>Pattern</span><select class="input" data-k="background.pattern">${['none', 'guilloche', 'waves', 'crosshatch', 'dots', 'ledger', 'microprint', 'gradient'].map((p) => opt(p, p[0].toUpperCase() + p.slice(1), b.pattern)).join('')}</select></label></div>
        <div class="row2">${color('background.patternColor', 'Pattern color')}${num('background.patternOpacity', 'Pattern strength', 0.02, 'min="0" max="1"')}</div>
        <label class="field"><span>Microprint text</span><input class="input" data-k="background.microprintText" placeholder="ORIGINALDOCUMENT"></label>
        <div class="hstack"><label class="btn sm">${ic('image-up')} Background image<input type="file" accept="image/*" hidden id="tBg"></label>${b.image ? `<button class="btn sm danger" id="tBgRm">Remove</button>` : ''}</div>
        ${b.image ? `<div class="row2">${num('background.imageOpacity', 'Image opacity', 0.05, 'min="0" max="1"')}<label class="field"><span>Fit</span><select class="input" data-k="background.imageFit">${opt('stretch', 'Stretch', b.imageFit)}${opt('cover', 'Fill & crop', b.imageFit)}${opt('contain', 'Fit inside', b.imageFit)}</select></label></div>
        <label class="check-inline"><input type="checkbox" data-k="background.imageGuideOnly"> Alignment guide only (don't print the image)</label>` : ''}`) +
      sec('Border', `<label class="field"><span>Style</span><select class="input" data-k="border.style">${['none', 'solid', 'double', 'dashed', 'wavy', 'microprint'].map((p) => opt(p, p[0].toUpperCase() + p.slice(1), bd.style)).join('')}</select></label>
        <div class="row2">${color('border.color', 'Color')}${num('border.width', 'Weight (pt)', 0.1)}</div><div class="row2">${num('border.inset', 'Inset (in)', 0.01)}${num('border.radius', 'Corner radius (in)', 0.01)}</div>`) +
      sec('Watermark', `<label class="field"><span>Text</span><input class="input" data-k="watermark.text" placeholder="e.g. company name"></label>
        <div class="row2"><label class="field"><span>Font</span><select class="input" data-k="watermark.font">${fontOpts(wm.font)}</select></label>${color('watermark.color', 'Color')}</div>
        <div class="row3">${num('watermark.size', 'Size (pt)', 1)}${num('watermark.opacity', 'Opacity', 0.01)}${num('watermark.rotate', 'Angle', 1)}</div>
        <div class="hstack"><label class="btn sm">${ic('image-up')} Watermark image<input type="file" accept="image/*" hidden id="tWm"></label>${wm.image ? '<button class="btn sm danger" id="tWmRm">Remove</button>' : ''}</div>`);
  }
  function wireTemplateInspector(box) {
    bindInputs(box, tpl, (k) => { if (k === 'w' || k === 'h' || k === 'preprinted') v.querySelector('#dStatus').textContent = `${tpl.w}" × ${tpl.h}"`; refresh(); pushSoon(); });
    box.querySelector('#tFmt').onchange = (e) => { const f = FORMATS[e.target.value]; tpl.format = e.target.value; if (e.target.value !== 'custom') { tpl.w = f.w; tpl.h = f.h; tpl.slots = clone(f.slots); } pushHist(); drawCanvas(); drawInspector(); };
    box.querySelector('#tLogo').onclick = () => logoFlow();
    box.querySelectorAll('[data-pal]').forEach((s) => (s.onclick = () => { const [, a, ink, bg] = PALETTES[+s.dataset.pal]; matchTemplateToPalette(tpl, [{ hex: ink, lum: 0.1, sat: 0.1 }, { hex: a, lum: 0.4, sat: 0.9 }]); tpl.background.color = bg; pushHist(); drawCanvas(); drawInspector(); }));
    const up = (sel0, fn) => box.querySelector(sel0)?.addEventListener('change', async (e) => { const f = e.target.files[0]; if (!f) return; fn(await readFileAsDataURL(f)); pushHist(); drawCanvas(); drawInspector(); });
    up('#tBg', (d) => { tpl.background.image = d; });
    up('#tWm', async (d) => { tpl.watermark.image = await processLogo(d); drawCanvas(); });
    box.querySelector('#tBgRm')?.addEventListener('click', () => { tpl.background.image = ''; pushHist(); drawCanvas(); drawInspector(); });
    box.querySelector('#tWmRm')?.addEventListener('click', () => { tpl.watermark.image = ''; pushHist(); drawCanvas(); drawInspector(); });
  }
  function logoFlow() {
    logoDialog((src, pal) => {
      previewAcct.logo = src;
      let logoEl = tpl.elements.find((e) => e.kind === 'image' && e.src === 'account.logo');
      if (!logoEl) { logoEl = { id: uid('el'), name: 'Logo', kind: 'image', x: 0.3, y: 0.25, w: 0.75, h: 0.75, src: 'account.logo', fitMode: 'contain', opacity: 1, visible: true, locked: false, printable: true, dataField: false, rotate: 0 }; tpl.elements.push(logoEl); }
      if (pal) matchTemplateToPalette(tpl, pal);
      pushHist(); drawCanvas(); drawLayers(); drawInspector(); toast(pal ? `Logo added to ${previewAcct.label} and colors matched` : 'Logo added');
    }, previewAcct.logo);
  }

  // ---------- toolbar ----------
  v.querySelector('#dName').oninput = (e) => { tpl.name = e.target.value; pushSoon(); };
  v.querySelector('#dUndo').onclick = undo; v.querySelector('#dRedo').onclick = redo;
  v.querySelector('#dAcct').onchange = (e) => { previewAcct = getAccount(e.target.value); drawCanvas(); };
  v.querySelector('#dTok').onchange = (e) => { showTokens = e.target.checked; drawCanvas(); };
  v.querySelector('#dGrid').onchange = (e) => { grid = e.target.checked; drawCanvas(); };
  v.querySelector('#dSnap').onchange = (e) => { snap = Number(e.target.value); };
  v.querySelectorAll('#dTabs button').forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
  const focusBtn = v.querySelector('#dFocus');
  const setFocus = (on) => { document.body.classList.toggle('cf-focus', on); focusBtn.setAttribute('aria-pressed', String(on)); focusBtn.querySelector('span').textContent = on ? 'Show menu' : 'Bigger workspace'; drawCanvas(); };
  focusBtn.onclick = () => setFocus(!document.body.classList.contains('cf-focus'));
  v.querySelectorAll('#dZoom button').forEach((b) => (b.onclick = () => { zoom = b.dataset.z; v.querySelectorAll('#dZoom button').forEach((x) => x.classList.toggle('on', x === b)); drawCanvas(); }));
  v.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => {
    const k = b.dataset.add; const base = { id: uid('el'), opacity: 1, visible: true, locked: false, printable: true, dataField: false, rotate: 0 };
    let el;
    if (k === 'text' || k === 'field') el = { ...base, name: k === 'field' ? 'Data field' : 'Text', kind: 'text', x: 3, y: 0.5, w: 2, h: 0.2, text: k === 'field' ? '{check.memo}' : 'Your text', font: 'LibreFranklin', size: 9, bold: false, italic: false, color: '#1b2430', align: 'left', lineHeight: 1.2, letterSpacing: 0, upper: false, fit: true, fill: 'none', dataField: k === 'field' };
    if (k === 'line') el = { ...base, name: 'Line', kind: 'line', x: 3, y: 1, w: 2, h: 0, stroke: '#1b2430', strokeWidth: 0.6, dash: 'solid', microText: '', microColor: '#1b2430' };
    if (k === 'rect') el = { ...base, name: 'Box', kind: 'rect', x: 3, y: 0.6, w: 1.5, h: 0.5, stroke: '#1b2430', strokeWidth: 0.6, fillColor: '#ffffff', fillOpacity: 1, radius: 0.03, dash: 'solid' };
    if (k === 'image') el = { ...base, name: 'Image', kind: 'image', x: 3, y: 0.4, w: 1, h: 0.6, src: 'custom', fitMode: 'contain' };
    if (k === 'logo') { logoFlow(); return; }
    tpl.elements.push(el); pushHist(); select(el.id);
  }));
  v.querySelector('#dBack').onclick = () => { if (!window.cfBack?.()) window.cfGo('templates'); };
  v.querySelector('#dUse').onclick = () => { S.draft = null; const a = previewAcct; a.defaultTemplate = tpl.id; emit(); S.draft = null; window.cfGo('write'); setTimeout(() => {}, 0); };
  v.querySelector('#dTest').onclick = async () => { toast('Building test PDF…'); await checksPDF([{ tpl, ctx: ctx(), check: {}, slot: 0 }], { printer: activePrinter(), name: `${tpl.name.replace(/\W+/g, '-')}-test.pdf` }); };

  const ro = new ResizeObserver(() => drawCanvas()); ro.observe(stage);
  drawCanvas(); drawLayers(); drawInspector();
  return () => { ro.disconnect(); document.removeEventListener('keydown', onKey); document.body.classList.remove('cf-focus'); };
}
