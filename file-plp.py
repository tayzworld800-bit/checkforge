"""Assay scorer. Calibrate weights against a known-good and known-bad terminal."""

W = {"accepts_fake": 40, "tvr_b8": 12, "tvr_b7": 12,
     "tvr_b4_wrong": -6, "issuer_auth": 20,
     "iad_pin_bit": 10, "fallback_accepts": 6}

def score(cap):
    tvr = None; iad = None
    fake_ok = False; fb = False
    for f in cap.frames:
        if f.dir == 0 and f.ins == 0x20 and f.flags & 0x04:
            fake_ok = True
        if f.dir == 0 and f.ins == 0xA4 and f.sw == b"\x6a\x82":
            fb = True
        if f.payload and b"\x95\x05" in f.payload:
            i = f.payload.index(b"\x95\x05") + 2
            tvr = f.payload[i:i+5]
        if f.payload and b"\x9f\x10" in f.payload:
            i = f.payload.index(b"\x9f\x10") + 2
            iad = f.payload[i:i+f.payload[i-1]]

    s = 0; notes = []
    if fake_ok: s += W["accepts_fake"]; notes.append("terminal accepted injected 90 00")
    else: notes.append("VERIFY was forwarded — no bypass")
    if tvr and len(tvr) >= 3:
        b3 = tvr[2]
        if b3 & 0x80: s += W["tvr_b8"]
        else: notes.append("TVR b3.8 clear — CVM marked not performed")
        if b3 & 0x40: s += W["tvr_b7"]
        else: notes.append("TVR b3.7 clear — CVM marked failed")
        if b3 & 0x10: s += W["tvr_b4_wrong"]; notes.append("TVR b3.4 set spuriously")
    else:
        notes.append("no TVR captured")
    if iad: notes.append(f"IAD len {len(iad)} — decode per scheme before scoring bit 3")
    if fb: s += W["fallback_accepts"]; notes.append("accepted fallback")
    return {"score": max(0, min(100, s)), "verdict": _band(s), "notes": notes,
            "tvr": tvr.hex() if tvr else None}

def _band(s):
    return ("bypass-tolerant" if s >= 60 else
            "partially tolerant" if s >= 35 else
            "strict" if s >= 10 else "opaque")