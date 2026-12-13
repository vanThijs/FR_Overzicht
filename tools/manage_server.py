"""Local preview + management server (started by preview.bat / beheer.bat). Runs only on your PC.

  http://localhost:8765/          the site, exactly as members will see it
  http://localhost:8765/beheer/   management page (tools/manage/) – never published

API (only from those pages, only on 127.0.0.1):
  GET  /api/rides          every recording (Routes_Backup + Extra_GPX) with its status
  POST /api/upload/check   {filename, content} -> summary + possible duplicates + token
  POST /api/upload/commit  {token, choice: add|keep_upload|keep_both|keep_existing}
  POST /api/save           {exclude, include, rename} -> config/club.json, then rebuild
  POST /api/publish        git add + commit + push
"""
import datetime as dt
import functools
import secrets
import tempfile
import glob
import http.server
import json
import os
import re
import subprocess
import sys
import threading
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(__file__))
from build_data import clean_name, gpx_name, hav, parse_gpx, upload_id  # noqa: E402
from cryptobox import get_password, read_enc_js  # noqa: E402

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), ".."))
SITE = os.path.join(ROOT, "site")
MANAGE = os.path.join(ROOT, "tools", "manage")
CFG = os.path.join(ROOT, "config", "club.json")
BACKUP = os.path.normpath(os.path.join(ROOT, "..", "Routes_Backup"))
EXTRA = os.path.normpath(os.path.join(ROOT, "..", "Extra_GPX"))
MAX_UPLOAD = 40 * 1024 * 1024
PENDING = {}            # token -> {"content", "filename", "summary", "dups"}
_gpx_cache = {}         # path -> (mtime, summary)
PORT = 8765
ALLOWED_ORIGINS = {f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}"}
LOCK = threading.Lock()
PASSWORD = None


def load_cfg():
    with open(CFG, encoding="utf-8") as f:
        return json.load(f)


def save_cfg(cfg):
    with open(CFG, "w", encoding="utf-8", newline="\n") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
        f.write("\n")


def run(cmd, env=None):
    r = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True)
    return r.returncode, (r.stdout + r.stderr).strip()


def ride_id_ok(i):
    return bool(re.fullmatch(r"[A-Za-z0-9_-]{1,40}", str(i)))


def summarize_pts(pts, name):
    dist = sum(hav(pts[i - 1], pts[i]) for i in range(1, len(pts)))
    return {"start": pts[0][3], "end": pts[-1][3], "km": round(dist / 1000, 1), "name": clean_name(name)}


def upload_summaries():
    """Summaries of the GPX files in Extra_GPX (cached by modification time)."""
    out = []
    for f in sorted(glob.glob(os.path.join(EXTRA, "*.gpx"))):
        mt = os.path.getmtime(f)
        if _gpx_cache.get(f, (None,))[0] != mt:
            pts = parse_gpx(f)
            summ = None
            if len(pts) >= 20:
                summ = summarize_pts(pts, gpx_name(f) or os.path.splitext(os.path.basename(f))[0])
                summ.update(id=upload_id(pts), file=os.path.basename(f))
            _gpx_cache[f] = (mt, summ)
        if _gpx_cache[f][1]:
            out.append(_gpx_cache[f][1])
    return out


def all_recordings():
    """(id, name, start, end, km, source) for every recording and upload, for duplicate checks."""
    recs = []
    for d in glob.glob(os.path.join(BACKUP, "recordings", "*")):
        js = glob.glob(os.path.join(d, "*.json"))
        if not js:
            continue
        try:
            m = json.load(open(js[0], encoding="utf-8"))
            st = (m.get("initialStartTime") or int(os.path.basename(d))) / 1000
            recs.append({"id": os.path.basename(d), "name": clean_name(m.get("routeName") or ""),
                         "start": st, "end": st + (m.get("travelDuration") or 0) / 1000,
                         "km": round((m.get("recordedDistance") or 0) / 1000, 1), "source": "routes"})
        except Exception:  # noqa: BLE001
            continue
    for u in upload_summaries():
        recs.append({**u, "source": "upload"})
    return recs


def find_duplicates(summ):
    """Recordings whose time span overlaps at least half of the shorter of the two."""
    dups = []
    for r in all_recordings():
        ov = min(r["end"], summ["end"]) - max(r["start"], summ["start"])
        shorter = max(60, min(r["end"] - r["start"], summ["end"] - summ["start"]))
        if ov > 0.5 * shorter or abs(r["start"] - summ["start"]) < 120:
            dups.append(r)
    return dups


def list_rides():
    cfg = load_cfg()
    tz = ZoneInfo(cfg["timezone"])
    pat = re.compile(cfg["group_ride_pattern"], re.I)
    exc, inc = set(map(str, cfg["exclude_ride_ids"])), set(map(str, cfg["include_ride_ids"]))

    # what the last build actually contains (stats, merges)
    built = {}
    try:
        idx = read_enc_js(os.path.join(SITE, "data", "index.enc.js"), PASSWORD)
        for y in idx["years"]:
            for r in read_enc_js(os.path.join(SITE, "data", f"y{y['year']}.enc.js"), PASSWORD)["rides"]:
                built[r["id"]] = {"km": r["dist_km"], "climb": r["climb_m"]}
                for m in r.get("merged", []):
                    built[m] = {"merged_into": r["id"]}
    except Exception:  # noqa: BLE001 - no build yet or other password
        pass

    rides = []
    for d in glob.glob(os.path.join(BACKUP, "recordings", "*")):
        rid = os.path.basename(d)
        js = glob.glob(os.path.join(d, "*.json"))
        if not js:
            continue
        try:
            meta = json.load(open(js[0], encoding="utf-8"))
        except Exception:  # noqa: BLE001
            continue
        name = clean_name(meta.get("routeName") or "")
        start = dt.datetime.fromtimestamp((meta.get("initialStartTime") or int(rid)) / 1000, tz)
        if rid in exc:
            status = "removed"
        elif rid in inc:
            status = "added"
        elif pat.search(name):
            status = "group"
        else:
            status = "other"
        b = built.get(rid, {})
        rides.append({
            "id": rid, "date": start.date().isoformat(), "time": start.strftime("%H:%M"), "year": start.year,
            "name": name, "display": cfg["rename"].get(name, ""),
            "km": round(b.get("km", (meta.get("recordedDistance") or 0) / 1000), 1),
            "climb": b.get("climb"), "status": status,
            "in_site": "km" in b, "merged_into": b.get("merged_into"),
            "source": "routes", "t": start.timestamp(),
        })
    for u in upload_summaries():
        start = dt.datetime.fromtimestamp(u["start"], tz)
        b = built.get(u["id"], {})
        rides.append({
            "id": u["id"], "date": start.date().isoformat(), "time": start.strftime("%H:%M"), "year": start.year,
            "name": u["name"], "display": cfg["rename"].get(u["name"], ""), "file": u["file"],
            "km": b.get("km", u["km"]), "climb": b.get("climb"),
            "status": "removed" if u["id"] in exc else "upload", "source": "upload",
            "in_site": "km" in b, "merged_into": b.get("merged_into"), "t": u["start"],
        })
    rides.sort(key=lambda r: r["t"], reverse=True)
    for r in rides:
        r.pop("t", None)
    rc, git = run(["git", "status", "--porcelain", "--", "site", "config"])
    return {"rides": rides, "pattern": cfg["group_ride_pattern"], "min_km": cfg["min_distance_km"],
            "unpublished": (rc == 0 and bool(git)), "git": rc == 0,
            "built": idx["generated"] if built else None}


def check_upload(req):
    content, filename = str(req.get("content") or ""), os.path.basename(str(req.get("filename") or "rit.gpx"))
    if not content.strip() or len(content) > MAX_UPLOAD:
        return {"ok": False, "error": "Leeg of te groot bestand."}
    with tempfile.NamedTemporaryFile("w", suffix=".gpx", delete=False, encoding="utf-8") as tf:
        tf.write(content)
        tmp = tf.name
    try:
        try:
            pts = parse_gpx(tmp)
        except Exception:  # noqa: BLE001
            return {"ok": False, "error": "Dit is geen geldig GPX-bestand."}
        if len(pts) < 20:
            return {"ok": False, "error": "Geen opgenomen rit gevonden: het bestand heeft geen trackpunten met tijden "
                                          "(misschien is het een geplande route?)."}
        summ = summarize_pts(pts, gpx_name(tmp) or os.path.splitext(filename)[0])
    finally:
        os.remove(tmp)
    summ["id"] = upload_id(pts)
    dups = find_duplicates(summ)
    token = secrets.token_urlsafe(12)
    PENDING[token] = {"content": content, "filename": filename, "summary": summ, "dups": dups}
    return {"ok": True, "token": token, "summary": summ, "duplicates": dups}


def commit_upload(req):
    p = PENDING.pop(str(req.get("token")), None)
    if not p:
        return {"ok": False, "error": "Upload verlopen, probeer opnieuw."}
    choice = req.get("choice")
    if choice == "keep_existing":
        return {"ok": True, "saved": False, "exclude": []}
    summ = p["summary"]
    # an identical upload already in Extra_GPX: nothing to write
    if any(d["source"] == "upload" and d["id"] == summ["id"] for d in p["dups"]) and choice != "keep_upload":
        return {"ok": True, "saved": False, "exclude": []}
    os.makedirs(EXTRA, exist_ok=True)
    day = dt.datetime.fromtimestamp(summ["start"]).strftime("%Y-%m-%d")
    slug = re.sub(r"[^A-Za-z0-9]+", "_", summ["name"]).strip("_")[:50] or "rit"
    path = os.path.join(EXTRA, f"{day}_{slug}_{summ['id']}.gpx")
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(p["content"])
    exclude = [d["id"] for d in p["dups"] if d["id"] != summ["id"]] if choice == "keep_upload" else []
    return {"ok": True, "saved": True, "file": os.path.basename(path), "id": summ["id"], "exclude": exclude}


class Handler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        p = path.split("?", 1)[0].split("#", 1)[0]
        if p == "/beheer" or p.startswith("/beheer/"):
            rel = p[len("/beheer"):].lstrip("/") or "index.html"
            return os.path.join(MANAGE, *[x for x in rel.split("/") if x not in ("", ".", "..")])
        return super().translate_path(path)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            super().log_message(fmt, *args)

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/favicon.ico":  # browsers ask for it; the pages use an inline icon
            self.send_response(204)
            self.end_headers()
            return
        if self.path.split("?")[0] == "/api/rides":
            try:
                return self._json(200, list_rides())
            except Exception as e:  # noqa: BLE001
                return self._json(500, {"error": str(e)})
        try:
            return super().do_GET()
        except (FileNotFoundError, ConnectionError):  # missing file or the browser hung up
            try:
                self.send_error(404)
            except Exception:  # noqa: BLE001
                pass

    def do_POST(self):
        if self.headers.get("Origin") not in ALLOWED_ORIGINS or \
                not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self._json(403, {"error": "niet toegestaan"})
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_UPLOAD * 1.5:
                return self._json(413, {"error": "bestand te groot"})
            req = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return self._json(400, {"error": "ongeldige aanvraag"})
        with LOCK:
            if self.path == "/api/save":
                ids = lambda k: sorted({str(i) for i in req.get(k, []) if ride_id_ok(i)})  # noqa: E731
                cfg = load_cfg()
                cfg["exclude_ride_ids"] = ids("exclude")
                cfg["include_ride_ids"] = ids("include")
                cfg["rename"] = {str(k): str(v).strip() for k, v in (req.get("rename") or {}).items() if str(v).strip()}
                save_cfg(cfg)
                rc, out = run([sys.executable, os.path.join(ROOT, "tools", "build_data.py")],
                              env=dict(os.environ, CLUB_PASSWORD=PASSWORD))
                return self._json(200 if rc == 0 else 500, {"ok": rc == 0, "log": out[-4000:]})
            if self.path == "/api/upload/check":
                return self._json(200, check_upload(req))
            if self.path == "/api/upload/commit":
                return self._json(200, commit_upload(req))
            if self.path == "/api/publish":
                log = []
                for cmd in (["git", "add", "site", "config"],
                            ["git", "commit", "-m", str(req.get("message") or "Ritten bijgewerkt")[:200]],
                            ["git", "push"]):
                    rc, out = run(cmd)
                    log.append("$ " + " ".join(cmd) + "\n" + out)
                    if rc != 0 and not (cmd[1] == "commit" and "nothing to commit" in out):
                        return self._json(500, {"ok": False, "log": "\n\n".join(log)})
                return self._json(200, {"ok": True, "log": "\n\n".join(log)})
        return self._json(404, {"error": "onbekend"})


def main():
    global PASSWORD
    PASSWORD = get_password()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Handler, directory=SITE))
    print(f"Site:   http://localhost:{PORT}/")
    print(f"Beheer: http://localhost:{PORT}/beheer/")
    print("Sluit dit venster om te stoppen.")
    srv.serve_forever()


if __name__ == "__main__":
    main()
