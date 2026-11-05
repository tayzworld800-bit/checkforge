import { esc } from './util.js';

export function icons() { try { window.lucide?.createIcons({ attrs: { 'stroke-width': 1.8 } }); } catch (e) {} }
export const ic = (name) => `<i data-lucide="${name}"></i>`;

export function toast(msg, ms = 2400) {
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), ms);
}

export function modal({ title, body, foot = '', wide = false, onMount }) {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-h"><h2>${esc(title)}</h2><button class="btn ghost icon" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="modal-b">${body}</div>${foot ? `<div class="modal-f">${foot}</div>` : ''}</div>`;
  document.body.appendChild(bg);
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
  bg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  icons();
  onMount?.(bg.querySelector('.modal'), close);
  return close;
}

export function confirmDialog(title, text, okLabel = 'Confirm', danger = false) {
  return new Promise((res) => {
    let done = false;
    const close = modal({ title, body: `<p class="muted" style="margin:0">${esc(text)}</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button>`,
      onMount: (m, c) => { m.querySelector('[data-ok]').onclick = () => { done = true; c(); res(true); }; } });
    const obs = new MutationObserver(() => { if (!document.body.contains(document.querySelector('.modal-bg')) && !done) { res(false); obs.disconnect(); } });
    obs.observe(document.body, { childList: true });
  });
}

export const opt = (v, label, sel) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(label)}</option>`;

// Bind data-k="path" inputs to an object; onChange fires after each change.
export function bindInputs(root, obj, onChange) {
  root.querySelectorAll('[data-k]').forEach((inp) => {
    const k = inp.dataset.k;
    const get = () => k.split('.').reduce((o, p) => o?.[p], obj);
    const set = (v) => { const ps = k.split('.'); let o = obj; ps.slice(0, -1).forEach((p) => { o[p] = o[p] ?? {}; o = o[p]; }); o[ps.at(-1)] = v; };
    const v = get();
    if (inp.type === 'checkbox') inp.checked = !!v; else if (v !== undefined && inp.type !== 'file') inp.value = v;
    const ev = inp.tagName === 'SELECT' || inp.type === 'checkbox' || inp.type === 'color' ? 'change' : 'input';
    inp.addEventListener(ev, () => {
      let val = inp.type === 'checkbox' ? inp.checked : inp.value;
      if (inp.dataset.type === 'num') val = val === '' ? 0 : Number(val);
      set(val); onChange?.(k, val, inp);
    });
    if (inp.type === 'color') inp.addEventListener('input', () => { set(inp.value); onChange?.(k, inp.value, inp); });
  });
}

// Very small markdown renderer for AI replies
export function md(s) {
  const lines = esc(s).split('\n'); let html = '', inList = false, ol = false;
  const inline = (t) => t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>');
  for (const raw of lines) {
    const l = raw.trim();
    const ul = /^[-*•]\s+/.test(l), num = /^\d+[.)]\s+/.test(l);
    if (ul || num) {
      if (!inList) { html += num ? '<ol>' : '<ul>'; inList = true; ol = num; }
      html += `<li>${inline(l.replace(/^([-*•]|\d+[.)])\s+/, ''))}</li>`; continue;
    }
    if (inList) { html += ol ? '</ol>' : '</ul>'; inList = false; }
    if (!l) continue;
    if (/^#{1,4}\s/.test(l)) html += `<p><strong>${inline(l.replace(/^#+\s/, ''))}</strong></p>`;
    else html += `<p>${inline(l)}</p>`;
  }
  if (inList) html += ol ? '</ol>' : '</ul>';
  return html;
}
