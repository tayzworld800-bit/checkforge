#!/usr/bin/env python3
"""CheckForge backend — workspace persistence (per visitor) + AI tax assistant."""
import json
import hashlib
import hmac
import secrets
import time
import sqlite3
import os

from fastapi import FastAPI, Request, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from anthropic import Anthropic

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("DATA_DIR", HERE)  # point at a persistent disk in production
os.makedirs(DATA_DIR, exist_ok=True)
DB_PATH = os.path.join(DATA_DIR, "checkforge.db")
db = sqlite3.connect(DB_PATH, check_same_thread=False)
db.execute("CREATE TABLE IF NOT EXISTS workspaces (visitor TEXT PRIMARY KEY, data TEXT, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)")
db.execute("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE, pw TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)")
db.execute("CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT, created_at REAL)")
# Free / Pro subscriptions. owner = "user:<id>" (signed-in) or the visitor id (preview hosting).
db.execute("CREATE TABLE IF NOT EXISTS plans (owner TEXT PRIMARY KEY, plan TEXT DEFAULT 'free', source TEXT, interval TEXT, expires_at REAL, "
           "ref TEXT, customer TEXT, will_renew INTEGER DEFAULT 1, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)")
db.execute("CREATE TABLE IF NOT EXISTS usage (owner TEXT, month TEXT, ai INTEGER DEFAULT 0, PRIMARY KEY (owner, month))")
db.execute("CREATE TABLE IF NOT EXISTS purchase_tokens (token TEXT PRIMARY KEY, owner TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)")
db.commit()

# AUTH_MODE=visitor -> trust the hosting proxy's x-visitor-id header (Perplexity preview hosting).
# AUTH_MODE=required -> every request must come from a signed-in user (use this on any public host).
AUTH_MODE = os.environ.get("AUTH_MODE", "visitor")
SESSION_DAYS = 60
_fails: dict = {}

app = FastAPI()
# ALLOWED_ORIGINS: comma-separated list in production, e.g. "https://checkforge.app,https://localhost,capacitor://localhost"
ORIGINS = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["*"], allow_headers=["*"])
ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "").strip()
client = Anthropic(api_key=ANTHROPIC_API_KEY, default_headers={"anthropic-version": "2023-06-01"}) if ANTHROPIC_API_KEY else None
# Set AI_MODEL / AI_FALLBACK_MODEL to current Anthropic model ids on your host (ANTHROPIC_API_KEY is read automatically).
MODEL = os.environ.get("AI_MODEL", "claude-sonnet-5-5")
FALLBACK_MODEL = os.environ.get("AI_FALLBACK_MODEL", "claude-opus-5-5")


def _hash(pw: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return salt.hex() + "$" + h.hex()


def _check(pw: str, stored: str) -> bool:
    salt, _ = stored.split("$", 1)
    return hmac.compare_digest(_hash(pw, bytes.fromhex(salt)), stored)


def _token(req: Request) -> str | None:
    a = req.headers.get("authorization", "")
    if a.lower().startswith("bearer "):
        return a[7:].strip()
    return req.cookies.get("cf_session")


def current_user(req: Request) -> str | None:
    t = _token(req)
    if not t:
        return None
    row = db.execute("SELECT user_id, created_at FROM sessions WHERE token=?", [hashlib.sha256(t.encode()).hexdigest()]).fetchone()
    if not row or time.time() - row[1] > SESSION_DAYS * 86400:
        return None
    return row[0]


def visitor(req: Request) -> str:
    if AUTH_MODE == "required":
        uid = current_user(req)
        if not uid:
            raise HTTPException(status_code=401, detail="Sign in required")
        return "user:" + uid
    return req.headers.get("x-visitor-id") or "local-dev"


class AuthIn(BaseModel):
    email: str
    password: str


def _session_response(uid: str, email: str):
    tok = secrets.token_urlsafe(32)
    db.execute("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)", [hashlib.sha256(tok.encode()).hexdigest(), uid, time.time()])
    db.commit()
    res = JSONResponse({"ok": True, "email": email, "token": tok})
    res.set_cookie("cf_session", tok, max_age=SESSION_DAYS * 86400, httponly=True, secure=True, samesite="lax")
    return res


@app.get("/api/me")
def me(req: Request):
    if AUTH_MODE != "required":
        return {"mode": "visitor"}
    uid = current_user(req)
    if not uid:
        return {"mode": "required", "signedIn": False}
    row = db.execute("SELECT email FROM users WHERE id=?", [uid]).fetchone()
    return {"mode": "required", "signedIn": True, "email": row[0] if row else None}


@app.post("/api/auth/signup")
def signup(body: AuthIn):
    email = body.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1] or len(email) > 200:
        return JSONResponse({"error": "Enter a valid email address."}, status_code=400)
    if len(body.password) < 10:
        return JSONResponse({"error": "Use at least 10 characters for your password."}, status_code=400)
    if db.execute("SELECT 1 FROM users WHERE email=?", [email]).fetchone():
        return JSONResponse({"error": "An account with that email already exists. Sign in instead."}, status_code=409)
    uid = secrets.token_hex(12)
    db.execute("INSERT INTO users (id, email, pw) VALUES (?, ?, ?)", [uid, email, _hash(body.password)])
    db.commit()
    return _session_response(uid, email)


@app.post("/api/auth/login")
def login(body: AuthIn):
    email = body.email.strip().lower()
    f = _fails.get(email, [0, 0.0])
    if f[0] >= 5 and time.time() - f[1] < 900:
        return JSONResponse({"error": "Too many attempts. Try again in 15 minutes."}, status_code=429)
    row = db.execute("SELECT id, pw FROM users WHERE email=?", [email]).fetchone()
    if not row or not _check(body.password, row[1]):
        _fails[email] = [f[0] + 1, time.time()]
        return JSONResponse({"error": "Email or password is incorrect."}, status_code=401)
    _fails.pop(email, None)
    return _session_response(row[0], email)


@app.post("/api/auth/logout")
def logout(req: Request):
    t = _token(req)
    if t:
        db.execute("DELETE FROM sessions WHERE token=?", [hashlib.sha256(t.encode()).hexdigest()])
        db.commit()
    res = JSONResponse({"ok": True})
    res.delete_cookie("cf_session")
    return res


@app.delete("/api/account")
def delete_account(req: Request):
    """Permanently deletes the signed-in user's account and cloud workspace (or this visitor's workspace)."""
    v = visitor(req)
    db.execute("DELETE FROM workspaces WHERE visitor=?", [v])
    db.execute("DELETE FROM usage WHERE owner=?", [v])
    if v.startswith("user:"):
        uid = v[5:]
        db.execute("DELETE FROM sessions WHERE user_id=?", [uid])
        db.execute("DELETE FROM users WHERE id=?", [uid])
    db.commit()
    res = JSONResponse({"ok": True})
    res.delete_cookie("cf_session")
    return res


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/workspace")
def get_ws(req: Request):
    row = db.execute("SELECT data FROM workspaces WHERE visitor=?", [visitor(req)]).fetchone()
    if not row:
        return JSONResponse({"app": None})
    return JSONResponse(json.loads(row[0]))


@app.put("/api/workspace")
async def put_ws(req: Request):
    body = await req.body()
    if len(body) > 40_000_000:
        return JSONResponse({"error": "workspace too large"}, status_code=413)
    data = json.loads(body)
    db.execute(
        "INSERT INTO workspaces (visitor, data, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) "
        "ON CONFLICT(visitor) DO UPDATE SET data=excluded.data, updated_at=CURRENT_TIMESTAMP",
        [visitor(req), json.dumps(data)],
    )
    db.commit()
    return {"ok": True}


TAX_FACTS = """Verified 2026 US federal facts (tax year 2026):
- Form 1099-NEC / 1099-MISC reporting threshold rose from $600 to $2,000 for payments made after Dec 31, 2025 (One Big Beautiful Bill Act); inflation-indexed from 2027. Royalties stay at $10. Backup-withholding payees need a 1099 regardless of amount. Card / PayPal / Venmo payments are reported on 1099-K by the processor, not on 1099-NEC. Payments to most corporations are excluded, but attorney fees are reportable even if the law firm is incorporated (the $2,000 threshold still applies).
- 2026 Forms 1099-NEC are due to recipients and the IRS by Monday, Feb 1, 2027 (Jan 31 is a Sunday).
- Self-employment tax: 15.3% (12.4% Social Security on net SE earnings up to the $184,500 2026 wage base, plus 2.9% Medicare with no cap; 0.9% Additional Medicare above $200k single). Net SE earnings = 92.35% of net profit. Half of SE tax is an above-the-line deduction. SE tax applies when net SE earnings are $400+.
- 2026 standard mileage rate for business: 72.5 cents/mile Jan 1–Jun 30, 2026, and 76 cents/mile Jul 1–Dec 31, 2026 (IRS Announcement 2026-11).
- 2026 estimated tax (Form 1040-ES) due dates: Apr 15, 2026; Jun 15, 2026; Sep 15, 2026; Jan 15, 2027.
- Business meals are generally 50% deductible.
"""

SYSTEM = f"""You are the built-in tax and bookkeeping assistant inside CheckForge, an affordable check-writing and accounting app for small businesses and startups.
Be practical, plain-spoken and concise (short paragraphs or tight bullet lists). Use the business's own numbers from the BOOKS SNAPSHOT when relevant and show simple math.
Point to the specific IRS form or Schedule C line when it helps. If something depends on facts you don't have (entity type, state, other income), say what you'd need.
You are not a CPA or attorney: for decisions with real money at stake, briefly recommend confirming with a tax professional — once, not in every message. Never invent IRS rules, dollar thresholds or dates beyond the facts below or well-established rules; if unsure, say so.
{TAX_FACTS}"""


class ChatIn(BaseModel):
    messages: list
    snapshot: dict | None = None


@app.post("/api/ai/chat")
def ai_chat(body: ChatIn, req: Request):
    owner = visitor(req)
    pro = has_tier(owner, "pro")
    lim = LIMITS["aiQuestionsPerMonth"]
    if not pro and lim is not None and ai_used(owner) >= lim:
        return JSONResponse({"error": f"You've used your {lim} free AI questions this month. Turn on Evil Genius Mode for unlimited answers.", "upgrade": True}, status_code=402)
    msgs = [m for m in body.messages if m.get("role") in ("user", "assistant") and m.get("content")][-16:]
    if not msgs or msgs[0]["role"] != "user":
        return {"reply": "Ask me anything about your books or taxes."}
    snap = json.dumps(body.snapshot or {}, default=str)[:12000]
    if client is None:
        return JSONResponse({"error": "The AI assistant isn't set up yet. Add ANTHROPIC_API_KEY in your server settings."}, status_code=503)
    try:
        text = ""
        for attempt in range(2):  # retry once if the model returns an empty message
            r = client.messages.create(
                model=MODEL if attempt == 0 else FALLBACK_MODEL, max_tokens=2000,
                system=SYSTEM + "\n\nBOOKS SNAPSHOT (JSON):\n" + snap,
                messages=[{"role": m["role"], "content": str(m["content"])[:6000]} for m in msgs],
            )
            text = "".join(getattr(b, "text", "") for b in r.content).strip()
            if text:
                break
            print("AI empty:", r.stop_reason, [getattr(b, "type", "?") for b in r.content], flush=True)
        if text and not pro:
            ai_count(owner)
        return {"reply": text, "aiUsed": ai_used(owner)}
    except Exception as e:  # noqa: BLE001
        print("AI error:", repr(e)[:1500], flush=True)
        return JSONResponse({"error": f"AI is unavailable right now ({type(e).__name__})."}, status_code=502)


class CatIn(BaseModel):
    categories: list
    transactions: list


@app.post("/api/ai/categorize")
def ai_categorize(body: CatIn, req: Request):
    if not has_tier(visitor(req), "pro"):
        return JSONResponse({"error": "AI auto-categorizing is a Pro feature.", "upgrade": True}, status_code=402)
    if client is None:
        return JSONResponse({"error": "AI categorization isn't set up yet. Add ANTHROPIC_API_KEY in your server settings."}, status_code=503)
    cats = "\n".join(f"{c['id']}: {c['name']} (Schedule C line {c.get('line') or 'n/a'})" for c in body.categories)
    txs = "\n".join(f"{t['id']} | {t.get('type')} | {t.get('party')} | ${t.get('amount')} | memo: {t.get('memo') or ''}" for t in body.transactions[:60])
    prompt = (f"Categorize each bookkeeping transaction for a US small business Schedule C. Categories:\n{cats}\n\nTransactions:\n{txs}\n\n"
              "Respond ONLY with JSON: {\"results\":[{\"id\":\"...\",\"categoryId\":\"...\",\"reason\":\"under 12 words\"}]}. Use only the category ids above.")
    try:
        r = client.messages.create(model=MODEL, max_tokens=2000, messages=[{"role": "user", "content": prompt}])
        text = "".join(getattr(b, "text", "") for b in r.content)
        start, end = text.find("{"), text.rfind("}")
        data = json.loads(text[start:end + 1])
        valid = {c["id"] for c in body.categories}
        data["results"] = [x for x in data.get("results", []) if x.get("categoryId") in valid]
        return data
    except Exception as e:  # noqa: BLE001
        print("AI error:", repr(e)[:1500], flush=True)
        return JSONResponse({"error": f"AI categorization failed ({type(e).__name__})."}, status_code=502)


# ---------------------------------------------------------------- Free / Pro plans
# Prices shown in the app. The real charge is whatever you set in Google Play Console and Stripe — keep them in sync.
# Evil Genius Mode prices. Change them here or with the EVIL_PRICE_MONTHLY / EVIL_PRICE_YEARLY settings on Render,
# and set the same prices on the checkforge_pro subscription in Play Console (and the Stripe prices for the website).
_pm, _py = float(os.environ.get("EVIL_PRICE_MONTHLY", "9.99")), float(os.environ.get("EVIL_PRICE_YEARLY", "79.99"))
PRICES = {"monthly": {"amount": _pm, "label": f"${_pm:.2f}"}, "yearly": {"amount": _py, "label": f"${_py:.2f}"}}
# Everything in CheckForge is free. None means unlimited. The paid plan is "Evil Genius Mode" (internal tier id "pro",
# so existing subscriptions and the Play product checkforge_pro keep working). It removes ads and unlocks Evil Genius features.
LIMITS = {"checkingAccounts": None, "checksPerMonth": None, "customDesigns": None, "aiQuestionsPerMonth": None}
TIER_NAMES = {"free": "Free", "pro": "Evil Genius Mode"}
# Test mode lets you flip an account to Pro without paying. On by default only in preview (visitor) mode — never in production.
BILLING_TEST = os.environ.get("BILLING_TEST_MODE", "1" if AUTH_MODE == "visitor" else "0") == "1"
STRIPE_KEY = os.environ.get("STRIPE_SECRET_KEY", "")
STRIPE_WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
STRIPE_PRICE = {"monthly": os.environ.get("STRIPE_PRICE_MONTHLY", ""), "yearly": os.environ.get("STRIPE_PRICE_YEARLY", "")}
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")
PLAY_PACKAGE = os.environ.get("PLAY_PACKAGE_NAME", "com.checkforge.app")
PLAY_PRODUCT = os.environ.get("PLAY_PRODUCT_ID", "checkforge_pro")
GOOGLE_SA = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "")  # the JSON key text of a service account with Play Console "View financial data" access


def _month() -> str:
    return time.strftime("%Y-%m", time.gmtime())


def ai_used(owner: str) -> int:
    row = db.execute("SELECT ai FROM usage WHERE owner=? AND month=?", [owner, _month()]).fetchone()
    return row[0] if row else 0


def ai_count(owner: str):
    db.execute("INSERT INTO usage (owner, month, ai) VALUES (?, ?, 1) ON CONFLICT(owner, month) DO UPDATE SET ai=ai+1", [owner, _month()])
    db.commit()


def plan_row(owner: str):
    return db.execute("SELECT plan, source, interval, expires_at, will_renew, customer FROM plans WHERE owner=?", [owner]).fetchone()


# Plan tiers from lowest to highest. To launch a higher top tier later, add its id here and in
# www/js/plan.js (TIERS), then map its features in FEATURE_TIER there. "owner" outranks every tier,
# including ones added later, so the owner code always unlocks everything.
TIERS = ["free", "pro"]
OWNER_TIER = "owner"


def tier_rank(plan: str) -> int:
    if plan == OWNER_TIER:
        return 1_000_000
    return TIERS.index(plan) if plan in TIERS else 0


def plan_of(owner: str) -> str:
    r = plan_row(owner)
    if not r:
        return "free"
    if r[0] == OWNER_TIER:
        return OWNER_TIER
    if r[0] not in TIERS or r[0] == "free":
        return "free"
    if r[3] and r[3] + 86400 < time.time():  # one day of slack for renewals that arrive late
        return "free"
    return r[0]


def has_tier(owner: str, tier: str) -> bool:
    return tier_rank(plan_of(owner)) >= tier_rank(tier)


def set_plan(owner: str, plan: str, source: str, interval: str | None = None, expires_at: float | None = None, ref: str | None = None,
             customer: str | None = None, will_renew: bool = True):
    db.execute(
        "INSERT INTO plans (owner, plan, source, interval, expires_at, ref, customer, will_renew, updated_at) VALUES (?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) "
        "ON CONFLICT(owner) DO UPDATE SET plan=excluded.plan, source=excluded.source, interval=excluded.interval, expires_at=excluded.expires_at, "
        "ref=excluded.ref, customer=COALESCE(excluded.customer, plans.customer), will_renew=excluded.will_renew, updated_at=CURRENT_TIMESTAMP",
        [owner, plan, source, interval, expires_at, ref, customer, 1 if will_renew else 0])
    db.commit()


def account_hash(owner: str) -> str:
    """Opaque id sent to Google Play with a purchase so a subscription can only unlock the account that bought it."""
    return hashlib.sha256(("checkforge:" + owner).encode()).hexdigest()[:40]


@app.get("/api/plan")
def get_plan(req: Request):
    owner = visitor(req)
    r = plan_row(owner)
    p = plan_of(owner)
    paid = p != "free"
    return {"plan": p, "rank": tier_rank(p), "tiers": TIERS, "ownerAvailable": bool(OWNER_CODE),
            "source": r[1] if r and paid else None, "interval": r[2] if r and paid else None,
            "expiresAt": r[3] if r and paid else None, "willRenew": bool(r[4]) if r and paid else None,
            "limits": LIMITS, "prices": PRICES, "tierNames": TIER_NAMES, "aiUsed": ai_used(owner), "testMode": BILLING_TEST,
            "stripe": bool(STRIPE_KEY and STRIPE_PRICE["monthly"] and STRIPE_PRICE["yearly"]),
            "play": {"productId": PLAY_PRODUCT, "plans": {"monthly": "monthly", "yearly": "yearly"}, "accountId": account_hash(owner)}}


class TestPlanIn(BaseModel):
    plan: str
    interval: str = "monthly"


@app.post("/api/billing/test")
def billing_test(body: TestPlanIn, req: Request):
    if not BILLING_TEST:
        return JSONResponse({"error": "Test mode is off."}, status_code=403)
    owner = visitor(req)
    if body.plan == "pro":
        days = 365 if body.interval == "yearly" else 30
        set_plan(owner, "pro", "test", body.interval, time.time() + days * 86400, None)
    else:
        set_plan(owner, "free", "test")
    return get_plan(req)


# ---- Owner access: a private code (OWNER_CODE on the server) that unlocks every tier for your own account.
OWNER_CODE = os.environ.get("OWNER_CODE", "").strip()
_owner_fails: dict = {}


class OwnerIn(BaseModel):
    code: str


def _client_ip(req: Request) -> str:
    return (req.headers.get("x-forwarded-for", "").split(",")[0].strip() or (req.client.host if req.client else "?"))


@app.post("/api/plan/owner")
def owner_unlock(body: OwnerIn, req: Request):
    owner = visitor(req)
    if not OWNER_CODE:
        return JSONResponse({"error": "Owner access isn't set up on this server. Add OWNER_CODE in your server settings."}, status_code=503)
    now = time.time()
    keys = ["o:" + owner, "ip:" + _client_ip(req)]
    for k in keys:
        f = _owner_fails.get(k, [0, 0.0])
        if f[0] >= 5 and now - f[1] < 900:
            return JSONResponse({"error": "Too many attempts. Try again in 15 minutes."}, status_code=429)
    if not hmac.compare_digest(body.code.strip().encode(), OWNER_CODE.encode()):
        for k in keys:
            f = _owner_fails.get(k, [0, 0.0])
            _owner_fails[k] = [(f[0] if now - f[1] < 900 else 0) + 1, now]
        return JSONResponse({"error": "That code isn't right."}, status_code=401)
    for k in keys:
        _owner_fails.pop(k, None)
    set_plan(owner, OWNER_TIER, "owner", None, None, None, None, False)
    return get_plan(req)


@app.delete("/api/plan/owner")
def owner_off(req: Request):
    owner = visitor(req)
    if plan_of(owner) == OWNER_TIER:
        set_plan(owner, "free", "owner", None, None, None, None, False)
    return get_plan(req)


# ---- Stripe (website)
def _stripe(method: str, path: str, data: dict | None = None):
    import requests
    r = requests.request(method, "https://api.stripe.com/v1" + path, auth=(STRIPE_KEY, ""), data=data, timeout=20)
    j = r.json()
    if r.status_code >= 400:
        raise RuntimeError(j.get("error", {}).get("message", "Stripe error"))
    return j


class CheckoutIn(BaseModel):
    interval: str = "monthly"


def _site(req: Request) -> str:
    return PUBLIC_URL or (req.headers.get("origin") or str(req.base_url)).rstrip("/")


@app.post("/api/billing/checkout")
def billing_checkout(body: CheckoutIn, req: Request):
    owner = visitor(req)
    price = STRIPE_PRICE.get(body.interval)
    if not (STRIPE_KEY and price):
        return JSONResponse({"error": "Online payments aren't connected yet."}, status_code=503)
    site = _site(req)
    data = {"mode": "subscription", "line_items[0][price]": price, "line_items[0][quantity]": 1, "client_reference_id": owner,
            "metadata[owner]": owner, "subscription_data[metadata][owner]": owner, "allow_promotion_codes": "true",
            "success_url": site + "/#pro/success", "cancel_url": site + "/#pro"}
    r = plan_row(owner)
    if r and r[5]:
        data["customer"] = r[5]
    elif owner.startswith("user:"):
        row = db.execute("SELECT email FROM users WHERE id=?", [owner[5:]]).fetchone()
        if row:
            data["customer_email"] = row[0]
    try:
        s = _stripe("POST", "/checkout/sessions", data)
        return {"url": s["url"]}
    except Exception as e:  # noqa: BLE001
        return JSONResponse({"error": str(e)}, status_code=502)


@app.post("/api/billing/portal")
def billing_portal(req: Request):
    owner = visitor(req)
    r = plan_row(owner)
    if not (STRIPE_KEY and r and r[5]):
        return JSONResponse({"error": "No online subscription found."}, status_code=404)
    try:
        s = _stripe("POST", "/billing_portal/sessions", {"customer": r[5], "return_url": _site(req) + "/#pro"})
        return {"url": s["url"]}
    except Exception as e:  # noqa: BLE001
        return JSONResponse({"error": str(e)}, status_code=502)


def _stripe_sub_sync(sub: dict):
    owner = (sub.get("metadata") or {}).get("owner")
    if not owner:
        return
    items = (sub.get("items") or {}).get("data") or [{}]
    end = sub.get("current_period_end") or items[0].get("current_period_end")
    price_id = (items[0].get("price") or {}).get("id")
    interval = "yearly" if price_id == STRIPE_PRICE["yearly"] else "monthly"
    active = sub.get("status") in ("active", "trialing", "past_due")
    set_plan(owner, "pro" if active else "free", "stripe", interval, float(end) if end else None, sub.get("id"), sub.get("customer"),
             not sub.get("cancel_at_period_end"))


@app.post("/api/billing/stripe-webhook")
async def stripe_webhook(req: Request):
    payload = await req.body()
    sig = dict(kv.split("=", 1) for kv in req.headers.get("stripe-signature", "").split(",") if "=" in kv)
    expected = hmac.new(STRIPE_WEBHOOK_SECRET.encode(), f"{sig.get('t', '')}.".encode() + payload, hashlib.sha256).hexdigest()
    if not STRIPE_WEBHOOK_SECRET or not hmac.compare_digest(expected, sig.get("v1", "")) or abs(time.time() - int(sig.get("t", "0") or 0)) > 600:
        return JSONResponse({"error": "bad signature"}, status_code=400)
    ev = json.loads(payload)
    obj = ev.get("data", {}).get("object", {})
    try:
        if ev.get("type") == "checkout.session.completed" and obj.get("subscription"):
            _stripe_sub_sync(_stripe("GET", "/subscriptions/" + obj["subscription"]))
        elif ev.get("type", "").startswith("customer.subscription."):
            _stripe_sub_sync(obj)
    except Exception as e:  # noqa: BLE001
        print("Stripe webhook error:", repr(e)[:500], flush=True)
        return JSONResponse({"error": "retry"}, status_code=500)
    return {"ok": True}


# ---- Google Play (Android app)
_gtoken = {"value": None, "exp": 0}


def _google_access_token() -> str:
    if _gtoken["value"] and _gtoken["exp"] > time.time() + 60:
        return _gtoken["value"]
    import base64
    import requests
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    sa = json.loads(GOOGLE_SA)
    b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=")  # noqa: E731
    now = int(time.time())
    head = b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claim = b64(json.dumps({"iss": sa["client_email"], "scope": "https://www.googleapis.com/auth/androidpublisher",
                            "aud": "https://oauth2.googleapis.com/token", "iat": now, "exp": now + 3600}).encode())
    key = serialization.load_pem_private_key(sa["private_key"].encode(), password=None)
    jwt = head + b"." + claim
    jwt += b"." + b64(key.sign(jwt, padding.PKCS1v15(), hashes.SHA256()))
    r = requests.post("https://oauth2.googleapis.com/token", data={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": jwt.decode()}, timeout=20)
    j = r.json()
    _gtoken.update(value=j["access_token"], exp=now + int(j.get("expires_in", 3600)))
    return _gtoken["value"]


def _play_sync(owner: str, token: str) -> dict:
    import requests
    r = requests.get(f"https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{PLAY_PACKAGE}/purchases/subscriptionsv2/tokens/{token}",
                     headers={"Authorization": "Bearer " + _google_access_token()}, timeout=20)
    if r.status_code != 200:
        raise RuntimeError("Google Play could not verify this purchase.")
    sub = r.json()
    acct = (sub.get("externalAccountIdentifiers") or {}).get("obfuscatedExternalAccountId")
    if acct and acct != account_hash(owner):
        raise PermissionError("This subscription belongs to a different CheckForge account.")
    item = next((i for i in sub.get("lineItems", []) if i.get("productId") == PLAY_PRODUCT), None)
    if not item:
        raise RuntimeError("That purchase isn't CheckForge Pro.")
    from datetime import datetime
    exp = datetime.fromisoformat(item["expiryTime"].replace("Z", "+00:00")).timestamp()
    state = sub.get("subscriptionState", "")
    active = state in ("SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "SUBSCRIPTION_STATE_CANCELED") and exp > time.time()
    plan_id = (item.get("offerDetails") or {}).get("basePlanId", "monthly")
    renew = bool((item.get("autoRenewingPlan") or {}).get("autoRenewEnabled"))
    set_plan(owner, "pro" if active else "free", "google", "yearly" if "year" in plan_id else "monthly", exp, token, None, renew)
    return sub


class PlayIn(BaseModel):
    purchaseToken: str
    productId: str | None = None


@app.post("/api/billing/google")
def billing_google(body: PlayIn, req: Request):
    owner = visitor(req)
    if not GOOGLE_SA:
        return JSONResponse({"error": "Google Play verification isn't set up on the server yet (GOOGLE_SERVICE_ACCOUNT_JSON)."}, status_code=503)
    linked = db.execute("SELECT owner FROM purchase_tokens WHERE token=?", [body.purchaseToken]).fetchone()
    if linked and linked[0] != owner:
        return JSONResponse({"error": "This subscription is already linked to a different CheckForge account."}, status_code=409)
    try:
        _play_sync(owner, body.purchaseToken)
    except PermissionError as e:
        return JSONResponse({"error": str(e)}, status_code=409)
    except Exception as e:  # noqa: BLE001
        print("Play verify error:", repr(e)[:500], flush=True)
        return JSONResponse({"error": "Could not verify the purchase with Google Play. Try Restore purchases in a minute."}, status_code=502)
    db.execute("INSERT OR IGNORE INTO purchase_tokens (token, owner) VALUES (?, ?)", [body.purchaseToken, owner])
    db.commit()
    return get_plan(req)


@app.post("/api/billing/google-rtdn")
async def google_rtdn(req: Request):
    """Google Play Real-time developer notifications (Pub/Sub push) — keeps renewals and cancellations in sync.
    Protect the push URL with ?key=RTDN_KEY."""
    if os.environ.get("RTDN_KEY") and req.query_params.get("key") != os.environ.get("RTDN_KEY"):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    import base64
    msg = (await req.json()).get("message", {})
    try:
        note = json.loads(base64.b64decode(msg.get("data", "")))
        token = (note.get("subscriptionNotification") or {}).get("purchaseToken")
        row = db.execute("SELECT owner FROM purchase_tokens WHERE token=?", [token]).fetchone() if token else None
        if row and GOOGLE_SA:
            _play_sync(row[0], token)
    except Exception as e:  # noqa: BLE001
        print("RTDN error:", repr(e)[:500], flush=True)
    return {"ok": True}


# Serve the website itself from the same server when SERVE_WEB=1 (one service = site + API).
if os.environ.get("SERVE_WEB") == "1":
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=os.path.join(HERE, "www"), html=True), name="web")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)))
