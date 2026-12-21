import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";

const SECRET = process.env.CF_HMAC_SECRET ?? "";
const FEATURES: Record<string, string[]> = {
  free: [], lab: ["assay", "ledger", "verdict", "history_30"],
  replay: ["assay","ledger","verdict","quarry","fallback_map","fleet_fingerprint","batch_100","history_30"],
  foundry: ["*"],
};

export interface EntReq extends Request {
  ent?: { tier: string; features: string[]; device: string };
}

const b64d = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

function check(token: string): EntReq["ent"] | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", SECRET).update(b64d(body)).digest();
  const got = b64d(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let p: any;
  try { p = JSON.parse(b64d(body).toString("utf8")); } catch { return null; }
  if (p.schema !== 1 || !FEATURES[p.tier]) return null;
  if (p.expiresAt !== null && p.expiresAt < Date.now()) return null;
  if (p.device !== (arguments as any)[2]) return null;
  return { tier: p.tier, features: FEATURES[p.tier], device: p.device };
}

export function entitlement(req: EntReq, _res: Response, next: NextFunction) {
  const token = String(req.header("x-cf-token") ?? "");
  const device = String(req.header("x-cf-device") ?? "");
  req.ent = check(token) ?? { tier: "free", features: [], device };
  next();
}

export function requireFeature(f: string) {
  return (req: EntReq, res: Response, next: NextFunction) => {
    const ok = req.ent && (req.ent.features.includes("*") || req.ent.features.includes(f));
    if (!ok) return res.status(402).json({ error: "payment_required", feature: f });
    next();
  };
}