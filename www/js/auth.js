// Sign-in + secure API calls. Web (same server): HttpOnly session cookie. Phone apps: bearer token in Capacitor Preferences.
import { API } from './state.js';

const Pref = () => window.Capacitor?.Plugins?.Preferences;
const isNative = () => !!window.Capacitor?.isNativePlatform?.();
let token = null;
export const AUTH = { mode: 'none', email: null };

export async function loadToken() { const P = Pref(); if (P && isNative()) token = (await P.get({ key: 'checkforge.token' }))?.value || null; }
async function saveToken(t) { token = t; const P = Pref(); if (P && isNative()) { if (t) await P.set({ key: 'checkforge.token', value: t }); else await P.remove({ key: 'checkforge.token' }); } }

export function apiFetch(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  return fetch(API.base + path, { ...opts, headers, credentials: API.base ? 'omit' : 'same-origin' }).then((r) => {
    if (r.status === 401 && AUTH.mode === 'required' && !path.startsWith('/api/auth') && !path.startsWith('/api/me')) window.dispatchEvent(new CustomEvent('cf-signed-out'));
    return r;
  });
}

// Works out whether a server is reachable and whether it needs sign-in.
export async function detectServer() {
  const placeholder = !API.base ? false : API.base.indexOf('__') === 0;
  if (placeholder) { API.base = ''; API.remote = false; return; }
  if (!API.base && (isNative() || !/^https?:/.test(location.protocol))) { API.remote = false; return; }
  try {
    await loadToken();
    const r = await apiFetch('/api/me');
    const j = await r.json().catch(() => ({}));
    if (!j.mode) { API.remote = false; return; }
    API.remote = true; AUTH.mode = j.mode; AUTH.email = j.email || null;
    AUTH.signedIn = j.mode !== 'required' || !!j.signedIn;
  } catch (e) { API.remote = false; }
}

export async function authRequest(kind, email, password) {
  const r = await apiFetch('/api/auth/' + kind, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Try again.');
  await saveToken(isNative() || API.base ? j.token : null);
  AUTH.email = j.email; AUTH.signedIn = true;
  return j;
}
export async function signOut() { try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch (e) {} await saveToken(null); AUTH.signedIn = false; AUTH.email = null; const P = Pref(); if (P) await P.remove({ key: 'checkforge.workspace' }); }
export async function deleteAccount() { const r = await apiFetch('/api/account', { method: 'DELETE' }); if (!r.ok) throw new Error('Could not delete the account. Try again.'); await signOut(); }
