function check(token: string, device: string): EntReq["ent"] | null {
  // ...same body...
  if (p.device !== device) return null;
  return { tier: p.tier, features: FEATURES[p.tier], device: p.device };
}
export function entitlement(req: EntReq, _res: Response, next: NextFunction) {
  const token = String(req.header("x-cf-token") ?? "");
  const device = String(req.header("x-cf-device") ?? "");
  req.ent = check(token, device) ?? { tier: "free", features: [], device };
  next();
}