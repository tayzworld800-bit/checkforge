import struct, hashlib, json, zlib
from dataclasses import dataclass, field

HDR = struct.Struct("<4sBB I Q B32s B64s B16s H I")
FRM_H = struct.Struct("<BBBH I H")

def _crc16(d):
    c = 0xFFFF
    for b in d:
        c ^= b << 8
        for _ in range(8):
            c = ((c << 1) ^ 0x1021) if c & 0x8000 else (c << 1)
            c &= 0xFFFF
    return c

@dataclass
class Frame:
    dir: int; proto: int; flags: int; dt_us: int; payload: bytes
    @property
    def cla(self): return self.payload[0] if len(self.payload) > 0 else None
    @property
    def ins(self): return self.payload[1] if len(self.payload) > 1 else None
    @property
    def sw(self): return self.payload[-2:] if self.dir == 1 and len(self.payload) >= 2 else None

@dataclass
class Capture:
    flags: int; session: int; atr: bytes; reader: str; aid: bytes
    frames: list = field(default_factory=list)

def load(path):
    raw = open(path, "rb").read()
    (magic, ver, flags, sess, t0, atr_len, atr,
     rlen, reader, alen, aid, count, hcrc) = HDR.unpack_from(raw, 0)
    if magic != b"CFP1": raise ValueError("bad magic")
    if _crc16(raw[:HDR.size - 4]) != hcrc: raise ValueError("header crc")
    cap = Capture(flags, sess, atr[:atr_len], reader[:rlen].decode("latin1"), aid[:alen])
    off = HDR.size
    for _ in range(count):
        d, p, f, nad, dt, ln = FRM_H.unpack_from(raw, off); off += FRM_H.size
        payload = raw[off:off+ln]; off += ln
        crc, = struct.unpack_from("<H", raw, off); off += 2
        if _crc16(FRM_H.pack(d, p, f, nad, dt, ln) + payload) != crc:
            raise ValueError("frame crc")
        cap.frames.append(Frame(d, p, f, dt, payload))
    return cap

def mask_pan(pan):
    return pan[:6] + "*" * (len(pan) - 10) + pan[-4:] if len(pan) >= 10 else pan

def redact(cap, tier="free"):
    out = {"session": cap.session, "atr": cap.atr.hex(),
           "reader": cap.reader, "aid": cap.aid.hex(), "tier": tier, "frames": []}
    lim = 8 if tier == "free" else len(cap.frames)
    for f in cap.frames[:lim]:
        d = {"dir": f.dir, "flags": f.flags, "dt_us": f.dt_us,
             "cla": f.cla, "ins": f.ins, "sw": f.sw.hex() if f.sw else None}
        if tier == "free" and f.ins == 0x20:
            d["payload"] = None
        else:
            d["payload"] = f.payload.hex()
        out["frames"].append(d)
    out["sha256"] = hashlib.sha256(
        json.dumps(out, sort_keys=True).encode()).hexdigest()
    return out