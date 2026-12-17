"""Build the encrypted site data from a Routes (Andreas Flosdorf) backup.

Usage:
  python tools/build_data.py [--backup PATH] [--out site/data]

Reads   <backup>/recordings/<id>/*.gpx + *.json
Writes  site/data/index.enc.js        (years overview)
        site/data/y<YEAR>.enc.js      (rides, tracks, profiles of one year)
        site/data/rides_plain.json is NOT written: nothing readable leaves this script.

Password: env CLUB_PASSWORD, else ./password.txt (git-ignored), else a prompt.
"""
import argparse
import bisect
import datetime as dt
import glob
import json
import math
import os
import re
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(__file__))
from cryptobox import get_password, local_secret, write_enc_js  # noqa: E402

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), ".."))
MOVING_MS = 1.0          # below 1 m/s (3.6 km/h) counts as standing still
STOP_MIN_S = 120         # a pause shorter than 2 min is not a "stop"
ELE_HYST_M = 4.0         # hysteresis for climbing metres (filters GPS noise)
CLIMB_WIN_M = 500        # window for "steepest climb"
MAINT_SUFFIX = "_m"      # maintainer page password = club password + this
MAX_GRADE = 0.30         # anything steeper over 500 m is a data error


# ---------------------------------------------------------------- geometry
def hav(a, b):
    R = 6371000.0
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def rdp(pts, eps_m):
    """Ramer-Douglas-Peucker on [lat, lon] lists, iterative, eps in metres."""
    if len(pts) < 3:
        return pts
    lat0 = math.radians(pts[0][0])
    kx, ky = 111320 * math.cos(lat0), 110540
    xy = [(p[1] * kx, p[0] * ky) for p in pts]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = xy[i], xy[j]
        dx, dy = x2 - x1, y2 - y1
        L = math.hypot(dx, dy) or 1e-9
        best, bi = -1, -1
        for k in range(i + 1, j):
            x, y = xy[k]
            d = abs(dy * (x - x1) - dx * (y - y1)) / L
            if d > best:
                best, bi = d, k
        if best > eps_m:
            keep[bi] = True
            stack += [(i, bi), (bi, j)]
    return [p for p, k in zip(pts, keep) if k]


def smooth(vals, n=5):
    out, h = [], n // 2
    for i in range(len(vals)):
        w = vals[max(0, i - h): i + h + 1]
        out.append(sum(w) / len(w))
    return out


# ---------------------------------------------------------------- parsing
def parse_time(txt):
    """ISO time from any GPX producer: '...Z', '+01:00', fractional seconds of any length."""
    if not txt:
        return None
    m = re.match(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d:?\d\d)?$", txt.strip())
    if not m:
        return None
    base = dt.datetime.fromisoformat(m.group(1))
    frac = float(m.group(2) or 0)
    tzs = m.group(3) or "Z"
    if tzs == "Z":
        base = base.replace(tzinfo=dt.timezone.utc)
    else:
        sign = 1 if tzs[0] == "+" else -1
        hh, mm = int(tzs[1:3]), int(tzs[-2:])
        base = base.replace(tzinfo=dt.timezone(sign * dt.timedelta(hours=hh, minutes=mm)))
    return base.timestamp() + frac


def parse_gpx(path):
    pts = []
    for _, el in ET.iterparse(path):
        if el.tag.endswith("trkpt"):
            ele = t = sp = None
            for c in el:
                tag = c.tag.rsplit("}", 1)[-1]
                if tag == "ele":
                    try:
                        ele = float(c.text)
                    except (TypeError, ValueError):
                        pass
                elif tag == "time":
                    t = parse_time(c.text)
                elif tag == "speed":
                    try:
                        sp = float(c.text)
                    except (TypeError, ValueError):
                        pass
            if t is not None and el.get("lat") and el.get("lon"):
                pts.append([float(el.get("lat")), float(el.get("lon")), ele, t, sp])
            el.clear()
    pts.sort(key=lambda p: p[3])
    return pts


def gpx_name(path):
    """Name stored in the GPX (<trk><name> or <metadata><name>), if any."""
    try:
        for _, el in ET.iterparse(path):
            tag = el.tag.rsplit("}", 1)[-1]
            if tag == "name" and el.text and el.text.strip():
                return el.text.strip()
            if tag == "trkpt":
                break
    except ET.ParseError:
        pass
    return None


def upload_id(pts):
    """Stable id for an uploaded GPX: 'gpx' + start time in ms."""
    return f"gpx{int(pts[0][3] * 1000)}"


def planned_from_name(name):
    """'FR 60 350 Heks' / 'FR_57_300_Schalkhoven' -> (60, 350)."""
    m = re.search(r"(?<!\d)(\d{2,3})[ _-]+(\d{3,4})(?!\d)", name)
    return (int(m.group(1)), int(m.group(2))) if m else (None, None)


def clean_name(name):
    n = re.sub(r"\.gpx$", "", name, flags=re.I)
    n = re.sub(r"\s*\(\d+\)$", "", n)
    return n.strip()


def clean_elevation(pts, cum):
    """Mark elevation jumps that no bike can make as missing, then interpolate them.

    A point is accepted when it is within 25 m + 25% of the distance travelled from the
    last accepted point; a block of nonsense values (e.g. 5000 m for a few km) is skipped.
    """
    valid, last_i = [False] * len(pts), None
    for i, p in enumerate(pts):
        if p[2] is None:
            continue
        if last_i is None:
            # start from a point that agrees with the median of the first 30 values
            first = sorted(q[2] for q in pts[:30] if q[2] is not None)
            if abs(p[2] - first[len(first) // 2]) > 50:
                continue
        elif abs(p[2] - pts[last_i][2]) > 25 + 0.25 * (cum[i] - cum[last_i]):
            continue
        valid[i], last_i = True, i
    idx = [i for i, v in enumerate(valid) if v]
    if len(idx) < 2:
        return
    for i in range(len(pts)):
        if valid[i]:
            continue
        k = bisect.bisect_left(idx, i)
        lo = idx[k - 1] if k > 0 else None
        hi = idx[k] if k < len(idx) else None
        if lo is None:
            pts[i][2] = pts[hi][2]
        elif hi is None:
            pts[i][2] = pts[lo][2]
        else:
            f = (cum[i] - cum[lo]) / ((cum[hi] - cum[lo]) or 1)
            pts[i][2] = pts[lo][2] + f * (pts[hi][2] - pts[lo][2])


# ---------------------------------------------------------------- stats
def ride_stats(pts):
    n = len(pts)
    seg = [0.0] + [hav(pts[i - 1], pts[i]) for i in range(1, n)]
    cum = [0.0] * n
    for i in range(1, n):
        cum[i] = cum[i - 1] + seg[i]
    dist = cum[-1]

    moving_s, stops, cur_stop = 0.0, [], None
    t_first = t_last = None
    for i in range(1, n):
        dt_ = pts[i][3] - pts[i - 1][3]
        if dt_ <= 0:
            continue
        v = seg[i] / dt_
        if v >= MOVING_MS and dt_ < 600:
            moving_s += dt_
            t_first = pts[i - 1][3] if t_first is None else t_first
            t_last = pts[i][3]
            if cur_stop and cur_stop[1] - cur_stop[0] >= STOP_MIN_S:
                stops.append(cur_stop)
            cur_stop = None
        else:
            if cur_stop is None:
                cur_stop = [pts[i - 1][3], pts[i][3], i - 1]
            else:
                cur_stop[1] = pts[i][3]
    if cur_stop and cur_stop[1] - cur_stop[0] >= STOP_MIN_S:
        stops.append(cur_stop)
    # ride time = first to last movement (ignores waiting at the start or forgetting to stop)
    total_s = (t_last - t_first) if t_first is not None else 0
    stops = [s for s in stops if t_first is not None and t_first <= s[0] and s[1] <= t_last]
    # ignore standing still at start/end (waiting before departure, forgetting to stop)
    stops = [s for s in stops if cum[s[2]] > 300 and dist - cum[s[2]] > 300]
    longest = max(stops, key=lambda s: s[1] - s[0], default=None)

    # elevation: drop GPS/barometer glitches, resample every 25 m, smooth, hysteresis
    clean_elevation(pts, cum)
    eles = [p[2] for p in pts if p[2] is not None]
    climb = 0.0
    prof = []
    if len(eles) > 10:
        rs, j, d = [], 0, 0.0
        while d <= dist:
            while j < n - 1 and cum[j + 1] < d:
                j += 1
            e = pts[j][2] if pts[j][2] is not None else (rs[-1][1] if rs else eles[0])
            rs.append((d, e))
            d += 25
        es = smooth(smooth([e for _, e in rs], 7), 5)
        ref = es[0]
        for e in es[1:]:
            if e - ref >= ELE_HYST_M:
                climb += e - ref
                ref = e
            elif ref - e >= ELE_HYST_M:
                ref = e
        # steepest 500 m section
        w = CLIMB_WIN_M // 25
        best = (0, 0)
        for i in range(len(es) - w):
            g = (es[i + w] - es[i]) / CLIMB_WIN_M
            if best[0] < g <= MAX_GRADE:
                best = (g, i)
        steep = None
        if best[0] > 0:
            dd = rs[best[1]][0] + CLIMB_WIN_M / 2
            k = min(range(n), key=lambda q: abs(cum[q] - dd))
            steep = {"grade": round(best[0] * 100, 1), "at_km": round(dd / 1000, 1),
                     "lat": round(pts[k][0], 5), "lon": round(pts[k][1], 5)}
        step = max(1, len(es) // 160)
        prof = [[round(rs[i][0] / 1000, 2), round(es[i])] for i in range(0, len(es), step)]
        ele_min, ele_max = round(min(es)), round(max(es))
    else:
        steep, ele_min, ele_max = None, None, None

    speeds = [p[4] for p in pts if p[4] is not None]
    if len(speeds) < 0.5 * n:  # no <speed> in this GPX: derive it from positions and times
        speeds = [seg[i] / (pts[i][3] - pts[i - 1][3]) for i in range(1, n) if 0 < pts[i][3] - pts[i - 1][3] < 30]
    if len(speeds) > 10:
        # median of 5 removes single GPS spikes (e.g. one 248 km/h reading), then a 5-point mean
        med = [sorted(speeds[max(0, i - 2): i + 3])[len(speeds[max(0, i - 2): i + 3]) // 2] for i in range(len(speeds))]
        vmax = min(max(smooth(med, 5)), 25.0)  # never above 90 km/h
    else:
        vmax = None

    far = max(pts, key=lambda p: hav(pts[0], p))
    return {
        "t_start": t_first if t_first is not None else pts[0][3],
        "dist_km": round(dist / 1000, 2),
        "climb_m": round(climb),
        "total_s": round(total_s),
        "moving_s": round(moving_s),
        "stop_s": round(max(0, total_s - moving_s)),
        "avg_kmh": round(dist / moving_s * 3.6, 1) if moving_s else None,
        "max_kmh": round(vmax * 3.6, 1) if vmax else None,
        "ele_min": ele_min, "ele_max": ele_max,
        "steepest": steep,
        "longest_stop": ({"s": round(longest[1] - longest[0]),
                          "lat": round(pts[longest[2]][0], 5), "lon": round(pts[longest[2]][1], 5),
                          "at_km": round(cum[longest[2]] / 1000, 1)} if longest else None),
        "n_stops": len(stops),
        "farthest": {"km": round(hav(pts[0], far) / 1000, 1), "lat": round(far[0], 5), "lon": round(far[1], 5)},
        "profile": prof,
        "track": [[round(p[0], 5), round(p[1], 5)] for p in rdp([[p[0], p[1]] for p in pts], 8)],
    }


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backup", default=os.path.join(ROOT, "..", "Routes_Backup"))
    ap.add_argument("--extra", default=os.path.join(ROOT, "..", "Extra_GPX"))
    ap.add_argument("--out", default=os.path.join(ROOT, "site", "data"))
    args = ap.parse_args()

    cfg = json.load(open(os.path.join(ROOT, "config", "club.json"), encoding="utf-8"))
    tz = ZoneInfo(cfg["timezone"])
    pat = re.compile(cfg["group_ride_pattern"], re.I)
    inc_ids, exc_ids = set(map(str, cfg["include_ride_ids"])), set(map(str, cfg["exclude_ride_ids"]))

    rec_dir = os.path.join(args.backup, "recordings")
    if not os.path.isdir(rec_dir):
        sys.exit(f"Geen recordings-map gevonden in {args.backup}")

    # 1a. Routes recordings; a recording is identified by its folder name, so the same
    #     recording in a newer backup is only counted once
    found = {}
    for d in sorted(glob.glob(os.path.join(rec_dir, "*"))):
        rid = os.path.basename(d)
        js, gp = glob.glob(os.path.join(d, "*.json")), glob.glob(os.path.join(d, "*.gpx"))
        if not js or not gp or rid in found:
            continue
        meta = json.load(open(js[0], encoding="utf-8"))
        name = meta.get("routeName") or os.path.basename(gp[0])
        is_group = (bool(pat.search(clean_name(name))) or rid in inc_ids) and rid not in exc_ids
        if not is_group:
            continue
        found[rid] = {"id": rid, "route": clean_name(name), "gpx": gp[0], "source": "routes"}

    # 1b. extra GPX files added via the management page: always group rides
    for f in sorted(glob.glob(os.path.join(args.extra, "*.gpx"))):
        pts = parse_gpx(f)
        if len(pts) < 20:
            print(f"  overgeslagen (geen bruikbare tijden/punten): {os.path.basename(f)}")
            continue
        rid = upload_id(pts)
        if rid in exc_ids or rid in found:
            continue
        found[rid] = {"id": rid, "route": clean_name(gpx_name(f) or os.path.splitext(os.path.basename(f))[0]),
                      "gpx": f, "pts": pts, "source": "upload"}
    print(f"{len(found)} groepsritten gevonden")

    # 2. parse and merge split recordings (same route, same day, short gap)
    for r in found.values():
        if "pts" not in r:
            r["pts"] = parse_gpx(r["gpx"])
    rides = []
    for r in sorted((r for r in found.values() if len(r["pts"]) >= 20), key=lambda r: r["pts"][0][3]):
        pts = r["pts"]
        prev = rides[-1] if rides else None
        if (prev and prev["route"] == r["route"]
                and dt.datetime.fromtimestamp(prev["pts"][0][3], tz).date() == dt.datetime.fromtimestamp(pts[0][3], tz).date()
                and 0 <= pts[0][3] - prev["pts"][-1][3] < cfg["merge_gap_hours"] * 3600):
            prev["pts"] = prev["pts"] + pts
            prev.setdefault("merged", []).append(r["id"])
            print(f"  samengevoegd: {r['route']} ({r['id']} -> {prev['id']})")
            continue
        rides.append(r)

    # 3. stats
    out_rides = []
    for r in rides:
        s = ride_stats(r["pts"])
        if s["dist_km"] < cfg["min_distance_km"]:
            print(f"  overgeslagen (te kort, {s['dist_km']} km): {r['route']}")
            continue
        start = dt.datetime.fromtimestamp(s.pop("t_start"), tz)
        pk, pm = planned_from_name(r["route"])
        out_rides.append({
            "id": r["id"], "merged": r.get("merged", []), "source": r["source"],
            "route": cfg["rename"].get(r["route"], r["route"]),
            "start": start.isoformat(timespec="minutes"),
            "date": start.date().isoformat(), "year": start.year, "month": start.month,
            "weekday": start.isoweekday(),
            "planned_km": pk, "planned_m": pm,
            **s,
        })

    # 4. write encrypted files
    pw = get_password()
    salt = os.urandom(16)
    by_year = defaultdict(list)
    for r in out_rides:
        by_year[r["year"]].append(r)
    wanted = {os.path.join(args.out, f"y{y}.enc.js") for y in by_year}
    for f in glob.glob(os.path.join(args.out, "y*.enc.js")):
        if f not in wanted:  # a year that no longer has group rides
            os.remove(f)
    index = {"generated": dt.datetime.now(tz).isoformat(timespec="minutes"), "club": cfg["club_name"],
             # kept in secrets.local.json so the address only exists inside the encrypted data
             "report_email": os.environ.get("REPORT_EMAIL") or local_secret("report_email") or "",
             "years": []}
    for y in sorted(by_year):
        R = by_year[y]
        write_enc_js(os.path.join(args.out, f"y{y}.enc.js"), f"y{y}", {"year": y, "rides": R}, pw, salt)
        months = [0.0] * 12
        for r in R:
            months[r["month"] - 1] += r["dist_km"]
        index["years"].append({
            "year": y, "rides": len(R),
            "km": round(sum(r["dist_km"] for r in R), 1),
            "climb_m": sum(r["climb_m"] for r in R),
            "moving_s": sum(r["moving_s"] for r in R),
            "total_s": sum(r["total_s"] for r in R),
            "months_km": [round(m, 1) for m in months],
            "first": R[0]["date"], "last": R[-1]["date"],
        })
        print(f"{y}: {len(R)} ritten, {index['years'][-1]['km']:.0f} km, {index['years'][-1]['climb_m']} hm")
    write_enc_js(os.path.join(args.out, "index.enc.js"), "index", index, pw, salt)

    # 5. maintainer list: every recording with its status, opened with password + "_m"
    from ride_index import built_map, ride_rows  # late import: ride_index imports this module
    maint = {"generated": index["generated"], "report_email": index["report_email"],
             "pattern": cfg["group_ride_pattern"], "min_km": cfg["min_distance_km"],
             "rides": [{k: v for k, v in r.items() if k != "file"}
                       for r in ride_rows(cfg, args.backup, args.extra, built_map(out_rides))]}
    write_enc_js(os.path.join(args.out, "maint.enc.js"), "maint", maint, pw + MAINT_SUFFIX, os.urandom(16))
    print(f"Klaar: {args.out}")


if __name__ == "__main__":
    main()
