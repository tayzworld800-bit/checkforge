#!/usr/bin/env python3
"""CheckForge backend — workspace persistence (per visitor) + AI tax assistant."""
import json
import sqlite3
import os

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from anthropic import Anthropic

DB_PATH = os.path.join(os.path.dirname(__file__), "checkforge.db")
db = sqlite3.connect(DB_PATH, check_same_thread=False)
db.execute("CREATE TABLE IF NOT EXISTS workspaces (visitor TEXT PRIMARY KEY, data TEXT, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)")
db.commit()

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
client = Anthropic(default_headers={"anthropic-version": "2023-06-01"})
MODEL = "claude_sonnet_5_5"
FALLBACK_MODEL = "claude_opus_5_5"


def visitor(req: Request) -> str:
    return req.headers.get("x-visitor-id") or "local-dev"


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/workspace")
def get_ws(req: Request):
    row = db.execute("SELECT data FROM workspaces WHERE visitor=?", [visitor(req)]).fetchone()
    if not row:
        return JSONResponse({"app": None}, status_code=404)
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
def ai_chat(body: ChatIn):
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
def ai_categorize(body: CatIn):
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


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
