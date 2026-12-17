"""The list of every recording with its status, shared by the management page (beheer)
and the maintainer page on the site (password + "_m").

status:  group   counts because the name starts with FR/Frenskes
         added   counts because it was included by hand (include_ride_ids)
         upload  counts because it is a GPX file in Extra_GPX
         removed hidden by hand (exclude_ride_ids)
         other   ignored: no FR/Frenskes tag
"""
import datetime as dt
import glob
import json
import os
import re
from zoneinfo import ZoneInfo

from build_data import clean_name, gpx_name, hav, parse_gpx, upload_id

_gpx_cache = {}  # path -> (mtime, summary)


def summarize_pts(pts, name):
    dist = sum(hav(pts[i - 1], pts[i]) for i in range(1, len(pts)))
    return {"start": pts[0][3], "end": pts[-1][3], "km": round(dist / 1000, 1), "name": clean_name(name)}


def upload_summaries(extra_dir):
    """Summaries of the GPX files in Extra_GPX (cached by modification time)."""
    out = []
    for f in sorted(glob.glob(os.path.join(extra_dir, "*.gpx"))):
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


def built_map(rides):
    """{id: {km, climb}} for rides in the build, {id: {merged_into}} for merged recordings."""
    built = {}
    for r in rides:
        built[r["id"]] = {"km": r["dist_km"], "climb": r["climb_m"]}
        for m in r.get("merged", []):
            built[m] = {"merged_into": r["id"]}
    return built


def ride_rows(cfg, backup_dir, extra_dir, built):
    tz = ZoneInfo(cfg["timezone"])
    pat = re.compile(cfg["group_ride_pattern"], re.I)
    exc, inc = set(map(str, cfg["exclude_ride_ids"])), set(map(str, cfg["include_ride_ids"]))
    rows = []
    for d in glob.glob(os.path.join(backup_dir, "recordings", "*")):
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
        rows.append({
            "id": rid, "date": start.date().isoformat(), "time": start.strftime("%H:%M"), "year": start.year,
            "name": name, "display": cfg["rename"].get(name, ""),
            "km": round(b.get("km", (meta.get("recordedDistance") or 0) / 1000), 1),
            "climb": b.get("climb"), "status": status,
            "in_site": "km" in b, "merged_into": b.get("merged_into"),
            "source": "routes", "t": start.timestamp(),
        })
    for u in upload_summaries(extra_dir):
        start = dt.datetime.fromtimestamp(u["start"], tz)
        b = built.get(u["id"], {})
        rows.append({
            "id": u["id"], "date": start.date().isoformat(), "time": start.strftime("%H:%M"), "year": start.year,
            "name": u["name"], "display": cfg["rename"].get(u["name"], ""), "file": u["file"],
            "km": b.get("km", u["km"]), "climb": b.get("climb"),
            "status": "removed" if u["id"] in exc else "upload", "source": "upload",
            "in_site": "km" in b, "merged_into": b.get("merged_into"), "t": u["start"],
        })
    rows.sort(key=lambda r: r["t"], reverse=True)
    for r in rows:
        r.pop("t", None)
    return rows
