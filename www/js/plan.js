// Free vs Pro: plan status from the server, feature limits, upgrade prompts, ads and in-app purchases.
import { S, API, checkingAccounts } from './state.js';
import { apiFetch } from './auth.js';
import { esc } from './util.js';
import { ic, modal, toast } from './ui.js';

const isNative = () => !!window.Capacitor?.isNativePlatform?.();
const plugin = (name) => { try { return window.Capacitor?.registerPlugin?.(name) || window.Capacitor?.Plugins?.[name] || null; } catch (e) { return null; } };

export const PLAN = {
  plan: 'free', source: null, interval: null, expiresAt: null, willRenew: null, aiUsed: 0, testMode: false, stripe: false, play: null, loaded: false,
  limits: { checkingAccounts: 1, checksPerMonth: 20, customDesigns: 3, aiQuestionsPerMonth: 5 },
  prices: { monthly: { amount: 9.99, label: '$9.99' }, yearly: { amount: 79.99, label: '$79.99' } },
};
// Plan tiers from lowest to highest. To launch a higher top tier, add its id here and in server.py (TIERS),
// then list its features in FEATURE_TIER. 'owner' (your private owner code) outranks every tier, including future ones.
export const TIERS = ['free', 'pro'];
export const FEATURE_TIER = { ach: 'pro', aicat: 'pro' };
export const tierRank = (p) => (p === 'owner' ? Infinity : Math.max(0, TIERS.indexOf(p)));
export const hasTier = (t) => tierRank(PLAN.plan) >= tierRank(t);
export const isPro = () => hasTier('pro');
export const isOwner = () => PLAN.plan === 'owner';
const listeners = new Set();
export const onPlanChange = (fn) => listeners.add(fn);
function applyPlan(j) { if (j && j.plan) { Object.assign(PLAN, j, { loaded: true }); listeners.forEach((f) => f()); syncAds(); } }

export async function loadPlan() {
  if (!API.remote) { PLAN.loaded = true; return PLAN; }
  try { const r = await apiFetch('/api/plan'); if (r.ok) applyPlan(await r.json()); } catch (e) {}
  return PLAN;
}

// ---------- usage ----------
const monthStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };
export const checksThisMonth = () => S.checks.filter((c) => (c.createdAt || 0) >= monthStart()).length;
export const customDesigns = () => S.templates.filter((t) => t.custom).length;
export function usage() {
  return [
    { k: 'checks', label: 'Checks printed this month', used: checksThisMonth(), max: PLAN.limits.checksPerMonth },
    { k: 'accounts', label: 'Checking accounts', used: checkingAccounts().length, max: PLAN.limits.checkingAccounts },
    { k: 'designs', label: 'Custom check designs', used: customDesigns(), max: PLAN.limits.customDesigns },
    { k: 'ai', label: 'AI tax questions this month', used: PLAN.aiUsed || 0, max: PLAN.limits.aiQuestionsPerMonth },
  ];
}

const FEATURE_COPY = {
  checks: (n) => [`You've printed ${n} checks this month`, `The free plan includes ${PLAN.limits.checksPerMonth} checks a month. Pro prints unlimited checks.`],
  accounts: () => ['Add more checking accounts with Pro', `The free plan includes ${PLAN.limits.checkingAccounts} checking account. Pro lets you run every business and bank account in one place.`],
  designs: () => ['Save more custom designs with Pro', `The free plan includes ${PLAN.limits.customDesigns} custom or scanned check designs. Pro is unlimited.`],
  ach: () => ['ACH payments are a Pro feature', 'Pay vendors and collect from customers bank to bank, with Nacha files, prenotes and fraud checks.'],
  ai: () => ['You\'ve used this month\'s free AI questions', `The free plan includes ${PLAN.limits.aiQuestionsPerMonth} AI tax questions a month. Pro gives you unlimited answers.`],
  aicat: () => ['AI auto-categorizing is a Pro feature', 'Pro sorts your transactions into Schedule C categories in one click.'],
};

// Returns true if the action is allowed; otherwise shows the upgrade prompt.
export function allow(feature) {
  if (FEATURE_TIER[feature] && hasTier(FEATURE_TIER[feature])) return true;
  if (isPro()) return true;
  const L = PLAN.limits;
  const ok = { checks: checksThisMonth() < L.checksPerMonth, accounts: checkingAccounts().length < L.checkingAccounts, designs: customDesigns() < L.customDesigns,
    ach: false, ai: (PLAN.aiUsed || 0) < L.aiQuestionsPerMonth, aicat: false }[feature];
  if (ok) return true;
  upgradePrompt(feature);
  return false;
}
export function upgradePrompt(feature) {
  const [title, text] = (FEATURE_COPY[feature] || FEATURE_COPY.ach)(checksThisMonth());
  modal({ title, body: `<div class="stack"><p>${esc(text)}</p><div class="pro-mini">${ic('sparkles')}<div><strong>CheckForge Pro</strong><div class="small muted">No ads · unlimited checks, accounts and designs · ACH · unlimited AI tax help</div></div>
    <div class="pro-mini-price">${PLAN.prices.monthly.label}<small>/mo</small></div></div></div>`,
    foot: '<button class="btn" data-close>Not now</button><button class="btn primary" id="upGo">See Pro plans</button>',
    onMount: (m, close) => { m.querySelector('#upGo').onclick = () => { close(); document.querySelectorAll('.modal-bg').forEach((x) => x.remove()); window.cfGo('pro'); }; } });
}
export function noteAiUsed(n) { if (typeof n === 'number') { PLAN.aiUsed = n; listeners.forEach((f) => f()); } }

// ---------- purchasing ----------
export async function buyPro(interval) {
  if (!API.remote) return toast('Connect to the CheckForge server to upgrade');
  if (isNative()) return buyOnPlay(interval);
  if (PLAN.stripe) {
    const r = await apiFetch('/api/billing/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ interval }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.url) throw new Error(j.error || 'Checkout is unavailable right now.');
    (window.top || window).location.href = j.url; return;
  }
  if (PLAN.testMode) return setTestPlan('pro', interval);
  throw new Error('Payments aren\'t connected yet.');
}
export async function setTestPlan(plan, interval = 'monthly') {
  const r = await apiFetch('/api/billing/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan, interval }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not change plan.');
  applyPlan(j);
}
async function verifyPlay(purchaseToken, productId) {
  const r = await apiFetch('/api/billing/google', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ purchaseToken, productId }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not verify the purchase.');
  applyPlan(j);
}
async function buyOnPlay(interval) {
  const NP = plugin('NativePurchases'); if (!NP) throw new Error('Google Play Billing is unavailable on this device.');
  const play = PLAN.play || { productId: 'checkforge_pro', plans: { monthly: 'monthly', yearly: 'yearly' } };
  if (PLAN.testMode && !PLAN.stripe && !(await NP.isBillingSupported().catch(() => ({}))).isBillingSupported) return setTestPlan('pro', interval);
  const tx = await NP.purchaseProduct({ productIdentifier: play.productId, planIdentifier: play.plans[interval], productType: 'subs', appAccountToken: play.accountId });
  if (!tx?.purchaseToken) throw new Error('The purchase did not complete.');
  await verifyPlay(tx.purchaseToken, play.productId);
}
export async function restorePurchases() {
  const NP = plugin('NativePurchases'); if (!NP) throw new Error('Restore works in the Android app.');
  const { purchases = [] } = await NP.getPurchases({ productType: 'subs' });
  const p = purchases.find((x) => x.purchaseToken && (x.productIdentifier || '').includes(PLAN.play?.productId || 'checkforge_pro')) || purchases.find((x) => x.purchaseToken);
  if (!p) throw new Error('No CheckForge Pro subscription found on this Google account.');
  await verifyPlay(p.purchaseToken, p.productIdentifier);
}
export async function ownerUnlock(code) {
  if (!API.remote) throw new Error('Connect to the CheckForge server first.');
  const r = await apiFetch('/api/plan/owner', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not check the code.');
  applyPlan(j);
}
export async function ownerOff() {
  const r = await apiFetch('/api/plan/owner', { method: 'DELETE' });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not change plan.');
  applyPlan(j);
}
export async function manageSubscription() {
  if (PLAN.source === 'owner') return ownerOff();
  if (PLAN.source === 'google') { const NP = plugin('NativePurchases'); if (NP && isNative()) return NP.manageSubscriptions(); window.open('https://play.google.com/store/account/subscriptions', '_blank', 'noopener'); return; }
  if (PLAN.source === 'stripe') { const r = await apiFetch('/api/billing/portal', { method: 'POST' }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not open billing.'); (window.top || window).location.href = j.url; return; }
  if (PLAN.source === 'test') return setTestPlan('free');
}

// ---------- ads (free plan only) ----------
// Ads never appear on screens where a mis-tap matters: writing/printing checks, ACH, the designer, scanning, printer setup or the AI chat.
const AD_ROUTES = new Set(['dashboard', 'register', 'templates', 'transactions', 'invoices', 'contacts', 'reports', 'tax', 'accounts', 'data', 'about']);
let currentRoute = 'dashboard', bannerUp = false, adsReady = null;
const ADS = () => window.CF_ADS || {};

async function initNativeAds() {
  const AdMob = plugin('AdMob'); if (!AdMob) return null;
  try {
    await AdMob.initialize({ initializeForTesting: !!ADS().testing });
    const info = await AdMob.requestConsentInfo().catch(() => null); // Google UMP consent (EU/UK/CH and US state privacy laws)
    if (info && info.isConsentFormAvailable && info.status === 'REQUIRED') await AdMob.showConsentForm().catch(() => {});
    return AdMob;
  } catch (e) { return null; }
}
async function syncNativeBanner() {
  if (!isNative()) return;
  const want = !isPro() && PLAN.loaded && AD_ROUTES.has(currentRoute);
  adsReady = adsReady || initNativeAds();
  const AdMob = await adsReady; if (!AdMob) return;
  try {
    if (want && !bannerUp) {
      if (bannerUp === null) await AdMob.resumeBanner();
      else await AdMob.showBanner({ adId: ADS().androidBannerId, adSize: 'ADAPTIVE_BANNER', position: 'BOTTOM_CENTER', margin: 0, isTesting: !!ADS().testing });
      bannerUp = true; document.body.classList.add('has-native-ad');
    } else if (!want && bannerUp) {
      if (isPro()) { await AdMob.removeBanner(); bannerUp = false; } else { await AdMob.hideBanner(); bannerUp = null; }
      document.body.classList.remove('has-native-ad');
    }
  } catch (e) {}
}
function syncAds() { syncNativeBanner(); document.querySelectorAll('.ad-slot').forEach((el) => { if (isPro()) el.remove(); }); }
let adsenseLoaded = false;
// Web: an inline ad block at the bottom of the page. Uses Google AdSense once CF_ADS.adsenseClient is set; until then a CheckForge Pro promo fills the slot.
export function adSlot(route) {
  currentRoute = route; syncNativeBanner();
  if (isPro() || !PLAN.loaded || !AD_ROUTES.has(route) || isNative()) return '';
  const a = ADS();
  if (a.adsenseClient && a.adsenseSlot) {
    if (!adsenseLoaded) { adsenseLoaded = true; const s = document.createElement('script'); s.async = true; s.crossOrigin = 'anonymous'; s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(a.adsenseClient)}`; document.head.appendChild(s); }
    setTimeout(() => { try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {} }, 50);
    return `<aside class="ad-slot" aria-label="Advertisement"><div class="ad-label">Advertisement</div><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(a.adsenseClient)}" data-ad-slot="${esc(a.adsenseSlot)}" data-ad-format="auto" data-full-width-responsive="true"></ins><button class="ad-remove" data-go-pro>Remove ads</button></aside>`;
  }
  return `<aside class="ad-slot house" aria-label="Advertisement"><div class="ad-label">Ad</div><div class="ad-house">${ic('sparkles')}<div><strong>Go ad-free with CheckForge Pro</strong><div class="small">Unlimited checks, ACH payments and AI tax help. ${PLAN.prices.monthly.label}/month or ${PLAN.prices.yearly.label}/year.</div></div><button class="btn sm" data-go-pro>See Pro</button></div></aside>`;
}
