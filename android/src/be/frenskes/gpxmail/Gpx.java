package be.frenskes.gpxmail;

import android.util.Xml;

import org.xmlpull.v1.XmlPullParser;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Reads what the mail needs from a GPX file: name, start/end time, distance, number of points. */
final class Gpx {
    String name;          // <trk><name> or <metadata><name>
    Date start, end;      // first and last <time> of a track point
    double meters;        // distance along the track points
    int points;           // track points
    int timedPoints;      // track points with a <time>
    boolean isGpx;        // a <gpx> root element was found
    String error;         // set when the file could not be read

    static Gpx read(File f) {
        Gpx g = new Gpx();
        try (InputStream in = new FileInputStream(f)) {
            XmlPullParser p = Xml.newPullParser();
            p.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false);
            p.setInput(in, null);
            double lastLat = Double.NaN, lastLon = Double.NaN;
            boolean inTrkpt = false, inTrk = false, inMeta = false;
            String trkName = null, metaName = null;
            int ev;
            while ((ev = p.next()) != XmlPullParser.END_DOCUMENT) {
                String tag = ev == XmlPullParser.START_TAG || ev == XmlPullParser.END_TAG ? local(p.getName()) : null;
                if (ev == XmlPullParser.START_TAG) {
                    switch (tag) {
                        case "gpx": g.isGpx = true; break;
                        case "trk": inTrk = true; break;
                        case "metadata": inMeta = true; break;
                        case "trkpt": {
                            inTrkpt = true;
                            double lat = parse(p.getAttributeValue(null, "lat"));
                            double lon = parse(p.getAttributeValue(null, "lon"));
                            if (!Double.isNaN(lat) && !Double.isNaN(lon)) {
                                if (!Double.isNaN(lastLat)) g.meters += haversine(lastLat, lastLon, lat, lon);
                                lastLat = lat; lastLon = lon;
                                g.points++;
                            }
                            break;
                        }
                        case "time":
                            if (inTrkpt) {
                                Date d = parseTime(p.nextText());
                                if (d != null) {
                                    if (g.start == null) g.start = d;
                                    g.end = d;
                                    g.timedPoints++;
                                }
                                inTrkpt = true;
                            }
                            break;
                        case "name": {
                            if (inTrkpt) break;
                            String n = p.nextText().trim();
                            if (n.isEmpty()) break;
                            if (inTrk && trkName == null) trkName = n;
                            else if (inMeta && metaName == null) metaName = n;
                            break;
                        }
                        default: break;
                    }
                } else if (ev == XmlPullParser.END_TAG) {
                    if ("trkpt".equals(tag)) inTrkpt = false;
                    else if ("trk".equals(tag)) inTrk = false;
                    else if ("metadata".equals(tag)) inMeta = false;
                }
            }
            g.name = trkName != null ? trkName : metaName;
            if (g.name != null) {  // Routes writes "FR Borlo.gpx-recorded"
                g.name = g.name.replaceAll("(?i)\\.gpx(-recorded)?$", "").replaceAll("(?i)-recorded$", "").trim();
                if (g.name.isEmpty()) g.name = null;
            }
        } catch (Exception e) {
            g.error = e.getClass().getSimpleName();
        }
        return g;
    }

    /** A recorded ride: enough points, and most of them have a time. */
    boolean isRecording() {
        return isGpx && points >= 20 && timedPoints >= points / 2;
    }

    private static String local(String tag) {
        if (tag == null) return "";
        int i = tag.indexOf(':');
        return i >= 0 ? tag.substring(i + 1) : tag;
    }

    private static double parse(String s) {
        try { return s == null ? Double.NaN : Double.parseDouble(s.trim()); } catch (NumberFormatException e) { return Double.NaN; }
    }

    private static double haversine(double la1, double lo1, double la2, double lo2) {
        double r = 6371000, d1 = Math.toRadians(la2 - la1), d2 = Math.toRadians(lo2 - lo1);
        double h = Math.sin(d1 / 2) * Math.sin(d1 / 2)
                + Math.cos(Math.toRadians(la1)) * Math.cos(Math.toRadians(la2)) * Math.sin(d2 / 2) * Math.sin(d2 / 2);
        return 2 * r * Math.asin(Math.sqrt(h));
    }

    /** ISO 8601 as written by GPX apps: 2026-12-06T08:03:52Z, ...52.123+01:00, or without zone (= UTC). */
    static Date parseTime(String s) {
        if (s == null) return null;
        s = s.trim();
        if (s.length() < 19) return null;
        String base = s.substring(0, 19);
        String rest = s.substring(19);
        if (rest.startsWith(".")) {
            int i = 1;
            while (i < rest.length() && Character.isDigit(rest.charAt(i))) i++;
            rest = rest.substring(i);
        }
        String zone;
        if (rest.isEmpty() || rest.equals("Z")) zone = "+0000";
        else zone = rest.replace(":", "");
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            return f.parse(base + zone);
        } catch (Exception e) {
            return null;
        }
    }
}
