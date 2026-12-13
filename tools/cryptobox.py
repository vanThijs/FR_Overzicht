"""Encrypt / decrypt the site's data files with the club password.

Format (matches site/app.js):
  window.__enc = window.__enc || {};
  window.__enc["<name>"] = {"v":1,"kdf":"PBKDF2-SHA256","iter":N,"salt":b64,"iv":b64,"ct":b64};

AES-256-GCM, key = PBKDF2-SHA256(password, salt, ITERATIONS).
Data files are .js (not .json) so the site also works when opened straight from disk.
"""
import base64
import json
import os
import re

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ITERATIONS = 250_000
_key_cache = {}


def _key(password: str, salt: bytes) -> bytes:
    k = (password, salt)
    if k not in _key_cache:
        kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERATIONS)
        _key_cache[k] = kdf.derive(password.encode("utf-8"))
    return _key_cache[k]


def encrypt_obj(obj, password: str, salt: bytes) -> dict:
    iv = os.urandom(12)
    data = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    ct = AESGCM(_key(password, salt)).encrypt(iv, data, None)
    b64 = lambda b: base64.b64encode(b).decode("ascii")
    return {"v": 1, "kdf": "PBKDF2-SHA256", "iter": ITERATIONS, "salt": b64(salt), "iv": b64(iv), "ct": b64(ct)}


def write_enc_js(path: str, name: str, obj, password: str, salt: bytes):
    box = encrypt_obj(obj, password, salt)
    js = ("window.__enc=window.__enc||{};\n"
          f"window.__enc[{json.dumps(name)}]={json.dumps(box)};\n")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(js)


def read_enc_js(path: str, password: str):
    with open(path, encoding="utf-8") as f:
        txt = f.read()
    m = re.search(r"\]=(\{.*\});\s*$", txt, re.S)
    box = json.loads(m.group(1))
    d = lambda s: base64.b64decode(s)
    key = _key(password, d(box["salt"]))
    return json.loads(AESGCM(key).decrypt(d(box["iv"]), d(box["ct"]), None))


def get_password() -> str:
    pw = os.environ.get("CLUB_PASSWORD")
    if pw:
        return pw
    pw = local_secret("password")
    if pw:
        return pw
    import getpass
    return getpass.getpass("Clubwachtwoord: ")


def local_secret(key: str):
    """Read a value from secrets.local.json (git-ignored) next to the repo root."""
    pf = os.path.join(os.path.dirname(__file__), "..", "secrets.local.json")
    if os.path.exists(pf):
        with open(pf, encoding="utf-8") as f:
            return (json.load(f).get(key) or "").strip() or None
    return None
