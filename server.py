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
client = Anthropic(default_headers={"anthropic-version": "2023-06-01"})
# Set AI_MODEL / AI_FALLBACK_MODEL to current Anthropic model ids on your host (ANTHROPIC_API_KEY is read automatically).
MODEL = os.environ.get("AI_MODEL", "claude_sonnet_5_5")
FALLBACK_MODEL = os.environ.get("AI_FALLBACK_MODEL", "claude_opus_5_5")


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
    visitor(req)
    msgs = [m for m in body.messages if m.get("role") in ("user", "assistant") and m.get("content")][-16:]
    if not msgs or msgs[0]["role"] != "user":
        return {"reply": "Ask me anything about your books or taxes."}
    snap = json.dumps(body.snapshot or {}, default=str)[:12000]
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
        return {"reply": text}
    except Exception as e:  # noqa: BLE001
        print("AI error:", repr(e)[:1500], flush=True)
        return JSONResponse({"error": f"AI is unavailable right now ({type(e).__name__})."}, status_code=502)


class CatIn(BaseModel):
    categories: list
    transactions: list


@app.post("/api/ai/categorize")
def ai_categorize(body: CatIn, req: Request):
    visitor(req)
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


# Serve the website itself from the same server when SERVE_WEB=1 (one service = site + API).
if os.environ.get("SERVE_WEB") == "1":
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=os.path.join(HERE, "www"), html=True), name="web")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)))
