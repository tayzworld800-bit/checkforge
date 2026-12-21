import { useState } from "react";
import { deviceId, read, write, clear } from "../lib/entitlements";
import { notify } from "../hooks/useEntitlement";
import { isOwner, grantOwner, revokeOwner } from "../lib/owner";

const TIERS = ["free", "lab", "replay", "foundry"] as const;

export function OwnerPanel() {
  const [tier, setTier] = useState<string>("foundry");
  const [days, setDays] = useState(30);
  const [pasted, setPasted] = useState("");
  const [msg, setMsg] = useState("");
  const [owner, setOwner] = useState(isOwner());

  const mint = async () => {
    const r = await fetch("/api/admin/mint", {
      method: "POST",
      headers: { "content-type": "application/json", "x-cf-owner": prompt("Owner key") ?? "" },
      body: JSON.stringify({ tier, device: deviceId(), days }),
    });
    const j = await r.json();
    if (!j.token) return setMsg(j.error ?? "failed");
    write({ schema: 1, tier: j.tier ?? tier, device: deviceId(), issuedAt: Date.now(), expiresAt: null, sig: j.token });
    notify(); setMsg("minted");
  };

  const paste = () => {
    const [body, sig] = pasted.split(".");
    try {
      const p = JSON.parse(atob(body.replace(/-/g,"+").replace(/_/g,"/")));
      write({ ...p, sig: pasted }); notify(); setMsg("imported");
    } catch { setMsg("bad token"); }
  };

  return (
    <div className="panel">
      <h3>Owner</h3>
      <p>device: <code>{deviceId()}</code></p>
      <p>current tier: <code>{read().tier}</code></p>

      <label>Tier
        <select value={tier} onChange={e => setTier(e.target.value)}>
          {TIERS.map(t => <option key={t}>{t}</option>)}
        </select>
      </label>
      <label>Days (0 = never expires)
        <input type="number" value={days} onChange={e => setDays(+e.target.value)} />
      </label>

      <button onClick={mint}>Mint</button>
      <button onClick={() => { clear(); notify(); setMsg("cleared"); }}>Clear</button>
      <button onClick={() => { owner ? revokeOwner() : grantOwner(); setOwner(!owner); }}>
        {owner ? "Drop owner role" : "Claim owner role"}
      </button>

      <textarea placeholder="paste token" value={pasted} onChange={e => setPasted(e.target.value)} />
      <button onClick={paste}>Import</button>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}