import { Router } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";

const OWNER_KEY = process.env.CF_OWNER_KEY ?? "";
const SECRET = process.env.CF_HMAC_SECRET ?? "";
const b64 = (b: Buffer) => b.toString("base64").replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");

const isOwner = (k: string) => {
  const a = Buffer.from(k), b = Buffer.from(OWNER_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
};

export const admin = Router();

admin.post("/mint", (req, res) => {
  if (!isOwner(String(req.header("x-cf-owner") ?? "")))
    return res.status(401).json({ error: "unauthorized" });

  const { tier = "lab", device, days = 30 } = req.body ?? {};
  if (!device) return res.status(400).json({ error: "device_required" });

  const payload = {
    schema: 1, tier, device,
    issuedAt: Date.now(),
    expiresAt: Number(days) === 0 ? null : Date.now() + Number(days) * 86_400_000,
  };
  const body = b64(Buffer.from(JSON.stringify(payload)));
  const sig = b64(createHmac("sha256", SECRET).update(b64(Buffer.from(JSON.stringify(payload)))).digest());
  res.json({ token: `${body}.${sig}` });
});