"""Build a CDOL1 buffer from tag 8C, and a pyscard harness."""

FIELDS = {
    (0x9F,0x02): lambda amt: int(amt).to_bytes(6,"big"),
    (0x9F,0x03): lambda amt: (0).to_bytes(6,"big"),
    (0x9F,0x1A): lambda cc:  bytes.fromhex(cc),
    (0x95,0x00): lambda tvr: bytes.fromhex(tvr),
    (0x5F,0x2A): lambda cur: bytes.fromhex(cur),
    (0x9A,0x00): lambda d:   bytes.fromhex(d),
    (0x9C,0x00): lambda t:   bytes([int(t)]),
    (0x9F,0x37): lambda un:  int(un).to_bytes(4,"big"),
    (0x9F,0x35): lambda tt:  bytes.fromhex(tt),
    (0x9F,0x33): lambda tc:  bytes.fromhex(tc),
    (0x9F,0x34): lambda cvm: bytes.fromhex(cvm),
}

def parse_cdol(cdol: bytes):
    out, i = [], 0
    while i + 1 < len(cdol):
        t1 = cdol[i]; i += 1; t2 = None
        if (t1 & 0x1F) == 0x1F: t2 = cdol[i]; i += 1
        ln = cdol[i]; i += 1
        out.append(((t1, t2 or 0x00), ln))
    return out

def build(cdol: bytes, vals: dict):
    buf = b""
    for key, ln in parse_cdol(cdol):
        v = FIELDS.get(key, lambda _: b"\x00"*ln)(vals.get(key, 0))
        buf += v.rjust(ln, b"\x00")[:ln]
    return buf

# --- pyscard ---
if __name__ == "__main__":
    from smartcard.System import readers
    from smartcard.util import toHexString
    r = readers()[0].createConnection(); r.connect()
    print("ATR", toHexString(r.getATR()))
    print("PSE", toHexString(r.transmit([0x00,0xA4,0x04,0x00,0x0E]+list(b"1PAY.SYS.DDF01")+[0x00])))
    print("AID", toHexString(r.transmit([0x00,0xA4,0x04,0x00,0x07,0xA0,0,0,0,3,0x10,0x10,0x00])))